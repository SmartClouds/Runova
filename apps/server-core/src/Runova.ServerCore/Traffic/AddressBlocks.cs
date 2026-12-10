using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Traffic;

/// <summary>A visitor an attack came from (<see cref="IpKey.Visitor"/>), which auto-block may block.</summary>
internal sealed record AutoBlockCandidate(IpKey Address, AttackKind Kind, string SiteId, string SiteName);

/// <summary>A candidate that a block now covers, and when that block ends (null: never).</summary>
internal sealed record AutoBlocked(IpKey Address, long? ExpiresAt);

/// <summary>
/// Addresses nginx refuses on every site (E110), kept in the database and written to blocked.conf
/// through <see cref="BlockList"/> after each change. A change nginx refuses is not kept. Loopback,
/// networks nearly as wide as the internet, and the address the person is connected from cannot be
/// blocked, so nobody shuts themselves out. Expired blocks stop counting at once and are deleted by
/// <see cref="PruneExpiredAsync"/>. Automatic blocks follow the ladder (T034): each is kept in the
/// block history, so an address that comes back is blocked for the next step.
/// </summary>
/// <param name="geo">Places blocked addresses in countries; none leaves a block without one unless an attack from it had one.</param>
internal sealed partial class AddressBlocks(IDbContextFactory<CoreDbContext> contexts, BlockList nginx, TimeProvider time, ILogger<AddressBlocks> logger, GeoCountry? geo = null) : IDisposable
{
    public const int MaxBlocks = 100_000;

    public const int MaxReasonLength = 200;

    /// <summary>The widest networks that can be blocked: anything wider is most of the internet.</summary>
    public const int MinIpv4Prefix = 8;

    public const int MinIpv6Prefix = 16;

    /// <summary>The widest networks a block is placed in a country for.</summary>
    public const int NarrowIpv4Prefix = 24;

    public const int NarrowIpv6Prefix = 48;

    /// <summary>How often a full auto-block list is logged while candidates keep coming.</summary>
    private const long CapWarningEveryMs = 10 * 60_000;

    private readonly SemaphoreSlim _gate = new(1, 1);

    private readonly ConcurrentQueue<string> _letIn = new();

    private long _nextCapWarning;

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    public void Dispose() => _gate.Dispose();

    /// <summary>
    /// The networks let back in by a person since the last call (T034). Auto-block remembers when
    /// the block it made ends, so it would not offer an address again before then; this tells it
    /// the block is gone, so a new attack from the address is blocked at once, for the next step.
    /// </summary>
    public IReadOnlyList<string> TakeLetIn()
    {
        var taken = new List<string>();
        while (_letIn.TryDequeue(out var network))
        {
            taken.Add(network);
        }

        return taken;
    }

    /// <summary>
    /// Blocks in force, newest first, each with the country it is in and the newest attack kept
    /// from it, so the app can say where an address is and what it did.
    /// </summary>
    public async Task<BlockedAddressInfo[]> ListAsync(CancellationToken cancellationToken)
    {
        var now = Now;
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = await db.BlockedAddresses.AsNoTracking()
            .Where(b => b.ExpiresAt == null || b.ExpiresAt > now)
            .OrderByDescending(b => b.CreatedAt)
            .ThenByDescending(b => b.Id)
            .ToListAsync(cancellationToken);
        var attacks = await NewestAttacksAsync(db, [.. rows.Select(row => row.Network)], cancellationToken);
        var settings = await BlockHistoryStore.SettingsAsync(db, cancellationToken);
        var offences = await BlockHistoryStore.OffencesAsync(db, BlockSource.Nginx, [.. rows.Select(row => (row.Network, row.CreatedAt))], time, BlockLadder.LookbackOf(settings), cancellationToken);
        return [.. rows.Select(row => Info(row, attacks.GetValueOrDefault(row.Network), offences.GetValueOrDefault((row.Network, row.CreatedAt), BlockOffences.None)))];
    }

    /// <summary>The newest attack from each of the networks, by address; only the chosen rows are read in full.</summary>
    private static async Task<Dictionary<string, AttackEvent>> NewestAttacksAsync(CoreDbContext db, string[] networks, CancellationToken cancellationToken)
    {
        if (networks.Length == 0)
        {
            return [];
        }

        var seen = await db.AttackEvents.AsNoTracking()
            .Where(e => networks.Contains(e.Address))
            .Select(e => new { e.Id, e.Address, e.LastSeenAt })
            .ToListAsync(cancellationToken);
        long[] newest = [.. seen.GroupBy(e => e.Address).Select(group => group.MaxBy(e => (e.LastSeenAt, e.Id))!.Id)];
        return newest.Length == 0
            ? []
            : await db.AttackEvents.AsNoTracking().Where(e => newest.Contains(e.Id)).ToDictionaryAsync(e => e.Address, cancellationToken);
    }

