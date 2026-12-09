using System.IO.Compression;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.ServerChanges;

/// <summary>
/// When the check runs by itself (T037). Files every Every (stamps first, a full read every
/// FullEvery), the SUID walk every WalkEvery, the first round FirstAfter after start. The tests
/// turn the background off and call the check themselves.
/// </summary>
internal sealed record ServerChangesOptions(
    bool RunInBackground = true,
    TimeSpan? Every = null,
    TimeSpan? FirstAfter = null,
    TimeSpan? FullEvery = null,
    TimeSpan? WalkEvery = null,
    int MaxSetIdEntries = SetIdSource.DefaultMaxEntries,
    TimeSpan? WalkPause = null)
{
    public TimeSpan CheckEvery => Every ?? TimeSpan.FromMinutes(5);

    public TimeSpan FirstDelay => FirstAfter ?? TimeSpan.FromSeconds(30);

    public TimeSpan FullReadEvery => FullEvery ?? TimeSpan.FromHours(6);

    public TimeSpan SetIdEvery => WalkEvery ?? TimeSpan.FromMinutes(30);

    /// <summary>The rest the SUID walk takes every 2,000 entries.</summary>
    public TimeSpan PauseEvery2000 => WalkPause ?? TimeSpan.FromMilliseconds(20);
}

/// <summary>What one check should read.</summary>
[Flags]
internal enum CheckScope
{
    /// <summary>Only the files whose stamps moved.</summary>
    Quick = 0,

    /// <summary>Every file, whatever its stamps say.</summary>
    Full = 1,

    /// <summary>The SUID walk too.</summary>
    Walk = 2,

    Everything = Full | Walk,
}

/// <summary>A change refused by the core, in words for the person.</summary>
internal sealed class ServerChangeRefusedException(string message) : Exception(message);

/// <summary>What a change keeps of its item, before and after.</summary>
internal sealed record ServerChangeDetail(WatchedItem? Before, WatchedItem? After);

/// <summary>
/// The Server changes check (T037). The first look at a source takes its baseline without a word.
/// After that each change becomes a row that waits until someone says "This was me" (it goes into
/// the baseline) or, for an added key, undoes it. Changes Runova made itself are folded into the
/// baseline as they are found, with an audit entry, when a marker written before the file covers
/// them. One alert names what is waiting.
/// </summary>
internal sealed partial class ServerChangesService : IDisposable
{
    public const string Resource = "server-changes";
    public const int DefaultPage = 50;
    public const int MaxPage = 200;
    public const int MaxAccept = 500;

    /// <summary>The core's own unit, which the installer writes while the core is stopped.</summary>
    public const string CoreUnitPath = "/etc/systemd/system/runova-core.service";

    private readonly IDbContextFactory<CoreDbContext> _contexts;
    private readonly IServerFiles _files;
    private readonly ExpectedServerChanges _expected;
    private readonly AlertCenter _alerts;
    private readonly AuditLog _audit;
    private readonly Redactor _redactor;
    private readonly TimeProvider _time;
    private readonly ServerChangesOptions _options;
    private readonly ILogger<ServerChangesService> _logger;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly long _startedAtMs;
    private readonly IReadOnlyList<WatchedSource> _sources;

    public ServerChangesService(
        IDbContextFactory<CoreDbContext> contexts,
        IServerFiles files,
        ExpectedServerChanges expected,
        AlertCenter alerts,
        AuditLog audit,
        Redactor redactor,
        TimeProvider time,
        ServerChangesOptions options,
        ILogger<ServerChangesService> logger)
    {
        _contexts = contexts;
        _files = files;
        _expected = expected;
        _alerts = alerts;
        _audit = audit;
        _redactor = redactor;
        _time = time;
        _options = options;
        _logger = logger;
        _startedAtMs = time.GetUtcNow().ToUnixTimeMilliseconds();
        _sources = WatchedSources.All(options.MaxSetIdEntries);
    }

    private long Now => _time.GetUtcNow().ToUnixTimeMilliseconds();

    public IReadOnlyList<WatchedSource> Sources => _sources;

    public void Dispose() => _gate.Dispose();

