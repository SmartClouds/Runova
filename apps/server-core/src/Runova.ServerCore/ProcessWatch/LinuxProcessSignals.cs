using System.Globalization;
using System.Runtime.InteropServices;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>
/// SIGKILL to exactly one process (T038, D022). A pidfd is opened first, then the start time is
/// checked through /proc: if it still matches, the pidfd names that very process, so a PID the
/// kernel gave to someone else in between is never hit. Kernels before 5.3 have no pidfd; there the
/// check runs right before a plain kill. Only numbers cross into libc, never text.
/// </summary>
internal sealed partial class LinuxProcessSignals : IProcessSignals
{
    private const int SigKill = 9;

    // The same numbers on x86_64 and arm64 (syscalls added after 4.x share one table).
    private const long SysPidfdSendSignal = 424;
    private const long SysPidfdOpen = 434;

    private const int Esrch = 3;
    private const int Enosys = 38;

    public (KillOutcome Outcome, string? Error) Kill(int pid, long startTicks)
    {
        if (!OperatingSystem.IsLinux())
        {
            return (KillOutcome.Failed, "Killing a process needs Linux.");
        }

        if (pid <= 1)
        {
            return (KillOutcome.Failed, "PID 1 cannot be killed.");
        }

        var fd = PidfdOpen(SysPidfdOpen, pid, 0);
        if (fd < 0)
        {
            var error = Marshal.GetLastPInvokeError();
            if (error == Esrch)
            {
                return (KillOutcome.Gone, null);
            }

            if (error != Enosys)
            {
                return (KillOutcome.Failed, $"pidfd_open failed (error {error}).");
            }

            // No pidfd on this kernel: check, then kill straight away.
            if (!StillTheSame(pid, startTicks))
            {
                return (KillOutcome.Gone, null);
            }

            return SendKill(pid, SigKill) == 0
                ? (KillOutcome.Killed, null)
                : Marshal.GetLastPInvokeError() == Esrch ? (KillOutcome.Gone, null) : (KillOutcome.Failed, $"kill failed (error {Marshal.GetLastPInvokeError()}).");
        }

        try
        {
            if (!StillTheSame(pid, startTicks))
            {
                return (KillOutcome.Gone, null);
            }

            if (PidfdSendSignal(SysPidfdSendSignal, (int)fd, SigKill, IntPtr.Zero, 0) == 0)
            {
                return (KillOutcome.Killed, null);
            }

            var error = Marshal.GetLastPInvokeError();
            return error == Esrch ? (KillOutcome.Gone, null) : (KillOutcome.Failed, $"pidfd_send_signal failed (error {error}).");
        }
        finally
        {
            _ = Close((int)fd);
        }
    }

    private static bool StillTheSame(int pid, long startTicks)
    {
        try
        {
            var stat = File.ReadAllText($"/proc/{pid.ToString(CultureInfo.InvariantCulture)}/stat");
            return ProcFormats.ParseStat(stat) is { } parsed && parsed.StartTicks == startTicks;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    [LibraryImport("libc", EntryPoint = "syscall", SetLastError = true)]
    private static partial long PidfdOpen(long number, int pid, uint flags);

    [LibraryImport("libc", EntryPoint = "syscall", SetLastError = true)]
    private static partial long PidfdSendSignal(long number, int pidfd, int signal, IntPtr info, uint flags);

    [LibraryImport("libc", EntryPoint = "kill", SetLastError = true)]
    private static partial int SendKill(int pid, int signal);

    [LibraryImport("libc", EntryPoint = "close", SetLastError = true)]
    private static partial int Close(int fd);
}