    private BlockedAddressInfo Info(BlockedAddress row, AttackEvent? attack, BlockOffences offences) =>
        TrafficMapper.ToInfo(row, attack?.Country ?? Country(row.Network), attack is null ? null : TrafficMapper.ToInfo(attack), offences.Offence, offences.Earlier);

    /// <summary>
    /// Where a block is, from the country file: an address, or a network narrow enough to sit in
    /// one country (an IPv4 /24 or an IPv6 /48 at the widest). Null otherwise.
    /// </summary>
    private string? Country(string network) =>
        geo is not null
        && IpNetwork.TryParse(network, out var parsed)
        && parsed.Prefix >= (parsed.Base.IsV4 ? NarrowIpv4Prefix : NarrowIpv6Prefix)
            ? geo.Lookup(parsed.Base)
            : null;

    /// <param name="caller">The address the person asking is connected from, when the core can tell.</param>
    public async Task<BlockAddressResult> BlockAsync(BlockAddressRequest request, string by, IpKey? caller, CancellationToken cancellationToken)
    {
        if (request is null || string.IsNullOrWhiteSpace(request.Network))
        {
            return Refused("Enter an address or a network like 203.0.113.0/24.");
        }

        var text = request.Network.Trim();
        if (!NginxAddresses.TryParseNetwork(text, out var canonical, out var problem))
        {
            return Refused(problem);
        }

        if (Refusal(canonical, caller) is { } refusal)
        {
            return Refused(refusal);
        }

        if (request.Minutes is < 0 or > TrafficManager.MaxBlockMinutes)
        {
            return Refused($"A block lasts 1 to {TrafficManager.MaxBlockMinutes} minutes, or 0 for good.");
        }

        var reason = string.IsNullOrWhiteSpace(request.Reason) ? $"Blocked by {by}" : request.Reason.Trim();
        reason = reason.Length > MaxReasonLength ? reason[..MaxReasonLength] : reason;
        var site = request.SiteId is { Length: > 0 } id && NginxValidator.IsId(id) ? id : null;
        var now = Now;
        long? expires = request.Minutes is > 0 ? now + (request.Minutes.Value * 60_000L) : null;

        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var row = await db.BlockedAddresses.FirstOrDefaultAsync(b => b.Network == canonical, cancellationToken);
            if (row is null)
            {
                if (await db.BlockedAddresses.CountAsync(cancellationToken) >= MaxBlocks)
                {
                    return Refused($"A server can block at most {MaxBlocks} addresses. Unblock some first.");
                }

                row = new BlockedAddress { Network = canonical, Reason = reason };
                db.BlockedAddresses.Add(row);
            }

            if (row.Automatic)
            {
                // A block by hand takes the place of the automatic one, which ends here.
                await BlockHistoryStore.EndAsync(db, BlockSource.Nginx, canonical, now, cancellationToken);
            }

            row.Reason = reason;
            row.Automatic = false;
            row.CreatedAt = now;
            row.CreatedBy = by;
            row.SiteId = site;
            row.ExpiresAt = expires;

            // nginx first: the block is saved only once nginx refuses the address.
            var outcome = await nginx.ApplyAsync([.. await ActiveAsync(db, except: canonical, cancellationToken), canonical], cancellationToken);
            if (!outcome.Applied)
            {
                return Refused($"nginx refused the block, so nothing changed: {outcome.Error}");
            }

            await db.SaveChangesAsync(cancellationToken);
            await db.AttackEvents.Where(e => e.Address == canonical).ExecuteUpdateAsync(update => update.SetProperty(e => e.Blocked, true), cancellationToken);
            return new BlockAddressResult([], Info(row, null, BlockOffences.None));
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>The network let back, or null when there is no such block. Throws when nginx refuses the list without it, which then stays as it was.</summary>
    public Task<string?> UnblockAsync(long id, CancellationToken cancellationToken) => UnblockAsync(id, forgive: false, cancellationToken);

    /// <summary>
    /// Lets the network back. Forgiving also resets its count, so its next offence is the first
    /// again; otherwise the count stays and only the block's end moves to now (T034).
    /// </summary>
    public async Task<string?> UnblockAsync(long id, bool forgive, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var row = await db.BlockedAddresses.FirstOrDefaultAsync(b => b.Id == id, cancellationToken);
            if (row is null)
            {
                return null;
            }

            var outcome = await nginx.ApplyAsync(await ActiveAsync(db, except: row.Network, cancellationToken), cancellationToken);
            if (!outcome.Applied)
            {
                throw new InvalidOperationException($"nginx refused the list without this address, so it stays blocked: {outcome.Error}");
            }

            db.BlockedAddresses.Remove(row);
            await db.SaveChangesAsync(cancellationToken);
            var now = Now;
            await BlockHistoryStore.EndAsync(db, BlockSource.Nginx, row.Network, now, cancellationToken);
            if (forgive)
            {
                await BlockHistoryStore.ForgiveAsync(db, BlockSource.Nginx, row.Network, now, cancellationToken);
            }

            await db.AttackEvents.Where(e => e.Address == row.Network).ExecuteUpdateAsync(update => update.SetProperty(e => e.Blocked, false), cancellationToken);
            _letIn.Enqueue(row.Network);
            return row.Network;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Blocks the attacking visitors auto-block allows (the address for IPv4, the /64 for IPv6): not
    /// holding an address an app is connected from, and only while fewer than the cap are blocked.
    /// Returns every candidate a block covers now, the ones it blocked and the ones blocked already,
    /// with when that block ends. The rest are left for the caller to offer again.
    /// </summary>
    public async Task<IReadOnlyList<AutoBlocked>> AutoBlockAsync(IReadOnlyList<AutoBlockCandidate> candidates, AutoBlockSettings settings, IReadOnlyCollection<IpKey> appAddresses, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(candidates);
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(appAddresses);
        if (!settings.Enabled || candidates.Count == 0)
        {
            return [];
        }

        await _gate.WaitAsync(cancellationToken);
        try
        {
            var now = Now;
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var rows = await db.BlockedAddresses.Where(b => b.ExpiresAt == null || b.ExpiresAt > now).Select(b => new { b.Network, b.ExpiresAt }).ToListAsync(cancellationToken);
            var active = rows.Select(row => row.Network).ToList();
            var networks = new List<(IpNetwork Network, long? ExpiresAt)>();
            foreach (var row in rows)
            {
                if (IpNetwork.TryParse(row.Network, out var network))
                {
                    networks.Add((network, row.ExpiresAt));
                }
            }

            var steps = BlockLadder.StepsOf(settings);
            var offences = await BlockHistoryStore.NextOffencesAsync(
                db, BlockSource.Nginx, [.. candidates.Select(c => c.Address.Visitor.Text)], time, BlockLadder.LookbackOf(settings), cancellationToken);
            var added = new List<(BlockedAddress Row, AttackKind Kind, int Offence)>();
            var already = new List<AutoBlocked>();
            var blocked = new List<IpKey>();
            var overCap = 0;
            foreach (var candidate in candidates)
            {
                var address = candidate.Address;
                var visitor = address.Visitor;
                if (!settings.Kinds.Contains(candidate.Kind) || visitor.Base.IsLocal || appAddresses.Any(visitor.Contains)
                    || blocked.Contains(address) || already.Any(a => a.Address == address))
                {
                    continue;
                }

                if (networks.Where(n => n.Network.Covers(visitor)).Select(n => (long?)(n.ExpiresAt ?? long.MaxValue)).Max() is { } until)
                {
                    already.Add(new AutoBlocked(address, until == long.MaxValue ? null : until));
                    continue;
                }

                if (active.Count + added.Count >= settings.MaxBlocked)
                {
                    overCap++;
                    continue;
                }

                var reason = $"{KindName(candidate.Kind)} on {candidate.SiteName}";
                var offence = offences[visitor.Text];
                var row = new BlockedAddress
                {
                    Network = visitor.Text,
                    Reason = reason.Length > MaxReasonLength ? reason[..MaxReasonLength] : reason,
                    Automatic = true,
                    CreatedAt = now,
                    SiteId = candidate.SiteId,
                    ExpiresAt = BlockLadder.ExpiresAt(now, BlockLadder.Minutes(offence, steps)),
                };
                added.Add((row, candidate.Kind, offence));
                blocked.Add(address);
            }

            if (overCap > 0 && now >= _nextCapWarning)
            {
                // The caller offers them again on later reads, so this would repeat every few seconds.
                _nextCapWarning = now + CapWarningEveryMs;
                LogAutoBlockCapReached(logger, settings.MaxBlocked, overCap);
            }

            if (added.Count == 0)
            {
                return already;
            }

            var outcome = await nginx.ApplyAsync([.. active, .. added.Select(a => a.Row.Network)], cancellationToken);
            if (!outcome.Applied)
            {
                LogAutoBlockRefused(logger, outcome.Error);
                return already;
            }

            // A block of the same network that ran out may not be pruned yet; the new one takes its place.
            var texts = added.Select(a => a.Row.Network).ToList();
            await db.BlockedAddresses.Where(b => texts.Contains(b.Network) && b.ExpiresAt != null && b.ExpiresAt <= now).ExecuteDeleteAsync(cancellationToken);
            foreach (var (row, kind, offence) in added)
            {
                db.BlockedAddresses.Add(row);
                BlockHistoryStore.Add(db, BlockSource.Nginx, row.Network, kind, row.Reason, offence, now, row.ExpiresAt);
            }

            await db.SaveChangesAsync(cancellationToken);

            await db.AttackEvents.Where(e => texts.Contains(e.Address)).ExecuteUpdateAsync(update => update.SetProperty(e => e.Blocked, true), cancellationToken);
            LogAutoBlocked(logger, added.Count);
            var ends = added.ToDictionary(a => a.Row.Network, a => a.Row.ExpiresAt, StringComparer.Ordinal);
            return [.. already, .. blocked.Select(address => new AutoBlocked(address, ends[address.Visitor.Text]))];
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Deletes the blocks that have expired and lets nginx know, and the block history that began
    /// before the ladder's lookback. Returns how many blocks went.
    /// </summary>
    public async Task<int> PruneExpiredAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var now = Now;
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var settings = await BlockHistoryStore.SettingsAsync(db, cancellationToken);
            await BlockHistoryStore.PruneAsync(db, BlockSource.Nginx, time, BlockLadder.LookbackOf(settings), cancellationToken);
            var expired = await db.BlockedAddresses.Where(b => b.ExpiresAt != null && b.ExpiresAt <= now).ToListAsync(cancellationToken);
            if (expired.Count == 0)
            {
                return 0;
            }

            var outcome = await nginx.ApplyAsync(await ActiveAsync(db, except: null, cancellationToken), cancellationToken);
            db.BlockedAddresses.RemoveRange(expired);
            await db.SaveChangesAsync(cancellationToken);
            if (!outcome.Applied)
            {
                LogPruneRefused(logger, outcome.Error);
            }

            var texts = expired.Select(row => row.Network).ToList();
            await db.AttackEvents.Where(e => texts.Contains(e.Address)).ExecuteUpdateAsync(update => update.SetProperty(e => e.Blocked, false), cancellationToken);
            return expired.Count;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Writes blocked.conf from the database, as on start, so the two never drift apart.</summary>
    public async Task<BlockListOutcome> SyncAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            return await nginx.ApplyAsync(await ActiveAsync(db, except: null, cancellationToken), cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Why the network cannot be blocked, or null.</summary>
    public static string? Refusal(string canonical, IpKey? caller)
    {
        if (!IpNetwork.TryParse(canonical, out var network))
        {
            return $"'{canonical}' is not an IP address or a network like 203.0.113.0/24.";
        }

        var v4 = network.Base.IsV4;
        if (network.Prefix < (v4 ? MinIpv4Prefix : MinIpv6Prefix))
        {
            return $"{canonical} would block every address, or nearly. Block a /{(v4 ? MinIpv4Prefix : MinIpv6Prefix)} or narrower.";
        }

        var loopback = v4 ? new IpKey(0x7F000001, true) : new IpKey(UInt128.One, false);
        if (network.Contains(loopback) || network.Base.Value == UInt128.Zero)
        {
            return $"{canonical} is this server itself, which must always reach its own sites.";
        }

        if (caller is { } own && network.Contains(own))
        {
            return $"{canonical} holds the address you are connected from ({own}); blocking it could shut you out.";
        }

        return null;
    }

    private static string KindName(AttackKind kind) => kind switch
    {
        AttackKind.BruteForce => "Brute force",
        AttackKind.Flood => "Flood",
        AttackKind.Injection => "Injection",
        AttackKind.Shell => "Web shell",
        AttackKind.Trap => "Trap path",
        AttackKind.Firewall => "Firewall",
        AttackKind.Scan => "Scan",
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    /// <summary>The networks blocked now, as saved, but for one.</summary>
    private async Task<List<string>> ActiveAsync(CoreDbContext db, string? except, CancellationToken cancellationToken)
    {
        var now = Now;
        return await db.BlockedAddresses.AsNoTracking()
            .Where(b => (b.ExpiresAt == null || b.ExpiresAt > now) && b.Network != except)
            .Select(b => b.Network)
            .ToListAsync(cancellationToken);
    }

    private static BlockAddressResult Refused(string problem) => new([problem]);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Auto-blocked {Count} attacking addresses.")]
    private static partial void LogAutoBlocked(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Auto-block has reached its cap of {MaxBlocked} blocked addresses, so {Count} attacking addresses were not blocked. Raise the cap or unblock some.")]
    private static partial void LogAutoBlockCapReached(ILogger logger, int maxBlocked, int count);

    [LoggerMessage(Level = LogLevel.Warning, Message = "nginx refused auto-blocked addresses, so they were not blocked: {Error}")]
    private static partial void LogAutoBlockRefused(ILogger logger, string? error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "nginx refused the list without the expired blocks: {Error}")]
    private static partial void LogPruneRefused(ILogger logger, string? error);
}