    /// <summary>Reads the sources the scope asks for, records what changed and brings the alert up to date. Returns how many new changes wait.</summary>
    public async Task<int> CheckAsync(CheckScope scope, CancellationToken cancellationToken, string? onlySource = null)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var found = await CheckLockedAsync(scope, onlySource, cancellationToken);
            await UpdateAlertAsync(cancellationToken);
            return found;
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<ServerChangesReport> ReportAsync(ServerChangesQuery? query, CancellationToken cancellationToken)
    {
        query ??= new ServerChangesQuery();
        var limit = Math.Clamp(query.Limit ?? DefaultPage, 1, MaxPage);
        await using var db = await _contexts.CreateDbContextAsync(cancellationToken);
        var rows = db.ServerChanges.AsNoTracking().AsQueryable();
        if (!query.AllStatuses && query.Status is { } status)
        {
            rows = rows.Where(row => row.Status == status);
        }

        if (query.Kind is { } kind)
        {
            rows = rows.Where(row => row.Kind == kind);
        }

        if (query.BeforeId is { } before)
        {
            rows = rows.Where(row => row.Id < before);
        }

        var page = await rows.OrderByDescending(row => row.Id).Take(limit + 1).ToListAsync(cancellationToken);
        var baselines = await db.ServerBaselines.AsNoTracking().ToListAsync(cancellationToken);
        var pending = await db.ServerChanges.CountAsync(row => row.Status == ServerChangeStatus.Pending, cancellationToken);
        return new ServerChangesReport(
            [.. page.Take(limit).Select(ToInfo)],
            page.Count > limit ? page[limit - 1].Id : null,
            pending,
            [.. _sources.Select(ServerChangesMapper.ToPlace)],
            baselines.Count == 0 ? null : baselines.Min(row => row.TakenAt),
            baselines.Count == 0 ? null : baselines.Max(row => row.CheckedAt),
            [.. baselines.SelectMany(row => ReadStrings(row.Problems)).Distinct(StringComparer.Ordinal)]);
    }

    /// <summary>"This was me": each waiting change goes into the baseline. Returns the rows it accepted.</summary>
    public async Task<IReadOnlyList<ServerChangeRecord>> AcceptAsync(IReadOnlyCollection<long> ids, string? note, string who, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(ids);
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await _contexts.CreateDbContextAsync(cancellationToken);
            var rows = await db.ServerChanges
                .Where(row => ids.Contains(row.Id) && row.Status == ServerChangeStatus.Pending)
                .OrderBy(row => row.Id)
                .ToListAsync(cancellationToken);
            var now = Now;
            foreach (var group in rows.GroupBy(row => row.Source))
            {
                var baseline = await db.ServerBaselines.FirstOrDefaultAsync(row => row.Source == group.Key, cancellationToken);
                if (baseline is null)
                {
                    continue;
                }

                var items = ServerChangeCodec.ReadItems(baseline.Items);
                foreach (var row in group)
                {
                    items = ServerChangeDiff.Fold(items, ChangeOf(row));
                    row.Status = ServerChangeStatus.Accepted;
                    row.ResolvedAt = now;
                    row.ResolvedBy = who;
                    row.Note = note;
                }

                baseline.Items = ServerChangeCodec.WriteItems(items);
                baseline.UpdatedAt = now;
            }

            await db.SaveChangesAsync(cancellationToken);
            await UpdateAlertAsync(cancellationToken);
            return rows;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Removes the one line an added key is on, keeping the file's owner and mode. Refused for
    /// anything but an added key that still waits, for the app's own key, and when the line is
    /// gone or there more than once. Returns the row, now Undone.
    /// </summary>
    public async Task<ServerChangeRecord> UndoAsync(long id, IReadOnlyCollection<string> appKeys, string who, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(appKeys);

        // Anything new in the key files gets its own row first, so the rewrite below never folds
        // somebody else's line in quietly.
        await CheckAsync(CheckScope.Full, cancellationToken, onlySource: "ssh-keys");
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await _contexts.CreateDbContextAsync(cancellationToken);
            var row = await db.ServerChanges.FirstOrDefaultAsync(change => change.Id == id, cancellationToken)
                ?? throw new ServerChangeRefusedException("That change is not on the list any more.");
            var change = ChangeOf(row);
            if (!CanUndo(row, change) || change.After?.SshKey is not { } key || change.File is not { } path)
            {
                throw new ServerChangeRefusedException("Only an added SSH key that is still waiting can be undone.");
            }

            if (key.Fingerprint is { } fingerprint && appKeys.Contains(fingerprint, StringComparer.Ordinal))
            {
                throw new ServerChangeRefusedException("This is the key the app signs in to the server with, so the core will not remove it.");
            }

            var stat = _files.Stat(path);
            var bytes = stat is { Type: ServerFileType.File } ? _files.Read(path, WatchedSource.MaxTextBytes, out _) : null;
            if (stat is null || bytes is null)
            {
                throw new ServerChangeRefusedException($"{path} cannot be read, so nothing was changed.");
            }

            var matches = AuthorizedKeys.Parse(Encoding.UTF8.GetString(bytes))
                .Where(line => line.LineHash == key.LineHash && line.Fingerprint == key.Fingerprint)
                .ToList();
            if (matches.Count == 0)
            {
                throw new ServerChangeRefusedException($"That key is no longer in {path}.");
            }

            if (matches.Count > 1)
            {
                throw new ServerChangeRefusedException($"That key is in {path} more than once, so the core cannot tell which line to remove. Remove it by hand.");
            }

            var content = AuthorizedKeys.WithoutLine(bytes, matches[0].LineNumber);

            // The marker before the file, so a check in between takes the rewrite for Runova's own.
            _expected.ExpectFile(path, content, "Undo of an added SSH key", who);
            try
            {
                _files.Replace(path, content, stat);
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                throw new ServerChangeRefusedException(error.Message);
            }

            row.Status = ServerChangeStatus.Undone;
            row.ResolvedAt = Now;
            row.ResolvedBy = who;
            await db.SaveChangesAsync(cancellationToken);
            await UpdateAlertAsync(cancellationToken);
            return row;
        }
        finally
        {
            _gate.Release();
        }
    }

