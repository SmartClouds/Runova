using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Platform;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>What the SSH guard needs from the firewall (<see cref="FirewallManager"/>).</summary>
internal interface IFirewallGuard
{
    Task<FirewallStatus> StatusAsync(CancellationToken cancellationToken);

    Task<int> ApplyGuardAsync(IReadOnlyCollection<FirewallGuardBlock> blocks, bool add, CancellationToken cancellationToken);
}

/// <summary>A guesser auto-block took, and when its block ends.</summary>
internal sealed record SshAutoBlocked(SshFlagged Flagged, long ExpiresAt);

/// <summary>Who blocks or unblocks, as the audit trail records it.</summary>
internal sealed record SshBlockActor(string Name, Guid? UserId = null, Guid? DeviceId = null, int? PeerUid = null);

/// <summary>Gathers what <see cref="SshNeverBlock"/> decides by.</summary>
internal interface ISshNeverBlockSource
{
    Task<SshNeverBlockFacts> FactsAsync(IpKey? caller, CancellationToken cancellationToken);
}

/// <summary>
/// The facts from the running server: its interfaces' addresses, the apps connected now, the traffic
/// allowlist (D005) and the SSH sign-ins of the last day.
/// </summary>
internal sealed class SshNeverBlockSource(
    IAppAddresses apps,
    TrafficManager traffic,
    IDbContextFactory<CoreDbContext> contexts,
    TimeProvider time,
    Func<IReadOnlyList<IPAddress>>? ownAddresses = null) : ISshNeverBlockSource
{
    public static readonly TimeSpan SignedInWithin = TimeSpan.FromDays(1);

    public async Task<SshNeverBlockFacts> FactsAsync(IpKey? caller, CancellationToken cancellationToken)
    {
        var own = (ownAddresses ?? InterfaceAddresses)().Select(IpKey.FromAddress).ToList();
        await traffic.EnsureLoadedAsync(cancellationToken);
        var allowlist = traffic.Current.Attacks.Allowlist
            .Select(text => IpNetwork.TryParse(text, out var network) ? network : (IpNetwork?)null)
            .OfType<IpNetwork>()
            .ToList();
        var since = (time.GetUtcNow() - SignedInWithin).ToUnixTimeMilliseconds();
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var signedIn = (await db.SshSignIns.AsNoTracking().Where(s => s.LastAt > since).Select(s => s.Address).ToListAsync(cancellationToken))
            .Select(text => IpNetwork.TryParse(text, out var network) ? network.Base : (IpKey?)null)
            .OfType<IpKey>()
            .ToList();
        return new SshNeverBlockFacts(own, await apps.CurrentAsync(cancellationToken), allowlist, signedIn, caller);
    }

    private static IReadOnlyList<IPAddress> InterfaceAddresses() =>
        [.. LinuxSystemInfo.ReadNetworkInterfaces()
            .SelectMany(nic => nic.Addresses)
            .Select(text => IPAddress.TryParse(text, out var address) ? address : null)
            .OfType<IPAddress>()];
}

