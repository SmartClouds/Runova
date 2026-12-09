using System.Net;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>One of a process's TCP connections, as its network namespace's net/tcp shows it.</summary>
internal sealed record ProcConnection(IPEndPoint Local, IPEndPoint Remote, bool Established);

/// <summary>
/// One process as /proc shows it (T038). Argv is the exact arguments, never joined into one string,
/// already cut to <see cref="ProcFormats.MaxArgv"/>. Exe is the program file's path without the
/// kernel's " (deleted)" mark, null for a kernel thread or a process the core cannot look into.
/// ContainerId is the full id of the Docker container it runs in, null on the host.
/// </summary>
internal sealed record ProcEntry(
    int Pid,
    int ParentPid,
    string Comm,
    IReadOnlyList<string> Argv,
    string? Exe,
    bool ExeDeleted,
    int? Uid,
    string? User,
    long StartTicks,
    long CpuTicks,
    string? ContainerId,
    IReadOnlyList<ProcConnection> Connections,
    bool ArgvTruncated)
{
    /// <summary>A kernel thread has no program file and no arguments.</summary>
    public bool KernelThread => Exe is null && Argv.Count == 0;
}

/// <summary>
/// Every process on the server at one moment. Problem says why the table is empty or cannot be
/// trusted (no /proc, or the core in its own PID namespace).
/// </summary>
internal sealed record ProcTable(IReadOnlyList<ProcEntry> Processes, long BootTimeUnixMs, string? Problem = null)
{
    public static ProcTable Unavailable(string problem) => new([], 0, problem);
}

/// <summary>What the process watch needs of /proc, so the rules and the service run on fixture tables.</summary>
internal interface IProcReader
{
    Task<ProcTable> ReadAsync(CancellationToken cancellationToken);
}

/// <summary>How a kill went.</summary>
internal enum KillOutcome
{
    Killed,

    /// <summary>The process ended, or the PID now belongs to another process.</summary>
    Gone,

    Failed,
}

/// <summary>Sends SIGKILL to one process, only while it is still the one with that start time (T038, D022).</summary>
internal interface IProcessSignals
{
    (KillOutcome Outcome, string? Error) Kill(int pid, long startTicks);
}