    public ServerChangeInfo ToInfo(ServerChangeRecord row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var change = ChangeOf(row);
        var key = change.Item.SshKey is { Unreadable: false } facts && change.File is { } file ? ServerChangesMapper.ToKeyInfo(facts, file) : null;
        return ServerChangesMapper.ToInfo(row, ServerChangeText.Before(change), ServerChangeText.After(change), CanUndo(row, change), key);
    }

    public static DetectedChange ChangeOf(ServerChangeRecord row)
    {
        ArgumentNullException.ThrowIfNull(row);
        var detail = ServerChangeCodec.ReadDetail(row.Detail);
        return new DetectedChange(row.Source, row.Kind, row.Action, row.ItemKey, detail.Before, detail.After, row.Severity, row.Summary);
    }

    private static bool CanUndo(ServerChangeRecord row, DetectedChange change) =>
        row is { Status: ServerChangeStatus.Pending, Action: ServerChangeAction.Added, Source: "ssh-keys" }
        && change.After?.SshKey is { Unreadable: false };

    private async Task<int> CheckLockedAsync(CheckScope scope, string? onlySource, CancellationToken cancellationToken)
    {
        await using var db = await _contexts.CreateDbContextAsync(cancellationToken);
        var baselines = await db.ServerBaselines.ToDictionaryAsync(row => row.Source, StringComparer.Ordinal, cancellationToken);
        var markers = _expected.All().Append(CoreUnitMarker()).ToList();
        var found = 0;
        foreach (var source in _sources)
        {
            if (onlySource is not null && source.Id != onlySource)
            {
                continue;
            }

            baselines.TryGetValue(source.Id, out var baseline);
            var snapshot = await ReadAsync(source, baseline, scope, cancellationToken);
            if (snapshot is null)
            {
                continue;
            }

            var now = Now;
            if (baseline is null)
            {
                db.ServerBaselines.Add(new ServerBaselineRecord
                {
                    Source = source.Id,
                    Items = ServerChangeCodec.WriteItems(snapshot.Items),
                    Stamps = ServerChangeCodec.WriteStamps(snapshot.Stamps),
                    Problems = WriteStrings(snapshot.Problems),
                    TakenAt = now,
                    UpdatedAt = now,
                    CheckedAt = now,
                });
                continue;
            }

            found += await RecordAsync(db, source, baseline, snapshot, markers, cancellationToken);
        }

        await db.SaveChangesAsync(cancellationToken);
        return found;
    }

