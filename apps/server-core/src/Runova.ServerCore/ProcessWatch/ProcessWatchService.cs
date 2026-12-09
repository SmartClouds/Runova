using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Docker;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>An action the watch would not take, in words for the person.</summary>
internal sealed class ProcessActionRefusedException(string message) : Exception(message);

/// <summary>
/// The process watch (T038, D020 to D022). Each check reads every process on the server, runs the
/// rules over each container's tree and the host's, keeps evidence of what it flagged, and keeps
/// one Critical alert per container (or the host) open until an Admin has reviewed all of it.
/// It also serves the live tree of a container, and kills a process or stops its container. It has
/// no way to run a program: a command line is only ever data here.
/// </summary>
internal sealed partial class ProcessWatchService(
    IDbContextFactory<CoreDbContext> contexts,
    IProcReader reader,
    IProcessSignals signals,
    IDockerEngine docker,
    AlertCenter alerts,
    TimeProvider time,
    ProcessWatchOptions options,
    ILogger<ProcessWatchService> logger) : IDisposable
{
    public const string ResourcePrefix = "process:";
    public const string HostResource = ResourcePrefix + "host";
    public const int DefaultPage = 50;
    public const int MaxPage = 200;
    public const int MaxReview = 500;

    /// <summary>A stored snapshot keeps this many processes, the flagged ones and their parents first.</summary>
    public const int MaxSnapshotNodes = 300;

    /// <summary>The live tree shows this many.</summary>
    public const int MaxLiveNodes = 2_000;

    public const int MaxKept = 1_000;

    public const string NamespaceProblem =
        "The core cannot see the containers' processes: it runs in its own PID namespace. Process watch needs the core on the host.";

    public static readonly TimeSpan KeepReviewed = TimeSpan.FromDays(90);

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly CpuWindow _cpu = new(time, options);
    private readonly Dictionary<string, IReadOnlyList<string>?> _healthchecks = new(StringComparer.Ordinal);
    private HashSet<(int Pid, long Start)> _running = [];
    private string? _problem;
    private long? _lastCheckAt;

    public int CorePid => options.OwnPid;

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    public void Dispose() => _gate.Dispose();

    /// <summary>Reads every process, records what the rules flag and brings the alerts up to date. Returns how many new rows it made.</summary>
    public async Task<int> CheckAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var containers = await ContainersAsync(cancellationToken);
            var table = await reader.ReadAsync(cancellationToken);
            _lastCheckAt = Now;
            _problem = table.Problem
                ?? (containers.Count > 0 && table.Processes.All(p => p.ContainerId is null) ? NamespaceProblem : null);
            if (_problem is not null)
            {
                _running = [];
                return 0;
            }

            var tree = ProcessTree.Build([.. table.Processes.Take(options.MaxProcesses)]);
            _running = [.. tree.Processes.Select(p => (p.Pid, p.StartTicks))];
            _cpu.Observe(tree);
            var findings = ProcessRules.Evaluate(tree, Healthchecks(containers), _cpu);
            var created = await SaveAsync(tree, table.BootTimeUnixMs, containers, findings, cancellationToken);
            await UpdateAlertsAsync(cancellationToken);
            await PruneAsync(cancellationToken);
            if (findings.Count > 0)
            {
                LogFlagged(logger, findings.Count, created);
            }

            return created;
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>The evidence, newest first; one row with its snapshot when the query names it.</summary>
    public async Task<ProcessEvidenceReport> EvidenceAsync(ProcessEvidenceQuery? query, CancellationToken cancellationToken)
    {
        query ??= new ProcessEvidenceQuery();
        var limit = Math.Clamp(query.Limit ?? DefaultPage, 1, MaxPage);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = db.ProcessEvidence.AsNoTracking();
        if (query.Id is { } id)
        {
            rows = rows.Where(row => row.Id == id);
        }
        else if (!query.IncludeReviewed)
        {
            rows = rows.Where(row => row.Status == ProcessEvidenceStatus.Open);
        }

        var found = await rows.OrderByDescending(row => row.LastSeenAt).ThenByDescending(row => row.Id).Take(limit).ToListAsync(cancellationToken);
        var openCount = await db.ProcessEvidence.CountAsync(row => row.Status == ProcessEvidenceStatus.Open, cancellationToken);

        // One row is asked for when someone opens it: look at the processes now, not a minute ago.
        var running = _running;
        if (query.Id is not null && found.Count > 0)
        {
            var table = await reader.ReadAsync(cancellationToken);
            running = [.. table.Processes.Select(p => (p.Pid, p.StartTicks))];
        }

        var items = found
            .Select(row => ProcessWatchMapper.ToInfo(
                row,
                ReadReasons(row.ReasonsJson),
                running.Contains((row.Pid, row.StartTicks)),
                query.Id is null ? null : Unpack<ProcessTreeInfo>(row.SnapshotJson)))
            .ToArray();
        return new ProcessEvidenceReport(items, openCount, _problem, _lastCheckAt);
    }

    /// <summary>The processes of a container (by id or name) or of the host (null) right now, with the rules' chips.</summary>
    public async Task<ProcessTreeInfo> TreeAsync(string? container, CancellationToken cancellationToken)
    {
        var containers = await ContainersAsync(cancellationToken);
        ContainerFacts? facts = null;
        if (container is not null)
        {
            facts = containers.Values.FirstOrDefault(c => c.Id == container) ?? containers.Values.FirstOrDefault(c => c.Name == container);
            if (facts is null)
            {
                return new ProcessTreeInfo(null, container, [], Now, "That container is not running.", false);
            }
        }

        var table = await reader.ReadAsync(cancellationToken);
        if (table.Problem is { } problem)
        {
            return new ProcessTreeInfo(facts?.Id, facts?.Name, [], Now, problem, false);
        }

        await _gate.WaitAsync(cancellationToken);
        try
        {
            var tree = ProcessTree.Build([.. table.Processes.Take(options.MaxProcesses)]);
            var findings = ProcessRules.Evaluate(tree, Healthchecks(containers), _cpu);
            return Snapshot(tree, facts?.Id, facts?.Name, table.BootTimeUnixMs, findings, MaxLiveNodes);
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>The alert resource of a container (by full id) or of the host.</summary>
    public async Task<string> ResourceOfAsync(string? containerId, CancellationToken cancellationToken) =>
        ResourceOf(containerId, await ContainersAsync(cancellationToken));

    /// <summary>
    /// SIGKILL to the process with this pid and start time, in this container (null: the host).
    /// Refuses PID 1, the core and its parents, kernel threads and a container's main process.
    /// </summary>
    public async Task<ProcessActionResult> KillAsync(string? container, int pid, long startTicks, CancellationToken cancellationToken)
    {
        if (pid <= 1)
        {
            throw new ProcessActionRefusedException("PID 1 is the system itself. It cannot be killed from here.");
        }

        var table = await reader.ReadAsync(cancellationToken);
        if (table.Problem is { } problem)
        {
            throw new ProcessActionRefusedException(problem);
        }

        var tree = ProcessTree.Build(table.Processes);
        if (tree.Get(pid) is not { } process || process.StartTicks != startTicks)
        {
            throw new ProcessActionRefusedException("The process has already ended.");
        }

        if (!string.Equals(process.ContainerId, container, StringComparison.Ordinal))
        {
            throw new ProcessActionRefusedException("The process is not in that container any more.");
        }

        if (tree.Get(CorePid) is { } core && (core.Pid == pid || tree.AncestorsInScope(core).Any(parent => parent.Pid == pid)))
        {
            throw new ProcessActionRefusedException("That is the Runova core itself.");
        }

        if (process.KernelThread)
        {
            throw new ProcessActionRefusedException("That is a kernel thread.");
        }

        if (tree.IsMain(process))
        {
            throw new ProcessActionRefusedException("That is the container's main process. Stop the container instead.");
        }

        var (outcome, error) = signals.Kill(pid, startTicks);
        switch (outcome)
        {
            case KillOutcome.Gone:
                throw new ProcessActionRefusedException("The process has already ended.");
            case KillOutcome.Failed:
                throw new ProcessActionRefusedException($"The process could not be killed: {error}");
        }

        _running = [.. _running.Where(key => key != (pid, startTicks))];
        var containers = await ContainersAsync(cancellationToken);
        var where = container is null ? "on the host" : "in " + (containers.GetValueOrDefault(container)?.Name ?? container[..12]);
        return new ProcessActionResult([], string.Create(CultureInfo.InvariantCulture, $"Killed {NameOf(process)} (PID {pid}) {where}."));
    }

    /// <summary>Docker's stop for a running container, by its full id.</summary>
    public async Task<ProcessActionResult> StopAsync(string containerId, CancellationToken cancellationToken)
    {
        var containers = await ContainersAsync(cancellationToken);
        if (!containers.TryGetValue(containerId, out var facts))
        {
            throw new ProcessActionRefusedException("That container is not running.");
        }

        await docker.StopContainerAsync(facts.Id, null, cancellationToken);
        return new ProcessActionResult([], $"Stopped {facts.Name}. The site it serves is down until you start it again.");
    }

    /// <summary>Marks open rows reviewed; an alert whose rows are all reviewed resolves.</summary>
    public async Task<ProcessEvidenceReport> ReviewAsync(IReadOnlyCollection<long> ids, string? note, string by, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var rows = await db.ProcessEvidence.Where(row => ids.Contains(row.Id) && row.Status == ProcessEvidenceStatus.Open).ToListAsync(cancellationToken);
            foreach (var row in rows)
            {
                row.Status = ProcessEvidenceStatus.Reviewed;
                row.ReviewedBy = by;
                row.ReviewedAt = Now;
                row.Note = note;
            }

            await db.SaveChangesAsync(cancellationToken);
            await UpdateAlertsAsync(cancellationToken);
        }
        finally
        {
            _gate.Release();
        }

        return await EvidenceAsync(null, cancellationToken);
    }

    private async Task<int> SaveAsync(
        ProcessTree tree,
        long bootMs,
        IReadOnlyDictionary<string, ContainerFacts> containers,
        IReadOnlyList<ProcessFinding> findings,
        CancellationToken cancellationToken)
    {
        if (findings.Count == 0)
        {
            return 0;
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var now = Now;
        var created = 0;
        var snapshots = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        byte[] SnapshotOf(string? scope)
        {
            var key = scope ?? string.Empty;
            if (!snapshots.TryGetValue(key, out var packed))
            {
                var facts = scope is null ? null : containers.GetValueOrDefault(scope);
                snapshots[key] = packed = Pack(Snapshot(tree, scope, facts?.Name ?? scope?[..12], bootMs, findings, MaxSnapshotNodes));
            }

            return packed;
        }

        foreach (var group in findings.GroupBy(f => f.Process.Pid))
        {
            var process = group.First().Process;
            var reasons = group.Select(f => new ProcessReasonInfo(f.Rule, f.Reason)).ToArray();
            var resource = ResourceOf(process.ContainerId, containers);
            var signature = Signature(resource, process, reasons);

            // The same process seen again: its reasons stay current, and a new one opens it again.
            var same = await db.ProcessEvidence
                .Where(row => row.Resource == resource && row.Pid == process.Pid && row.StartTicks == process.StartTicks)
                .OrderByDescending(row => row.Id)
                .FirstOrDefaultAsync(cancellationToken);
            if (same is not null)
            {
                var known = ReadReasons(same.ReasonsJson);
                var added = reasons.Where(r => known.All(k => k.Rule != r.Rule)).ToArray();
                same.ReasonsJson = WriteReasons([.. known.Select(k => reasons.FirstOrDefault(r => r.Rule == k.Rule) ?? k), .. added]);
                same.LastSeenAt = now;
                if (added.Length > 0)
                {
                    same.Status = ProcessEvidenceStatus.Open;
                    same.Alerted = false;
                    same.SnapshotJson = SnapshotOf(process.ContainerId);
                }

                continue;
            }

            // The same line from a new process: counted on its row, which opens again (D022).
            var again = await db.ProcessEvidence
                .Where(row => row.Resource == resource && row.Signature == signature)
                .OrderByDescending(row => row.Id)
                .FirstOrDefaultAsync(cancellationToken);
            if (again is not null)
            {
                again.Occurrences++;
                again.LastSeenAt = now;
                again.Pid = process.Pid;
                again.StartTicks = process.StartTicks;
                again.ReasonsJson = WriteReasons(reasons);
                again.SnapshotJson = SnapshotOf(process.ContainerId);
                again.Status = ProcessEvidenceStatus.Open;
                again.Alerted = false;
                continue;
            }

            var facts = process.ContainerId is null ? null : containers.GetValueOrDefault(process.ContainerId);
            db.ProcessEvidence.Add(ProcessWatchMapper.ToRecord(
                process,
                resource,
                facts?.Name,
                facts?.Stack,
                NameOf(process),
                signature,
                WriteReasons(reasons),
                SnapshotOf(process.ContainerId),
                now,
                now,
                1,
                ProcessEvidenceStatus.Open));
            created++;
        }

        await db.SaveChangesAsync(cancellationToken);
        return created;
    }

    /// <summary>One alert per resource with open rows, raised again when one is new to it; resolved when none is open.</summary>
    private async Task UpdateAlertsAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var open = await db.ProcessEvidence
            .Where(row => row.Status == ProcessEvidenceStatus.Open)
            .OrderByDescending(row => row.LastSeenAt)
            .ThenByDescending(row => row.Id)
            .ToListAsync(cancellationToken);
        var raised = (await alerts.OpenAsync(AlertKind.SuspiciousProcess, cancellationToken)).Select(a => a.Resource).ToHashSet(StringComparer.Ordinal);
        var byResource = open.GroupBy(row => row.Resource).ToDictionary(g => g.Key, g => g.ToList(), StringComparer.Ordinal);
        foreach (var resource in raised.Where(r => !byResource.ContainsKey(r)))
        {
            await alerts.ResolveAsync(AlertKind.SuspiciousProcess, resource, cancellationToken);
        }

        foreach (var (resource, rows) in byResource)
        {
            if (rows.TrueForAll(row => row.Alerted) && raised.Contains(resource))
            {
                continue;
            }

            // Reasons and program names only: the message goes to Telegram, a command line never does.
            var lines = string.Join('\n', rows.Take(3).Select(row => $"{string.Join("; ", ReadReasons(row.ReasonsJson).Select(r => r.Text))} ({row.ProcessName})"));
            var where = rows[0].ContainerName is { } name ? $"In {name}" : rows[0].ContainerId is null ? "On the host" : "In a container";
            var message = $"{where}:\n{lines}" + (rows.Count > 3 ? $"\nand {rows.Count - 3} more." : string.Empty);
            await alerts.RaiseAsync(AlertKind.SuspiciousProcess, resource, AlertSeverity.Critical, message, cancellationToken);
            foreach (var row in rows)
            {
                row.Alerted = true;
            }
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>Reviewed rows go after 90 days, and no more than MaxKept rows stay (oldest reviewed first).</summary>
    private async Task PruneAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var before = Now - (long)KeepReviewed.TotalMilliseconds;
        await db.ProcessEvidence.Where(row => row.Status == ProcessEvidenceStatus.Reviewed && row.ReviewedAt < before).ExecuteDeleteAsync(cancellationToken);
        var over = await db.ProcessEvidence.CountAsync(cancellationToken) - MaxKept;
        if (over > 0)
        {
            var oldest = await db.ProcessEvidence
                .Where(row => row.Status == ProcessEvidenceStatus.Reviewed)
                .OrderBy(row => row.LastSeenAt)
                .Select(row => row.Id)
                .Take(over)
                .ToListAsync(cancellationToken);
            await db.ProcessEvidence.Where(row => oldest.Contains(row.Id)).ExecuteDeleteAsync(cancellationToken);
        }
    }

    /// <summary>
    /// A scope's processes for the app, parents before children. Over the limit, the flagged ones,
    /// their parents and everything under them come first, then the rest in PID order.
    /// </summary>
    private ProcessTreeInfo Snapshot(ProcessTree tree, string? scope, string? name, long bootMs, IReadOnlyList<ProcessFinding> findings, int limit)
    {
        var inScope = tree.InScope(scope);
        var reasons = findings
            .Where(f => string.Equals(f.Process.ContainerId, scope, StringComparison.Ordinal))
            .GroupBy(f => f.Process.Pid)
            .ToDictionary(g => g.Key, g => g.Select(f => new ProcessReasonInfo(f.Rule, f.Reason)).ToArray());
        var kept = new HashSet<int>();
        var truncated = inScope.Count > limit;
        if (truncated)
        {
            foreach (var flagged in inScope.Where(p => reasons.ContainsKey(p.Pid)))
            {
                kept.UnionWith(tree.AncestorsInScope(flagged).Select(p => p.Pid));
                kept.UnionWith(tree.Subtree(flagged).Where(p => string.Equals(p.ContainerId, scope, StringComparison.Ordinal)).Select(p => p.Pid));
            }

            foreach (var process in inScope)
            {
                if (kept.Count >= limit)
                {
                    break;
                }

                kept.Add(process.Pid);
            }
        }
        else
        {
            kept.UnionWith(inScope.Select(p => p.Pid));
        }

        var ordered = new List<ProcEntry>();
        var placed = new HashSet<int>();
        void Place(ProcEntry process)
        {
            if (!placed.Add(process.Pid))
            {
                return;
            }

            ordered.Add(process);
            foreach (var child in tree.ChildrenOf(process).Where(c => kept.Contains(c.Pid)))
            {
                Place(child);
            }
        }

        foreach (var root in inScope.Where(p => kept.Contains(p.Pid) && !(tree.ParentInScope(p) && kept.Contains(p.ParentPid))))
        {
            Place(root);
        }

        var nodes = ordered
            .Select(p => ProcessWatchMapper.ToNode(
                p,
                _cpu.PercentOf(p) is { } share ? Math.Round(share * 100, 1) : null,
                ProcFormats.StartedAtUnixMs(bootMs, p.StartTicks),
                tree.IsMain(p),
                reasons.GetValueOrDefault(p.Pid) ?? []))
            .ToArray();
        return new ProcessTreeInfo(scope, name, nodes, Now, null, truncated);
    }

    private async Task<Dictionary<string, ContainerFacts>> ContainersAsync(CancellationToken cancellationToken)
    {
        var facts = new Dictionary<string, ContainerFacts>(StringComparer.Ordinal);
        try
        {
            foreach (var container in (await docker.ListContainersAsync(cancellationToken)).Where(c => c.Summary.State == ContainerState.Running))
            {
                var id = container.Summary.Id;
                IReadOnlyList<string>? healthcheck;
                lock (_healthchecks)
                {
                    _healthchecks.TryGetValue(id, out healthcheck);
                }

                if (healthcheck is null && !HealthcheckKnown(id))
                {
                    try
                    {
                        healthcheck = (await docker.InspectContainerAsync(id, cancellationToken)).Healthcheck;
                        lock (_healthchecks)
                        {
                            // A container's configuration never changes, so one inspect is enough for its life.
                            _healthchecks[id] = healthcheck;
                        }
                    }
                    catch (DockerNotFoundException)
                    {
                        continue;
                    }
                }

                facts[id] = new ContainerFacts(id, container.Summary.Name, container.Summary.ComposeProject, healthcheck);
            }
        }
        catch (Exception error) when (error is DockerUnavailableException or DockerRequestException or HttpRequestException)
        {
            LogDockerUnavailable(logger, error);
        }

        lock (_healthchecks)
        {
            foreach (var gone in _healthchecks.Keys.Where(id => !facts.ContainsKey(id)).ToList())
            {
                _healthchecks.Remove(gone);
            }
        }

        return facts;
    }

    private bool HealthcheckKnown(string id)
    {
        lock (_healthchecks)
        {
            return _healthchecks.ContainsKey(id);
        }
    }

    private static Dictionary<string, IReadOnlyList<string>> Healthchecks(IReadOnlyDictionary<string, ContainerFacts> containers) =>
        containers.Values.Where(c => c.Healthcheck is not null).ToDictionary(c => c.Id, c => c.Healthcheck!, StringComparer.Ordinal);

    private static string ResourceOf(string? containerId, IReadOnlyDictionary<string, ContainerFacts> containers) =>
        containerId is null
            ? HostResource
            : ResourcePrefix + (containers.GetValueOrDefault(containerId)?.Name ?? containerId[..Math.Min(12, containerId.Length)]);

    /// <summary>The scope, the rules, the program file and the arguments, hashed: the same line from another process.</summary>
    private static string Signature(string resource, ProcEntry process, IEnumerable<ProcessReasonInfo> reasons)
    {
        var text = new StringBuilder()
            .Append(resource).Append('\0')
            .AppendJoin(',', reasons.Select(r => r.Rule.ToString()).Order(StringComparer.Ordinal)).Append('\0')
            .Append(process.Exe).Append('\0')
            .AppendJoin('\0', process.Argv);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text.ToString())));
    }

    /// <summary>The comm, without control characters, for messages and rows.</summary>
    private static string NameOf(ProcEntry process)
    {
        var clean = new string([.. process.Comm.Where(c => !char.IsControl(c))]).Trim();
        clean = clean.Length > 32 ? clean[..32] : clean;
        return clean.Length > 0 ? clean : "?";
    }

    private static string WriteReasons(IReadOnlyList<ProcessReasonInfo> reasons) => JsonSerializer.Serialize(reasons, CoreJson.Options);

    private static ProcessReasonInfo[] ReadReasons(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<ProcessReasonInfo[]>(json, CoreJson.Options) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }

    private static byte[] Pack<T>(T value)
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Optimal, leaveOpen: true))
        {
            JsonSerializer.Serialize(gzip, value, CoreJson.Options);
        }

        return buffer.ToArray();
    }

    private static T? Unpack<T>(byte[] data)
        where T : class
    {
        if (data.Length == 0)
        {
            return null;
        }

        try
        {
            using var gzip = new GZipStream(new MemoryStream(data), CompressionMode.Decompress);
            return JsonSerializer.Deserialize<T>(gzip, CoreJson.Options);
        }
        catch (Exception error) when (error is JsonException or InvalidDataException)
        {
            return null;
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Process watch: {Findings} finding(s), {Created} new piece(s) of evidence.")]
    private static partial void LogFlagged(ILogger logger, int findings, int created);

    [LoggerMessage(Level = LogLevel.Information, Message = "Process watch: Docker did not answer; only the host's processes are named.")]
    private static partial void LogDockerUnavailable(ILogger logger, Exception error);

    private sealed record ContainerFacts(string Id, string Name, string? Stack, IReadOnlyList<string>? Healthcheck);
}
