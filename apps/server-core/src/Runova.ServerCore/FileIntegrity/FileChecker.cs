using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>What one check found: the changes left after expectations, how many are new scripts, how many files it read to hash.</summary>
internal sealed record FileCheckOutcome(int Changes, int NewScripts, int Hashed, string? Problem);

/// <summary>
/// Checks one site's files (T032). The release folder is compared with its manifest (only files
/// whose size or time moved since the deploy or the last check are hashed), and the containers of
/// the service publishing the site's port with their images through docker diff, less the noise.
/// What it finds is kept for the site before expectations, so marking a path as expected shows at
/// once. New scripts (added or renamed) that nobody expects raise one Critical
/// <see cref="AlertKind.FilesChanged"/> for the site, raised again only when another one appears,
/// and resolved by the first check that finds none. One check per site at a time.
/// </summary>
internal sealed partial class FileChecker(
    IDbContextFactory<CoreDbContext> contexts,
    SiteReleases sites,
    ReleaseManifests manifests,
    IDockerEngine engine,
    AlertCenter alerts,
    TimeProvider time,
    ILogger<FileChecker> logger)
{
    /// <summary>The changes a check keeps for a site; past that the rest are counted in the problem.</summary>
    public const int MaxKept = 5000;

    /// <summary>New container files whose mode is read (for the exec bit) per container.</summary>
    public const int MaxStats = 200;

    public const int MaxNamedInAlert = 5;

    private readonly ConcurrentDictionary<string, SemaphoreSlim> _gates = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, SiteFilesProgress> _running = new(StringComparer.Ordinal);

    /// <summary>What the last scan of each release folder saw, so the next one hashes only what moved since.</summary>
    private readonly ConcurrentDictionary<string, IReadOnlyDictionary<string, ManifestEntry>> _seen = new(StringComparer.Ordinal);

    public SiteFilesProgress? Progress(string siteId) => _running.TryGetValue(siteId, out var progress) ? progress : null;

    public async Task<FileCheckOutcome> CheckAsync(string siteId, Action<string>? log, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(siteId);
        var gate = _gates.GetOrAdd(siteId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken);
        try
        {
            _running[siteId] = new SiteFilesProgress("Starting", 0, 0);
            var lookup = await sites.FindAsync(siteId, cancellationToken);
            if (!lookup.Exists)
            {
                throw new FileCheckException("There is no such website.");
            }

            if (lookup.Release is not { } release)
            {
                log?.Invoke($"{siteId} is not served by an app Runova deployed: nothing to compare.");
                await SaveAsync(siteId, null, [], null, cancellationToken);
                await alerts.ResolveAsync(AlertKind.FilesChanged, AttackMonitor.ResourcePrefix + siteId, cancellationToken);
                return new FileCheckOutcome(0, 0, 0, null);
            }

            var found = new List<FoundChange>();
            var problems = new List<string>();
            var hashed = 0;
            var manifest = await manifests.LoadAsync(release.StackId, release.Number, cancellationToken);
            if (manifest is not null)
            {
                try
                {
                    hashed = await Task.Run(() => CheckDisk(siteId, release, manifest, found, cancellationToken), cancellationToken);
                }
                catch (Exception error) when (error is FileCheckException or IOException or UnauthorizedAccessException)
                {
                    problems.Add(error is FileCheckException ? error.Message : "The release folder could not be read: " + error.Message);
                }
            }

            await CheckContainersAsync(siteId, release, found, problems, cancellationToken);
            if (found.Count > MaxKept)
            {
                problems.Add($"{found.Count} changes were found; only the first {MaxKept} are kept.");
                found.RemoveRange(MaxKept, found.Count - MaxKept);
            }

            var problem = problems.Count == 0 ? null : string.Join(' ', problems);
            if (problem is not null)
            {
                LogProblem(logger, siteId, problem);
            }

            var expected = await ExpectationsAsync(siteId, cancellationToken);
            var visible = found.Where(change => !ChangeFilter.Hidden(change.Source, change.Path, change.Script, change.Sha256, expected)).ToList();
            var newScripts = visible.Where(IsNewScript).ToList();
            await SaveAsync(siteId, release, found, problem, cancellationToken);
            await AlertAsync(siteId, release, newScripts, cancellationToken);
            log?.Invoke($"{siteId}: {visible.Count} files changed since release {release.Number}, {newScripts.Count} new scripts.");
            return new FileCheckOutcome(visible.Count, newScripts.Count, hashed, problem);
        }
        finally
        {
            _running.TryRemove(siteId, out _);
            gate.Release();
        }
    }

    /// <summary>A new script: added, or renamed to where it is, and a script.</summary>
    public static bool IsNewScript(FoundChange change) => change.Script && change.Kind is SiteFileChangeKind.Added or SiteFileChangeKind.Renamed;

    public static string Key(SiteFileSource source, string? container, string path) =>
        source == SiteFileSource.Disk ? "disk:" + path : $"container:{container}:{path}";

    private int CheckDisk(string siteId, SiteRelease release, IReadOnlyList<ManifestEntry> manifest, List<FoundChange> found, CancellationToken cancellationToken)
    {
        var folder = manifests.RevisionFolder(release.StackId, release.Number);
        var seenKey = $"{release.StackId:N}/{release.Number}";
        var known = manifest.ToDictionary(entry => entry.Path, StringComparer.Ordinal);
        if (_seen.TryGetValue(seenKey, out var seen))
        {
            foreach (var (path, entry) in seen)
            {
                known[path] = entry;
            }
        }

        _running[siteId] = new SiteFilesProgress("Release files", 0, manifest.Count);
        var scan = DiskScanner.Scan(folder, known, done => _running[siteId] = new SiteFilesProgress("Release files", done, Math.Max(done, manifest.Count)), cancellationToken);
        _seen[seenKey] = scan.Entries.ToDictionary(entry => entry.Path, StringComparer.Ordinal);
        foreach (var diff in ManifestDiff.Compare(manifest, scan.Entries))
        {
            var entry = diff.After ?? diff.Before!;
            var head = diff.After is { Kind: ManifestEntryKind.File } ? Head(folder, diff.Path) : [];
            var script = ScriptDetector.IsScript(diff.Path, entry.Kind == ManifestEntryKind.File ? entry.Mode : null, head);
            found.Add(new FoundChange(
                SiteFileSource.Disk,
                diff.Kind,
                diff.Path,
                script,
                OldPath: diff.OldPath,
                Size: diff.After?.Size,
                Mode: diff.After?.Mode,
                OldMode: diff.Kind == SiteFileChangeKind.ModeChanged ? diff.Before?.Mode : null,
                LinkTarget: diff.After?.LinkTarget,
                LinkOutside: diff.After is { Kind: ManifestEntryKind.Link, LinkTarget: { } target } && ManifestDiff.LeavesRoot(diff.Path, target),
                Sha256: diff.After?.Sha256));
        }

        return scan.Hashed;
    }

    /// <summary>The start of a file, for the shebang and ELF checks. Never through a link.</summary>
    private static byte[] Head(string folder, string path)
    {
        if (SiteFilePaths.ResolveFile(folder, path) is not { } full)
        {
            return [];
        }

        try
        {
            using var stream = File.OpenRead(full);
            var buffer = new byte[ScriptDetector.HeadBytes];
            var read = stream.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
            return buffer[..read];
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    private async Task CheckContainersAsync(string siteId, SiteRelease release, List<FoundChange> found, List<string> problems, CancellationToken cancellationToken)
    {
        IReadOnlyList<EngineContainer> containers;
        try
        {
            containers = await engine.ListContainersAsync(cancellationToken);
        }
        catch (Exception error) when (error is DockerUnavailableException or DockerRequestException)
        {
            problems.Add("Docker did not answer, so the containers were not checked.");
            return;
        }

        var own = containers
            .Select(container => container.Summary)
            .Where(summary => summary.ComposeProject == release.App && summary.ComposeService == release.Service)
            .OrderBy(summary => summary.Name, StringComparer.Ordinal)
            .ToList();
        for (var i = 0; i < own.Count; i++)
        {
            _running[siteId] = new SiteFilesProgress("Containers", i, own.Count);
            var name = own[i].Name;
            IReadOnlyList<ContainerChange> changes;
            try
            {
                changes = ChangeFilter.Files(await engine.GetContainerChangesAsync(own[i].Id, cancellationToken));
            }
            catch (Exception error) when (error is DockerNotFoundException or DockerUnavailableException or DockerRequestException)
            {
                problems.Add($"The changes of {name} could not be read.");
                continue;
            }

            var stats = 0;
            foreach (var change in changes.OrderBy(change => change.Path, StringComparer.Ordinal))
            {
                var noise = ChangeFilter.IsNoise(change.Path);
                var script = ScriptDetector.HasScriptName(change.Path);
                int? mode = null;
                if (!script && !noise && change.Kind == SiteFileChangeKind.Added && stats < MaxStats)
                {
                    stats++;
                    mode = await ModeAsync(own[i].Id, change.Path, cancellationToken);
                    script = ScriptDetector.IsExecutable(mode);
                }

                if (noise && !script)
                {
                    continue;
                }

                found.Add(new FoundChange(SiteFileSource.Container, change.Kind, change.Path, script, name, Mode: mode));
            }
        }
    }

    /// <summary>A regular file's permission bits in the container; null for anything else or when it cannot be read.</summary>
    private async Task<int?> ModeAsync(string container, string path, CancellationToken cancellationToken)
    {
        try
        {
            return await engine.StatPathAsync(container, path, cancellationToken) is { LinkTarget: null, Mode: var mode } && (mode & 0xF000) is 0 or 0x8000 ? mode & 0xFFF : null;
        }
        catch (Exception error) when (error is DockerNotFoundException or DockerPathNotFoundException or DockerRequestException or DockerUnavailableException)
        {
            return null;
        }
    }

    private async Task<List<Expectation>> ExpectationsAsync(string siteId, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return [.. (await db.FileExpectations.AsNoTracking().Where(e => e.SiteId == siteId).ToListAsync(cancellationToken)).Select(FileIntegrityMapper.ToExpectation)];
    }

    private async Task SaveAsync(string siteId, SiteRelease? release, List<FoundChange> found, string? problem, CancellationToken cancellationToken)
    {
        found.Sort((a, b) => a.Source != b.Source ? a.Source.CompareTo(b.Source) : string.CompareOrdinal(a.Path, b.Path));
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var row = await db.FileChecks.FirstOrDefaultAsync(c => c.SiteId == siteId, cancellationToken);
        if (row is null)
        {
            row = new FileCheckRecord { SiteId = siteId, Changes = [], AlertedScripts = "[]" };
            db.FileChecks.Add(row);
        }

        row.CheckedAt = time.GetUtcNow().ToUnixTimeMilliseconds();
        row.StackId = release?.StackId;
        row.Release = release?.Number;
        row.Changes = ManifestCodec.Write(found);
        row.Problem = problem is { Length: > 1000 } ? problem[..1000] : problem;
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>One Critical alert while new scripts are there, raised again only for one it does not name yet.</summary>
    private async Task AlertAsync(string siteId, SiteRelease release, List<FoundChange> newScripts, CancellationToken cancellationToken)
    {
        var resource = AttackMonitor.ResourcePrefix + siteId;
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var row = await db.FileChecks.FirstAsync(c => c.SiteId == siteId, cancellationToken);
        var alerted = ReadKeys(row.AlertedScripts);
        var keys = newScripts.Select(change => Key(change.Source, change.Container, change.Path)).ToHashSet(StringComparer.Ordinal);
        if (keys.Count == 0)
        {
            await alerts.ResolveAsync(AlertKind.FilesChanged, resource, cancellationToken);
        }
        else if (!keys.IsSubsetOf(alerted) || (await alerts.OpenAsync(AlertKind.FilesChanged, cancellationToken)).All(alert => alert.Resource != resource))
        {
            await alerts.RaiseAsync(AlertKind.FilesChanged, resource, AlertSeverity.Critical, Message(siteId, release, newScripts), cancellationToken);
        }

        row.AlertedScripts = JsonSerializer.Serialize(keys.Order(StringComparer.Ordinal).Take(200).ToArray(), CoreJson.Options);
        await db.SaveChangesAsync(cancellationToken);
    }

    private static HashSet<string> ReadKeys(string json)
    {
        try
        {
            return new HashSet<string>(JsonSerializer.Deserialize<string[]>(json, CoreJson.Options) ?? [], StringComparer.Ordinal);
        }
        catch (JsonException)
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The file check of {SiteId} was partial: {Problem}")]
    private static partial void LogProblem(ILogger logger, string siteId, string problem);

    private static string Message(string siteId, SiteRelease release, List<FoundChange> scripts)
    {
        var named = scripts.Take(MaxNamedInAlert).Select(change => change.Source == SiteFileSource.Disk ? change.Path : $"{change.Path} in {change.Container}");
        var more = scripts.Count > MaxNamedInAlert ? $", and {scripts.Count - MaxNamedInAlert} more" : string.Empty;
        var what = scripts.Count == 1 ? "A new script appeared" : $"{scripts.Count} new scripts appeared";
        return $"{what} on {siteId} since release {release.Number} of {release.App}: {string.Join(", ", named)}{more}.";
    }
}