    /// <summary>The source as it is now, or null when its stamps say nothing moved since the last check.</summary>
    private async Task<SourceSnapshot?> ReadAsync(WatchedSource source, ServerBaselineRecord? baseline, CheckScope scope, CancellationToken cancellationToken)
    {
        if (source is SetIdSource walk)
        {
            if (baseline is not null && !scope.HasFlag(CheckScope.Walk))
            {
                return null;
            }

            return await walk.WalkAsync(_files, token => Task.Delay(_options.PauseEvery2000, _time, token), cancellationToken);
        }

        if (baseline is not null && !scope.HasFlag(CheckScope.Full))
        {
            var stamps = source.Stamps(_files);
            if (stamps.SequenceEqual(ServerChangeCodec.ReadStamps(baseline.Stamps)))
            {
                baseline.CheckedAt = Now;
                return null;
            }
        }

        return source.Read(_files, _redactor);
    }

    /// <summary>Turns the differences of one source into rows, folds Runova's own into the baseline, and marks rows that went back as Gone.</summary>
    private async Task<int> RecordAsync(
        CoreDbContext db,
        WatchedSource source,
        ServerBaselineRecord baseline,
        SourceSnapshot snapshot,
        IReadOnlyList<ExpectedServerChange> markers,
        CancellationToken cancellationToken)
    {
        var now = Now;
        var items = ServerChangeCodec.ReadItems(baseline.Items);
        var changes = ServerChangeDiff.Compare(source, items, snapshot.Items);
        var pending = await db.ServerChanges
            .Where(row => row.Source == source.Id && row.Status == ServerChangeStatus.Pending)
            .ToListAsync(cancellationToken);
        var byKey = pending.ToDictionary(row => row.ItemKey, StringComparer.Ordinal);
        var expected = new List<(DetectedChange Change, ExpectedServerChange Marker)>();
        var found = 0;
        foreach (var change in changes)
        {
            var detail = ServerChangeCodec.WriteDetail(new ServerChangeDetail(change.Before, change.After));
            if (byKey.TryGetValue(change.Key, out var row))
            {
                if (change.Severity > row.Severity)
                {
                    row.Alerted = false;
                }

                row.Action = change.Action;
                row.Severity = change.Severity;
                row.Summary = Clip(change.Summary);
                row.File = change.File;
                row.Detail = detail;
                row.LastSeenAt = now;
                continue;
            }

            var changedAt = ChangedAt(snapshot, change.File);
            var marker = markers.FirstOrDefault(m => ExpectedServerChanges.Covers(m, source.Id, change.File, changedAt ?? (m.Sources is null ? null : now), HashNow));
            if (marker is not null)
            {
                items = ServerChangeDiff.Fold(items, change);
                expected.Add((change, marker));
                continue;
            }

            db.ServerChanges.Add(ServerChangesMapper.ToRecord(change with { Summary = Clip(change.Summary) }, detail, ServerChangeStatus.Pending, now, now));
            found++;
        }

        var still = changes.Select(change => change.Key).ToHashSet(StringComparer.Ordinal);
        foreach (var row in pending.Where(row => !still.Contains(row.ItemKey)))
        {
            row.Status = ServerChangeStatus.Gone;
            row.ResolvedAt = now;
        }

        if (expected.Count > 0)
        {
            baseline.Items = ServerChangeCodec.WriteItems(items);
            baseline.UpdatedAt = now;
            await AuditExpectedAsync(source, expected, cancellationToken);
        }

        baseline.Stamps = ServerChangeCodec.WriteStamps(snapshot.Stamps);
        baseline.Problems = WriteStrings(snapshot.Problems);
        baseline.CheckedAt = now;
        if (found > 0)
        {
            LogChangesFound(_logger, found, source.Id);
        }

        return found;
    }

    private async Task AuditExpectedAsync(WatchedSource source, List<(DetectedChange Change, ExpectedServerChange Marker)> expected, CancellationToken cancellationToken)
    {
        foreach (var group in expected.GroupBy(pair => pair.Marker.Id))
        {
            var marker = group.First().Marker;
            await _audit.AppendAsync(
                new AuditEntry(
                    "serverchanges.expected",
                    AuditResult.Success,
                    Target: source.Id,
                    Parameters: new Dictionary<string, string?>
                    {
                        ["by"] = marker.Actor,
                        ["reason"] = marker.Reason,
                        ["changes"] = string.Join('\n', group.Take(50).Select(pair => pair.Change.Summary)),
                    }),
                cancellationToken);
        }
    }