/// <summary>
/// Addresses blocked from SSH at the firewall (D003). The database is the truth: a block is saved
/// only once its rules are in, and every minute <see cref="SweepAsync"/> takes out the ones that
/// ended and puts back any rule that went missing (a firewall change rolled back, a reload). The
/// rules deny sshd's ports to the address alone, so nothing else on the server changes for it.
/// Automatic blocks follow the server's auto-block ladder (T034), counted apart from nginx's, and
/// last at most <see cref="MaxBlockMinutes"/>.
/// </summary>
internal sealed partial class SshBlocks(
    IDbContextFactory<CoreDbContext> contexts,
    IFirewallGuard firewall,
    ISshdSettings sshd,
    ISshNeverBlockSource never,
    AuditLog audit,
    TimeProvider time,
    ILogger<SshBlocks> logger,
    GeoCountry? geo = null) : IDisposable
{
    public const int MaxBlocks = 5000;

    public const int MaxBlockMinutes = 30 * 24 * 60;

    public const int MaxReasonLength = 200;

    public const string AuditBlock = "ssh.block";

    public const string AuditUnblock = "ssh.unblock";

    public const string AuditForgive = "ssh.forgive";

    private readonly SemaphoreSlim _gate = new(1, 1);

    private readonly ConcurrentQueue<string> _letIn = new();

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

    /// <summary>The blocks in force, newest first.</summary>
    public async Task<SshBlockInfo[]> ListAsync(CancellationToken cancellationToken)
    {
        var now = Now;
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = await db.SshBlocks.AsNoTracking().Where(b => b.ExpiresAt > now).OrderByDescending(b => b.CreatedAt).ToListAsync(cancellationToken);
        var settings = await BlockHistoryStore.SettingsAsync(db, cancellationToken);
        var offences = await BlockHistoryStore.OffencesAsync(db, BlockSource.Ssh, [.. rows.Select(row => (row.Network, row.CreatedAt))], time, BlockLadder.LookbackOf(settings), cancellationToken);
        return [.. rows.Select(row => Info(row, offences.GetValueOrDefault((row.Network, row.CreatedAt), BlockOffences.None)))];
    }

    private static SshBlockInfo Info(SshBlock row, BlockOffences offences) => SshGuardMapper.ToInfo(row, offences.Offence, offences.Earlier);

    /// <summary>A person's block. Refused with words when the address may not be blocked or the firewall cannot.</summary>
    public async Task<BlockSshAddressResult> BlockAsync(BlockSshAddressRequest request, int defaultMinutes, SshBlockActor by, IpKey? caller, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(by);
        if (request is null || string.IsNullOrWhiteSpace(request.Address))
        {
            return Refused("Enter an IPv4 or IPv6 address.");
        }

        if (!FirewallGuardRules.TryParseAddress(request.Address.Trim(), out _, out var network, out var problem))
        {
            return Refused(problem);
        }

        var minutes = request.Minutes ?? defaultMinutes;
        if (minutes is < 1 or > MaxBlockMinutes)
        {
            return Refused($"A block lasts 1 to {MaxBlockMinutes} minutes (30 days).");
        }

        var key = IpKey.FromAddress(network.BaseAddress);
        var visitor = new IpNetwork(key, network.PrefixLength);
        if (SshNeverBlock.Refusal(visitor, automatic: false, await never.FactsAsync(caller, cancellationToken)) is { } refusal)
        {
            await AuditAsync(AuditBlock, AuditResult.Denied, by, NetworkText(network), new() { ["reason"] = refusal });
            return Refused(refusal);
        }

        var reason = string.IsNullOrWhiteSpace(request.Reason) ? $"Blocked by {by.Name}" : request.Reason.Trim();
        var outcome = await BlockCoreAsync(network, _ => minutes, Clip(reason), automatic: false, by.Name, cancellationToken);
        await AuditAsync(
            AuditBlock,
            outcome.Problems.Length == 0 ? AuditResult.Success : AuditResult.Failed,
            by,
            NetworkText(network),
            new() { ["minutes"] = minutes.ToString(CultureInfo.InvariantCulture), ["reason"] = outcome.Problems.FirstOrDefault() ?? reason });
        return outcome;
    }

    /// <summary>
    /// Auto-block: each flagged address that may be blocked and is not blocked now, for the step of
    /// the ladder its offence takes (at most <see cref="MaxBlockMinutes"/>). Returns the ones
    /// blocked with when each block ends; the rest are offered again later.
    /// </summary>
    public async Task<IReadOnlyList<SshAutoBlocked>> AutoBlockAsync(IReadOnlyList<SshFlagged> flagged, AutoBlockSettings ladder, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(flagged);
        ArgumentNullException.ThrowIfNull(ladder);
        if (flagged.Count == 0)
        {
            return [];
        }

        var steps = BlockLadder.StepsOf(ladder);
        var facts = await never.FactsAsync(caller: null, cancellationToken);
        var blocked = new List<SshAutoBlocked>();
        foreach (var candidate in flagged)
        {
            if (SshNeverBlock.Refusal(candidate.Visitor, automatic: true, facts) is { } refusal)
            {
                LogAutoBlockSkipped(logger, candidate.Visitor.Text, refusal);
                continue;
            }

            var network = new IPNetwork(candidate.Visitor.Base.ToAddress(), candidate.Visitor.Prefix);
            var reason = $"Guessed {candidate.Count.ToString(CultureInfo.InvariantCulture)} SSH passwords";
            var minutes = 0;
            var outcome = await BlockCoreAsync(
                network,
                offence => minutes = BlockLadder.ForSsh(BlockLadder.Minutes(offence, steps)),
                reason,
                automatic: true,
                by: null,
                cancellationToken,
                BlockLadder.LookbackOf(ladder));
            if (outcome.Problems.Length > 0)
            {
                LogAutoBlockFailed(logger, candidate.Visitor.Text, outcome.Problems[0]);
                continue;
            }

            blocked.Add(new SshAutoBlocked(candidate, outcome.Blocked!.ExpiresAtUnixMs));
            await AuditAsync(AuditBlock, AuditResult.Success, _core, NetworkText(network), new()
            {
                ["minutes"] = minutes.ToString(CultureInfo.InvariantCulture),
                ["offence"] = (outcome.Blocked.Offence ?? 0).ToString(CultureInfo.InvariantCulture),
                ["automatic"] = "true",
                ["reason"] = reason,
            });
        }

        return blocked;
    }

    /// <summary>Takes the block out now. Problems say why it could not be.</summary>
    public Task<string[]> UnblockAsync(long id, SshBlockActor by, CancellationToken cancellationToken) =>
        UnblockAsync(id, by, forgive: false, cancellationToken);

    /// <summary>
    /// Takes the block out now. Forgiving also resets the address's count, so its next offence is
    /// the first again; otherwise the count stays (T034). Problems say why it could not be.
    /// </summary>
    public async Task<string[]> UnblockAsync(long id, SshBlockActor by, bool forgive, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        string[] problems;
        string target = id.ToString(CultureInfo.InvariantCulture);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var row = await db.SshBlocks.FirstOrDefaultAsync(b => b.Id == id, cancellationToken);
            if (row is null)
            {
                problems = ["There is no such block."];
            }
            else
            {
                target = row.Network;
                problems = await RemoveRulesAsync([row], cancellationToken);
                if (problems.Length == 0)
                {
                    db.SshBlocks.Remove(row);
                    await db.SaveChangesAsync(cancellationToken);
                    var now = Now;
                    await BlockHistoryStore.EndAsync(db, BlockSource.Ssh, row.Network, now, cancellationToken);
                    if (forgive)
                    {
                        await BlockHistoryStore.ForgiveAsync(db, BlockSource.Ssh, row.Network, now, cancellationToken);
                    }

                    _letIn.Enqueue(row.Network);
                }
            }
        }
        finally
        {
            _gate.Release();
        }

        await AuditAsync(forgive ? AuditForgive : AuditUnblock, problems.Length == 0 ? AuditResult.Success : AuditResult.Failed, by, target, new()
        {
            ["reason"] = problems.FirstOrDefault(),
        });
        return problems;
    }

    /// <summary>
    /// Ended blocks come out (rules first, then the row), and every block in force gets its rules
    /// back if they went missing. Returns how many rules changed. Never throws for the firewall.
    /// </summary>
    public async Task<int> SweepAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var now = Now;
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var rows = await db.SshBlocks.ToListAsync(cancellationToken);
            if (rows.Count == 0)
            {
                return 0;
            }

            var changed = 0;
            var ended = rows.Where(b => b.ExpiresAt <= now).ToList();
            if (ended.Count > 0)
            {
                try
                {
                    changed += await firewall.ApplyGuardAsync([.. ended.Select(Guard).OfType<FirewallGuardBlock>()], add: false, cancellationToken);
                    db.SshBlocks.RemoveRange(ended);
                    await db.SaveChangesAsync(cancellationToken);
                    foreach (var row in ended)
                    {
                        await AuditAsync(AuditUnblock, AuditResult.Success, _core, row.Network, new() { ["reason"] = "The block ended." });
                    }
                }
                catch (Exception failure) when (IsFirewallFailure(failure))
                {
                    LogSweepFailed(logger, failure);
                }
            }

            var active = rows.Where(b => b.ExpiresAt > now).Select(Guard).OfType<FirewallGuardBlock>().ToList();
            if (active.Count > 0)
            {
                try
                {
                    var restored = await firewall.ApplyGuardAsync(active, add: true, cancellationToken);
                    if (restored > 0)
                    {
                        LogRestored(logger, restored);
                    }

                    changed += restored;
                }
                catch (Exception failure) when (IsFirewallFailure(failure))
                {
                    LogSweepFailed(logger, failure);
                }
            }

            return changed;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>The block in force for each address (its network text), for the attempts card.</summary>
    public async Task<Dictionary<string, (long Id, long Until)>> ActiveByNetworkAsync(CancellationToken cancellationToken)
    {
        var now = Now;
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = await db.SshBlocks.AsNoTracking().Where(b => b.ExpiresAt > now).Select(b => new { b.Id, b.Network, b.ExpiresAt }).ToListAsync(cancellationToken);
        return rows.ToDictionary(r => r.Network, r => (r.Id, r.ExpiresAt), StringComparer.Ordinal);
    }

    /// <param name="minutesFor">The block's length for the offence it is (for a block by hand, the length asked for).</param>
    /// <param name="lookbackDays">How far back earlier blocks count; null reads it from the saved settings.</param>
    private async Task<BlockSshAddressResult> BlockCoreAsync(
        IPNetwork network,
        Func<int, int> minutesFor,
        string reason,
        bool automatic,
        string? by,
        CancellationToken cancellationToken,
        int? lookbackDays = null)
    {
        var ports = (await sshd.ReadAsync(cancellationToken)).Ports;
        if (ports.Length == 0)
        {
            return Refused("The core cannot tell which port SSH listens on, so it cannot block anything at the firewall.");
        }

        var text = NetworkText(network);
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var row = await db.SshBlocks.FirstOrDefaultAsync(b => b.Network == text, cancellationToken);
            if (row is null && await db.SshBlocks.CountAsync(cancellationToken) >= MaxBlocks)
            {
                return Refused($"The guard blocks at most {MaxBlocks} addresses at once. Unblock some first.");
            }

            var stale = row is not null && !SamePorts(row.Ports, ports) ? Guard(row) : null;
            try
            {
                if (stale is not null)
                {
                    await firewall.ApplyGuardAsync([stale], add: false, cancellationToken);
                }

                await firewall.ApplyGuardAsync([new FirewallGuardBlock(network, ports)], add: true, cancellationToken);
            }
            catch (Exception failure) when (IsFirewallFailure(failure))
            {
                return Refused($"The firewall did not take the block, so nothing changed: {failure.Message}");
            }

            var now = Now;
            var lookback = lookbackDays ?? BlockLadder.LookbackOf(await BlockHistoryStore.SettingsAsync(db, cancellationToken));
            var offence = automatic
                ? (await BlockHistoryStore.NextOffencesAsync(db, BlockSource.Ssh, [text], time, lookback, cancellationToken))[text]
                : 0;
            var minutes = minutesFor(offence);
            if (row is null)
            {
                row = new SshBlock { Network = text, Ports = "[]", Reason = reason };
                db.SshBlocks.Add(row);
            }
            else if (row.Automatic && row.ExpiresAt > now)
            {
                // This block takes the place of the automatic one in force, which ends here.
                await BlockHistoryStore.EndAsync(db, BlockSource.Ssh, text, now, cancellationToken);
            }

            row.Ports = JsonSerializer.Serialize(ports);
            row.Reason = reason;
            row.Automatic = automatic;
            row.CreatedAt = now;
            row.CreatedBy = by;
            row.ExpiresAt = now + (minutes * 60_000L);
            row.Country = Country(network);
            if (automatic)
            {
                BlockHistoryStore.Add(db, BlockSource.Ssh, text, kind: null, reason, offence, now, row.ExpiresAt);
            }

            await db.SaveChangesAsync(cancellationToken);
            var offences = await BlockHistoryStore.OffencesAsync(db, BlockSource.Ssh, [(text, now)], time, lookback, cancellationToken);
            return new BlockSshAddressResult([], Info(row, offences[(text, now)]));
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<string[]> RemoveRulesAsync(IReadOnlyList<SshBlock> rows, CancellationToken cancellationToken)
    {
        try
        {
            await firewall.ApplyGuardAsync([.. rows.Select(Guard).OfType<FirewallGuardBlock>()], add: false, cancellationToken);
            return [];
        }
        catch (Exception failure) when (IsFirewallFailure(failure))
        {
            return [$"The firewall did not let the address back, so the block stays: {failure.Message}"];
        }
    }

    private string? Country(IPNetwork network)
    {
        var country = geo?.Lookup(IpKey.FromAddress(network.BaseAddress));
        return country is null or GeoCountry.Unknown ? null : country;
    }

    /// <summary>The core itself: auto-block and blocks that ended.</summary>
    private static readonly SshBlockActor _core = new("the SSH guard");

    private Task<AuditEvent> AuditAsync(string action, string result, SshBlockActor by, string target, Dictionary<string, string?> parameters)
    {
        parameters["by"] = by.Name;
        return audit.AppendAsync(new AuditEntry(action, result, by.UserId, by.DeviceId, by.PeerUid, target, parameters), CancellationToken.None);
    }

    /// <summary>"203.0.113.7/32" or "2001:db8:1:2::/64", as rows keep it.</summary>
    internal static string NetworkText(IPNetwork network) => network.ToString();

    private static FirewallGuardBlock? Guard(SshBlock row) =>
        IPNetwork.TryParse(row.Network, out var network) && FirewallManager.SshPorts(row.Ports) is { } ports
            ? new FirewallGuardBlock(network, ports)
            : null;

    private static bool SamePorts(string json, int[] ports) =>
        FirewallManager.SshPorts(json) is { } saved && saved.Order().SequenceEqual(ports.Order());

    private static bool IsFirewallFailure(Exception failure) =>
        failure is FirewallRefusedException or FirewallStepFailedException or Execution.ProcessStartException or Execution.ProcessFailedException
            or IOException or UnauthorizedAccessException;

    private static string Clip(string text) => text.Length <= MaxReasonLength ? text : text[..MaxReasonLength];

    private static BlockSshAddressResult Refused(string problem) => new([problem]);

    [LoggerMessage(Level = LogLevel.Information, Message = "SSH guard: auto-block left {Address} alone: {Reason}")]
    private static partial void LogAutoBlockSkipped(ILogger logger, string address, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "SSH guard: could not block {Address}: {Problem}")]
    private static partial void LogAutoBlockFailed(ILogger logger, string address, string problem);

    [LoggerMessage(Level = LogLevel.Warning, Message = "SSH guard: put back {Count} missing firewall rules.")]
    private static partial void LogRestored(ILogger logger, int count);

    [LoggerMessage(Level = LogLevel.Warning, Message = "SSH guard: the firewall sweep failed; trying again in a minute.")]
    private static partial void LogSweepFailed(ILogger logger, Exception error);
}
