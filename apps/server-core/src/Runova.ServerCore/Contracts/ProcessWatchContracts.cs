using Tapper;

namespace Runova.ServerCore.Contracts;

// Suspicious processes (T038). Every minute the core reads every process on the server, flags the
// ones that look like a web shell in use or a crypto miner, and keeps what it saw as evidence. A
// command line is a list of arguments here, exactly as the kernel keeps it: data to show, never
// text anything runs.

/// <summary>Why a process was flagged (D021).</summary>
[TranspilationSource]
public enum ProcessRule
{
    /// <summary>A web runtime (php-fpm, node, python...) started a shell or a network tool.</summary>
    WebRuntimeShell,

    /// <summary>A web runtime ran python -c, perl -e or php -r.</summary>
    InlineCode,

    /// <summary>curl or wget piped into a shell.</summary>
    DownloadToShell,

    /// <summary>The program file is in /tmp, /dev/shm or /var/tmp.</summary>
    TempExecutable,

    /// <summary>The program file was deleted after it started, or never existed on disk (memfd).</summary>
    DeletedExecutable,

    /// <summary>A miner's name (xmrig, kinsing, kdevtmpfsi) or pool arguments (stratum+tcp).</summary>
    MinerName,

    /// <summary>A side process used most of a core for the whole window.</summary>
    SustainedCpu,

    /// <summary>A connection to a common mining pool port.</summary>
    PoolConnection,
}

/// <summary>One reason chip: the rule and its sentence, such as "php-fpm started a shell".</summary>
[TranspilationSource]
public sealed record ProcessReasonInfo(ProcessRule Rule, string Text);

/// <summary>A TCP connection, "address:port" on both ends.</summary>
[TranspilationSource]
public sealed record ProcessConnectionInfo(string Local, string Remote, bool Established);

/// <summary>
/// One process. Argv is the arguments as the kernel keeps them (cut at 4 KB each and 16 KB in all,
/// ArgvTruncated then). CpuPercent is the share of one core in the last minute, null before the
/// second reading. Main is the container's main process, which Kill refuses (stop the container).
/// </summary>
[TranspilationSource]
public sealed record ProcessNodeInfo(
    int Pid,
    int ParentPid,
    long StartTicks,
    string Name,
    string[] Argv,
    bool ArgvTruncated,
    string? Exe,
    bool ExeDeleted,
    int? Uid,
    string? User,
    double? CpuPercent,
    long StartedAtUnixMs,
    bool Main,
    ProcessReasonInfo[] Reasons,
    ProcessConnectionInfo[] Connections);

/// <summary>
/// The processes of one container (or the host when ContainerId is null), parents before children.
/// Problem says why there are none to show. Truncated when the tree was cut to its flagged parts.
/// </summary>
[TranspilationSource]
public sealed record ProcessTreeInfo(
    string? ContainerId,
    string? ContainerName,
    ProcessNodeInfo[] Nodes,
    long ReadAtUnixMs,
    string? Problem,
    bool Truncated);

/// <summary>A container's id or name; null for the host's own processes.</summary>
[TranspilationSource]
public sealed record ContainerProcessesQuery(string? Container = null);

[TranspilationSource]
public enum ProcessEvidenceStatus
{
    /// <summary>Nobody has looked at it yet; it keeps the alert open.</summary>
    Open,

    /// <summary>An Admin marked it reviewed.</summary>
    Reviewed,
}

/// <summary>
/// What the watch saw when it flagged a process, kept after the process is gone. Resource is the
/// alert's (process:&lt;container&gt; or process:host). Occurrences counts the times the same line
/// came back. StillRunning says whether that very process (pid and start time) runs now. Snapshot is
/// the container's tree at that moment; a list leaves it out, asking for one Id gives it.
/// </summary>
[TranspilationSource]
public sealed record ProcessEvidenceInfo(
    long Id,
    string Resource,
    string? ContainerId,
    string? ContainerName,
    string? Stack,
    int Pid,
    long StartTicks,
    string ProcessName,
    ProcessReasonInfo[] Reasons,
    long FirstSeenAtUnixMs,
    long LastSeenAtUnixMs,
    int Occurrences,
    ProcessEvidenceStatus Status,
    string? ReviewedBy,
    long? ReviewedAtUnixMs,
    string? Note,
    bool StillRunning,
    ProcessTreeInfo? Snapshot);

/// <summary>The evidence, newest first. Open ones only unless IncludeReviewed; one with its snapshot when Id is set.</summary>
[TranspilationSource]
public sealed record ProcessEvidenceQuery(long? Id = null, bool IncludeReviewed = false, int? Limit = null);

/// <summary>Problem says why the watch cannot see processes (no /proc, or the core in a container).</summary>
[TranspilationSource]
public sealed record ProcessEvidenceReport(
    ProcessEvidenceInfo[] Items,
    int OpenCount,
    string? Problem,
    long? LastCheckAtUnixMs);

/// <summary>Kill one process: its container's full id (null on the host), its pid and the start ticks the app saw.</summary>
[TranspilationSource]
public sealed record KillProcessRequest(string? Container, int Pid, long StartTicks, long? EvidenceId = null);

/// <summary>Stop the container a flagged process runs in.</summary>
[TranspilationSource]
public sealed record StopProcessContainerRequest(string Container, long? EvidenceId = null);

[TranspilationSource]
public sealed record ReviewProcessEvidenceRequest(long[] Ids, string? Note = null);

/// <summary>Problems is empty when it worked; Done says what happened, in words for the person.</summary>
[TranspilationSource]
public sealed record ProcessActionResult(string[] Problems, string? Done);