    /// <summary>One alert for everything waiting, raised again only when something new waits; resolved when nothing does.</summary>
    private async Task UpdateAlertAsync(CancellationToken cancellationToken)
    {
        await using var db = await _contexts.CreateDbContextAsync(cancellationToken);
        var pending = await db.ServerChanges
            .Where(row => row.Status == ServerChangeStatus.Pending)
            .OrderByDescending(row => row.Id)
            .ToListAsync(cancellationToken);
        if (pending.Count == 0)
        {
            await _alerts.ResolveAsync(AlertKind.ServerChanged, Resource, cancellationToken);
            return;
        }

        if (pending.TrueForAll(row => row.Alerted) && (await _alerts.OpenAsync(AlertKind.ServerChanged, cancellationToken)).Length > 0)
        {
            return;
        }

        var lines = string.Join('\n', pending.Take(3).Select(row => row.Summary));
        var message = pending.Count > 3 ? $"{lines}\nand {pending.Count - 3} more." : lines;
        await _alerts.RaiseAsync(AlertKind.ServerChanged, Resource, pending.Max(row => row.Severity), message, cancellationToken);
        foreach (var row in pending)
        {
            row.Alerted = true;
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>The installer writes the core's own unit while the core is stopped: a change to it from before this start is Runova's.</summary>
    private ExpectedServerChange CoreUnitMarker() =>
        new(Guid.Empty, CoreUnitPath, ExpectedServerChanges.AnyContent, null, "The core was installed or updated", ExpectedServerChanges.Runova, 0, _startedAtMs);

    private static long? ChangedAt(SourceSnapshot snapshot, string? file)
    {
        if (file is null)
        {
            return null;
        }

        if (snapshot.ChangedAtMs.TryGetValue(file, out var at))
        {
            return at;
        }

        // A removed file has no time of its own; its folder changed when it went.
        var folder = file[..Math.Max(file.LastIndexOf('/'), 0)];
        return snapshot.ChangedAtMs.TryGetValue(folder, out var folderAt) ? folderAt : null;
    }

    private string? HashNow(string path)
    {
        var bytes = _files.Read(path, 4 * WatchedSource.MaxTextBytes, out _);
        return bytes is null ? null : ExpectedServerChanges.HashOf(bytes);
    }

    private static string Clip(string text) => text.Length <= ServerChangesModel.MaxSummary ? text : text[..(ServerChangesModel.MaxSummary - 1)] + "…";

    private static string WriteStrings(IReadOnlyList<string> values) => JsonSerializer.Serialize(values.Take(50).ToArray());

    private static string[] ReadStrings(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<string[]>(json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Server changes: {Count} new change(s) in {Source}.")]
    private static partial void LogChangesFound(ILogger logger, int count, string source);
}

/// <summary>Gzipped JSON for the baseline's items and stamps and a change's detail.</summary>
internal static class ServerChangeCodec
{
    public static byte[] WriteItems(IReadOnlyList<WatchedItem> items) => Write(items);

    public static IReadOnlyList<WatchedItem> ReadItems(byte[] data) => Read<WatchedItem[]>(data) ?? [];

    public static byte[] WriteStamps(IReadOnlyDictionary<string, string> stamps) => Write(new SortedDictionary<string, string>(stamps.ToDictionary(), StringComparer.Ordinal));

    public static IReadOnlyDictionary<string, string> ReadStamps(byte[] data) =>
        new SortedDictionary<string, string>(Read<Dictionary<string, string>>(data) ?? [], StringComparer.Ordinal);

    public static byte[] WriteDetail(ServerChangeDetail detail) => Write(detail);

    public static ServerChangeDetail ReadDetail(byte[] data) => Read<ServerChangeDetail>(data) ?? new ServerChangeDetail(null, null);

    private static byte[] Write<T>(T value)
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Optimal, leaveOpen: true))
        {
            JsonSerializer.Serialize(gzip, value, CoreJson.Options);
        }

        return buffer.ToArray();
    }

    private static T? Read<T>(byte[] data)
    {
        if (data.Length == 0)
        {
            return default;
        }

        try
        {
            using var gzip = new GZipStream(new MemoryStream(data), CompressionMode.Decompress);
            return JsonSerializer.Deserialize<T>(gzip, CoreJson.Options);
        }
        catch (Exception error) when (error is JsonException or InvalidDataException)
        {
            return default;
        }
    }
}
