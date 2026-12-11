using System.Diagnostics;
using Runova.ServerCore.ProcessWatch;

namespace Runova.ServerCore.Tests.ProcessWatch;

/// <summary>
/// The real /proc reader and the pidfd kill (T038, D020, D022), on Linux only (CI): a child
/// started with hostile arguments is read back exactly, and killed only with its own start time.
/// </summary>
public sealed class LinuxProcReaderTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Off_linux_the_reader_says_it_needs_linux()
    {
        Assert.SkipWhen(OperatingSystem.IsLinux(), "This machine has /proc.");

        var table = await new LinuxProcReader(new ProcessWatchOptions()).ReadAsync(Cancel);

        Assert.Empty(table.Processes);
        Assert.Equal("Process watch needs Linux: this system has no /proc.", table.Problem);
    }

    [Fact]
    public async Task A_child_is_read_with_its_exact_arguments_parent_and_user_and_killed_only_by_its_start_time()
    {
        Assert.SkipUnless(OperatingSystem.IsLinux(), "Needs /proc.");
        string[] hostile = ["$(touch /tmp/pwned)", "`id`", "a'b\"c", "line\nbreak"];

        // A shell waiting on its stdin takes any argument and stays until it is killed. sleep will
        // not do: it refuses arguments that are not times and exits before /proc is read.
        string[] arguments = ["-c", "read line", .. hostile];
        var start = new ProcessStartInfo("sh") { UseShellExecute = false, RedirectStandardInput = true };
        foreach (var arg in arguments)
        {
            start.ArgumentList.Add(arg);
        }

        using var child = Process.Start(start)!;
        try
        {
            var table = await new LinuxProcReader(new ProcessWatchOptions()).ReadAsync(Cancel);

            Assert.Null(table.Problem);
            var entry = Assert.Single(table.Processes, p => p.Pid == child.Id);
            Assert.Equal(["sh", .. arguments], entry.Argv);
            Assert.Equal(Environment.ProcessId, entry.ParentPid);
            Assert.EndsWith("sh", entry.Exe, StringComparison.Ordinal);
            Assert.NotNull(entry.User);
            Assert.False(File.Exists("/tmp/pwned"));

            var signals = new LinuxProcessSignals();
            Assert.Equal(KillOutcome.Gone, signals.Kill(child.Id, entry.StartTicks + 1).Outcome);
            Assert.False(child.HasExited);
            Assert.Equal(KillOutcome.Killed, signals.Kill(child.Id, entry.StartTicks).Outcome);
            await child.WaitForExitAsync(Cancel);
            Assert.True(child.HasExited);
        }
        finally
        {
            if (!child.HasExited)
            {
                child.Kill();
            }
        }
    }
}
