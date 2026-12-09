using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Cloudflare;
using Runova.ServerCore.Compatibility;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Blocklists;

/// <summary>
/// Shared blocklists (T039). An Owner turns a source on; the core then downloads its feeds once a
/// day, keeps the last good copy of each, filters them (<see cref="BlocklistFilter"/>) and writes
/// what is left to lists.conf (<see cref="ListsFile"/>). Every tick rewrites the file from the
/// stored copies, so a change to the allowlist, to Cloudflare's ranges or to the apps connected
/// reaches nginx without a download. A download that fails keeps the copy before it and raises a
/// Warning alert, which the next one that works resolves.
/// </summary>
internal sealed partial class BlocklistService(
    IDbContextFactory<CoreDbContext> contexts,
    BlocklistFetcher fetcher,
    ListsFile lists,
    IDataProtectionProvider protection,
    AlertCenter alerts,
    IAppAddresses apps,
    TimeProvider time,
    BlocklistOptions options,
    ILogger<BlocklistService> logger) : IDisposable
{
    public const string AlertPrefix = "blocklist:";

    private readonly SemaphoreSlim _gate = new(1, 1);

    private readonly IDataProtector _keys = protection.CreateProtector(FrozenIdentifiers.BlocklistKeyPurpose);

    /// <summary>What nginx was last given, for the counts; null until the first rebuild.</summary>
    private BlocklistFiltered? _filtered;

    private string? _nginxError;

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    public void Dispose() => _gate.Dispose();

    public static string AlertResource(string sourceId) => AlertPrefix + sourceId;

    public async Task<BlocklistsInfo> ListAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            _filtered ??= await FilterAsync(db, cancellationToken);
            return await InfoAsync(db, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Turns a source on and downloads it at once. The caller checks the role and the step-up.</summary>
    public Task<BlocklistsResult> EnableAsync(string? sourceId, string by, CancellationToken cancellationToken) =>
        ChangeAsync(sourceId, async (db, source, row) =>
        {
            if (source.NeedsKey && row?.ProtectedKey is null)
            {
                return $"{source.Name} needs an API key. Save one first.";
            }

            if (row is null)
            {
                row = new BlocklistSourceRecord { Id = source.Id };
                db.BlocklistSources.Add(row);
            }

            if (!row.Enabled)
            {
                row.Enabled = true;
                row.EnabledBy = by;
                row.EnabledAt = Now;
                row.Error = null;
                row.FailingSince = null;
            }

            await db.SaveChangesAsync(cancellationToken);
            await FetchAsync(db, source, row, cancellationToken);
            return null;
        }, cancellationToken);

    /// <summary>Turns a source off: its entries leave nginx at once and its stored copy goes.</summary>
    public Task<BlocklistsResult> DisableAsync(string? sourceId, CancellationToken cancellationToken) =>
        ChangeAsync(sourceId, async (db, source, row) =>
        {
            await TurnOffAsync(db, source, row, cancellationToken);
            return null;
        }, cancellationToken);

    /// <summary>Saves (sealed) or removes the key of a source that takes one; removing it turns the source off.</summary>
    public Task<BlocklistsResult> SaveKeyAsync(string? sourceId, string? key, CancellationToken cancellationToken) =>
        ChangeAsync(sourceId, async (db, source, row) =>
        {
            if (!source.NeedsKey)
            {
                return $"{source.Name} does not take a key.";
            }

            var text = key?.Trim() ?? string.Empty;
            if (text.Length == 0)
            {
                if (row is not null)
                {
                    row.ProtectedKey = null;
                    await TurnOffAsync(db, source, row, cancellationToken);
                }

                return null;
            }

            if (!KeyShape().IsMatch(text))
            {
                return "That does not look like an API key: it should be 16 to 256 letters, digits, dashes or underscores.";
            }

            if (row is null)
            {
                row = new BlocklistSourceRecord { Id = source.Id };
                db.BlocklistSources.Add(row);
            }

            row.ProtectedKey = _keys.Protect(text);
            await db.SaveChangesAsync(cancellationToken);
            if (row.Enabled)
            {
                await FetchAsync(db, source, row, cancellationToken);
            }

            return null;
        }, cancellationToken);

    /// <summary>Downloads every source that is on, whether or not it is due.</summary>
    public async Task<BlocklistsResult> RefreshAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            foreach (var (source, row) in await EnabledAsync(db, cancellationToken))
            {
                await FetchAsync(db, source, row, cancellationToken);
            }

            await RebuildAsync(db, cancellationToken);
            return new BlocklistsResult([], await InfoAsync(db, cancellationToken));
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Downloads the sources that are due (a day after the last good copy, an hour after a failure), then rewrites lists.conf if what nginx should refuse changed.</summary>
    public async Task TickAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var now = Now;
            foreach (var (source, row) in await EnabledAsync(db, cancellationToken))
            {
                var due = row.Error is null
                    ? now - (row.UpdatedAt ?? 0) >= (long)options.Refresh.TotalMilliseconds
                    : now - (row.CheckedAt ?? 0) >= (long)options.Retry.TotalMilliseconds;
                if (due)
                {
                    await FetchAsync(db, source, row, cancellationToken);
                }
            }

            await RebuildAsync(db, cancellationToken);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Which of the sources that are on hold the address, and whether nginx refuses it for them.</summary>
    public async Task<BlocklistAddressCheck> CheckAsync(string? text, CancellationToken cancellationToken)
    {
        var trimmed = text?.Trim() ?? string.Empty;
        if (!IpKey.TryParse(trimmed, out var address))
        {
            return new BlocklistAddressCheck(["Enter one IP address, like 203.0.113.7 or 2001:db8::1."], null, []);
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var exclusions = await ExclusionsAsync(db, cancellationToken);
        var matches = new List<BlocklistMatch>();
        foreach (var (source, _) in await EnabledAsync(db, cancellationToken))
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in await EntriesAsync(db, source, cancellationToken))
            {
                if (IpNetwork.TryParse(entry, out var network) && network.Contains(address) && seen.Add(entry))
                {
                    var reason = BlocklistFilter.Reason(network, exclusions);
                    matches.Add(new BlocklistMatch(source.Id, source.Name, entry, reason is null, reason));
                }
            }
        }

        return new BlocklistAddressCheck([], address.ToString(), [.. matches]);
    }

    private async Task<BlocklistsResult> ChangeAsync(
        string? sourceId,
        Func<CoreDbContext, BlocklistSource, BlocklistSourceRecord?, Task<string?>> change,
        CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            if (BlocklistSources.Find(sourceId) is not { } source)
            {
                return new BlocklistsResult(["There is no such blocklist."], await InfoAsync(db, cancellationToken));
            }

            var row = await db.BlocklistSources.FirstOrDefaultAsync(s => s.Id == source.Id, cancellationToken);
            var problem = await change(db, source, row);
            if (problem is not null)
            {
                return new BlocklistsResult([problem], await InfoAsync(db, cancellationToken));
            }

            await RebuildAsync(db, cancellationToken);
            return new BlocklistsResult([], await InfoAsync(db, cancellationToken));
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task TurnOffAsync(CoreDbContext db, BlocklistSource source, BlocklistSourceRecord? row, CancellationToken cancellationToken)
    {
        if (row is not null)
        {
            row.Enabled = false;
            row.Error = null;
            row.FailingSince = null;
            row.CheckedAt = null;
            row.UpdatedAt = null;
        }

        var feeds = source.Feeds.Select(feed => feed.Id).ToList();
        db.BlocklistFeeds.RemoveRange(await db.BlocklistFeeds.Where(f => feeds.Contains(f.Id)).ToListAsync(cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
        await alerts.ResolveAsync(AlertKind.BlocklistFetchFailed, AlertResource(source.Id), cancellationToken);
    }

    /// <summary>Downloads every feed of the source. A feed that fails keeps its stored copy; the source fails with the first reason.</summary>
    private async Task FetchAsync(CoreDbContext db, BlocklistSource source, BlocklistSourceRecord row, CancellationToken cancellationToken)
    {
        var now = Now;
        string? problem = null;
        string? key = null;
        if (row.ProtectedKey is { } sealedKey)
        {
            try
            {
                key = _keys.Unprotect(sealedKey);
            }
            catch (CryptographicException)
            {
                problem = $"The saved key for {source.Name} can no longer be read. Save it again.";
            }
        }

        if (problem is null)
        {
            foreach (var feed in source.Feeds)
            {
                var stored = await db.BlocklistFeeds.FirstOrDefaultAsync(f => f.Id == feed.Id, cancellationToken);
                var cache = stored is null ? BlocklistCache.None : new BlocklistCache(stored.ETag, stored.LastModified);
                var result = await fetcher.FetchAsync(source, feed, cache, key, cancellationToken);
                var failure = result switch
                {
                    BlocklistFetchResult.Fresh fresh => Store(db, source, feed, stored, fresh, now),
                    BlocklistFetchResult.NotModified => null,
                    BlocklistFetchResult.Failed failed => failed.Problem,
                    _ => throw new InvalidOperationException("Unknown download result."),
                };
                problem ??= failure;
            }
        }

        row.CheckedAt = now;
        if (problem is null)
        {
            row.UpdatedAt = now;
            row.Error = null;
            row.FailingSince = null;
            await db.SaveChangesAsync(cancellationToken);
            await alerts.ResolveAsync(AlertKind.BlocklistFetchFailed, AlertResource(source.Id), cancellationToken);
            return;
        }

        row.Error = problem.Length > BlocklistModel.MaxError ? problem[..BlocklistModel.MaxError] : problem;
        row.FailingSince ??= now;
        await db.SaveChangesAsync(cancellationToken);
        LogFetchFailed(logger, source.Name, problem);
        var kept = row.UpdatedAt is null
            ? "Nothing from it is blocked until a download works."
            : "The copy from the last download that worked stays in use.";
        await alerts.RaiseAsync(AlertKind.BlocklistFetchFailed, AlertResource(source.Id), AlertSeverity.Warning, $"{source.Name} could not be updated: {problem} {kept}", cancellationToken);
    }

    /// <summary>Keeps a fresh copy that parses, with its validators; returns why one that does not cannot be used.</summary>
    private static string? Store(CoreDbContext db, BlocklistSource source, BlocklistFeed feed, BlocklistFeedRecord? stored, BlocklistFetchResult.Fresh fresh, long now)
    {
        var parse = BlocklistParsers.Parse(feed.Format, fresh.Text);
        if (parse.Problem is { } problem)
        {
            return problem;
        }

        if (stored is null)
        {
            stored = new BlocklistFeedRecord { Id = feed.Id, SourceId = source.Id };
            db.BlocklistFeeds.Add(stored);
        }

        stored.ETag = fresh.Cache.ETag is { Length: <= 512 } etag ? etag : null;
        stored.LastModified = fresh.Cache.LastModified is { Length: <= 64 } modified ? modified : null;
        stored.Entries = string.Join('\n', parse.Entries);
        stored.Count = parse.Entries.Count;
        stored.UpdatedAt = now;
        return null;
    }

    /// <summary>Filters the stored copies and has nginx refuse the result; when nginx refuses, the lists before stay and the reason is kept.</summary>
    private async Task RebuildAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        var filtered = await FilterAsync(db, cancellationToken);
        var outcome = await lists.ApplyAsync(filtered.Networks, cancellationToken);
        if (outcome.Applied)
        {
            _filtered = filtered;
            _nginxError = null;
            return;
        }

        _nginxError = outcome.Error ?? "nginx refused the lists.";
        LogNginxRefused(logger, _nginxError);
    }

    private async Task<BlocklistFiltered> FilterAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        var inputs = new List<BlocklistInput>();
        foreach (var (source, _) in await EnabledAsync(db, cancellationToken))
        {
            inputs.Add(new BlocklistInput(source.Id, await EntriesAsync(db, source, cancellationToken)));
        }

        return BlocklistFilter.Apply(inputs, await ExclusionsAsync(db, cancellationToken));
    }

    private async Task<BlocklistExclusions> ExclusionsAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        var originLock = await db.OriginLock.AsNoTracking().FirstOrDefaultAsync(s => s.Id == OriginLockSetting.SingletonId, cancellationToken);
        var cloudflare = OriginLockRows.Ranges(originLock) is { } ranges ? CloudflareRangeList.All(ranges) : GeoCountry.CloudflareDefaults;
        var traffic = await db.TrafficSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Id == TrafficSetting.SingletonId, cancellationToken);
        var allowlist = traffic is null ? [] : JsonSerializer.Deserialize<string[]>(traffic.Allowlist) ?? [];
        return new BlocklistExclusions(Networks(cloudflare), Networks(allowlist), await apps.CurrentAsync(cancellationToken));
    }

    private static IpNetwork[] Networks(IEnumerable<string> texts) =>
        [.. texts.Select(text => IpNetwork.TryParse(text, out var network) ? network : (IpNetwork?)null).OfType<IpNetwork>()];

    private static async Task<List<(BlocklistSource Source, BlocklistSourceRecord Row)>> EnabledAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        var rows = await db.BlocklistSources.Where(s => s.Enabled).ToDictionaryAsync(s => s.Id, StringComparer.Ordinal, cancellationToken);
        return [.. BlocklistSources.All.Where(source => rows.ContainsKey(source.Id)).Select(source => (source, rows[source.Id]))];
    }

    private static async Task<string[]> EntriesAsync(CoreDbContext db, BlocklistSource source, CancellationToken cancellationToken)
    {
        var feeds = source.Feeds.Select(feed => feed.Id).ToList();
        var texts = await db.BlocklistFeeds.AsNoTracking().Where(f => feeds.Contains(f.Id)).Select(f => f.Entries).ToListAsync(cancellationToken);
        return [.. texts.SelectMany(text => text.Split('\n', StringSplitOptions.RemoveEmptyEntries))];
    }

    private async Task<BlocklistsInfo> InfoAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        var rows = await db.BlocklistSources.AsNoTracking().ToDictionaryAsync(s => s.Id, StringComparer.Ordinal, cancellationToken);
        var counts = await db.BlocklistFeeds.AsNoTracking()
            .GroupBy(f => f.SourceId)
            .Select(group => new { group.Key, Count = group.Sum(f => f.Count) })
            .ToDictionaryAsync(c => c.Key, c => c.Count, StringComparer.Ordinal, cancellationToken);
        var sources = BlocklistSources.All.Select(source =>
        {
            var row = rows.GetValueOrDefault(source.Id);
            var enabled = row?.Enabled == true;
            var state = !enabled ? BlocklistState.Off
                : row!.Error is not null ? BlocklistState.Failing
                : row.UpdatedAt is null ? BlocklistState.Waiting
                : BlocklistState.Ok;
            var used = enabled ? _filtered?.Sources.GetValueOrDefault(source.Id) : null;
            BlocklistDropCount[] leftOut = used is null
                ? []
                : [.. used.Dropped.OrderBy(d => d.Key).Select(d => new BlocklistDropCount(d.Key, d.Value))];
            return BlocklistMapper.ToInfo(
                source,
                hasKey: row?.ProtectedKey is not null,
                enabled,
                state,
                entries: enabled ? counts.GetValueOrDefault(source.Id) : 0,
                inUse: used?.Used ?? 0,
                leftOut,
                updatedAtUnixMs: enabled ? row!.UpdatedAt : null,
                checkedAtUnixMs: enabled ? row!.CheckedAt : null,
                error: enabled ? row!.Error : null,
                failingSinceUnixMs: enabled ? row!.FailingSince : null,
                enabledBy: enabled ? row!.EnabledBy : null);
        }).ToArray();
        return new BlocklistsInfo(
            sources,
            await lists.IncludedAsync(cancellationToken),
            _filtered?.Networks.Count ?? 0,
            (long)options.Refresh.TotalMilliseconds,
            _nginxError);
    }

    [GeneratedRegex("^[A-Za-z0-9_-]{16,256}$", RegexOptions.CultureInvariant)]
    private static partial Regex KeyShape();

    [LoggerMessage(Level = LogLevel.Warning, Message = "The blocklist {Source} could not be updated; its last good copy stays in use: {Problem}")]
    private static partial void LogFetchFailed(ILogger logger, string source, string problem);

    [LoggerMessage(Level = LogLevel.Warning, Message = "nginx refused the shared blocklists; the ones before stay in use: {Error}")]
    private static partial void LogNginxRefused(ILogger logger, string error);
}
