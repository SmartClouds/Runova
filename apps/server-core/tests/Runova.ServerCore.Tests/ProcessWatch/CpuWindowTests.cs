using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.ProcessWatch;
using static Runova.ServerCore.Tests.ProcessWatch.ProcessFixtures;

namespace Runova.ServerCore.Tests.ProcessWatch;

/// <summary>
/// The sustained CPU rule (T038, D021): a side process at 80% of a core or more in every reading
/// for ten minutes, on a fake clock. Before the window is full nothing fires; a dip starts it again.
/// </summary>
public sealed class CpuWindowTests
{
    private const int Ticks = ProcFormats.UserHz;

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_800_000_000_000));

    private readonly CpuWindow _window;

    private readonly Dictionary<string, IReadOnlyList<string>> _noHealthchecks = [];

    public CpuWindowTests() => _window = new CpuWindow(_clock, new ProcessWatchOptions());

    /// <summary>A side process in the web container that has used this many seconds of CPU so far.</summary>
    private static ProcEntry Side(double cpuSeconds, int pid = 1100, long start = 5_000, string exe = "/app/worker") =>
        P(pid, 1001, "worker", ["worker"], exe, WebBox, start: start, cpu: (long)(cpuSeconds * Ticks));

    private IReadOnlyList<ProcessFinding> Observe(params ProcEntry[] extra)
    {
        var tree = Tree(PhpFpm(), extra);
        _window.Observe(tree);
        return [.. ProcessRules.Evaluate(tree, _noHealthchecks, _window).Where(f => f.Rule == ProcessRule.SustainedCpu)];
    }

    /// <summary>Readings once a minute at the given share of a core, starting from zero CPU used.</summary>
    private IReadOnlyList<ProcessFinding> Run(int minutes, double share, double start = 0, int pid = 1100, long startTicks = 5_000)
    {
        var used = start;
        IReadOnlyList<ProcessFinding> last = Observe(Side(used, pid, startTicks));
        for (var minute = 0; minute < minutes; minute++)
        {
            _clock.Advance(TimeSpan.FromMinutes(1));
            used += 60 * share;
            last = Observe(Side(used, pid, startTicks));
        }

        return last;
    }

    [Fact]
    public void Nine_minutes_at_full_use_is_not_enough()
    {
        Assert.Empty(Run(9, 1.0));
    }

    [Fact]
    public void Ten_minutes_at_full_use_fires_with_the_share_it_used()
    {
        var finding = Assert.Single(Run(10, 0.95));

        Assert.Equal(1100, finding.Process.Pid);
        Assert.Equal("Used 95% CPU for 10 minutes", finding.Reason);
    }

    [Fact]
    public void A_reading_under_the_threshold_starts_the_window_again()
    {
        Run(9, 1.0);
        _clock.Advance(TimeSpan.FromMinutes(1));
        Observe(Side((9 * 60) + 30)); // half a core for that minute

        var used = (9 * 60) + 30.0;
        IReadOnlyList<ProcessFinding> last = [];
        for (var minute = 0; minute < 9; minute++)
        {
            _clock.Advance(TimeSpan.FromMinutes(1));
            used += 60;
            last = Observe(Side(used));
        }

        Assert.Empty(last);
        _clock.Advance(TimeSpan.FromMinutes(1));
        Assert.Single(Observe(Side(used + 60)));
    }

    [Fact]
    public void Just_under_eighty_percent_never_fires()
    {
        Assert.Empty(Run(30, 0.79));
    }

    [Fact]
    public void A_reused_pid_is_a_new_process_with_a_new_window()
    {
        Run(9, 1.0);
        _clock.Advance(TimeSpan.FromMinutes(1));

        // The same PID, a later start: the old process is gone, this one has no history.
        Assert.Empty(Observe(Side(5, start: 90_000)));
        Assert.Null(_window.PercentOf(Side(5, start: 90_000)));
    }

    [Fact]
    public void The_containers_main_process_and_its_workers_are_left_out()
    {
        var used = 0.0;
        IReadOnlyList<ProcessFinding> last = [];
        for (var minute = 0; minute <= 15; minute++)
        {
            var main = P(1001, Shim, "php-fpm8.2", ["php-fpm: master process"], "/usr/local/sbin/php-fpm", WebBox, uid: 0, cpu: (long)(used * Ticks));
            var worker = P(1002, 1001, "php-fpm8.2", ["php-fpm: pool www"], "/usr/local/sbin/php-fpm", WebBox, cpu: (long)(used * Ticks));
            var tree = Tree([main, worker]);
            _window.Observe(tree);
            last = [.. ProcessRules.Evaluate(tree, _noHealthchecks, _window)];
            _clock.Advance(TimeSpan.FromMinutes(1));
            used += 60;
        }

        Assert.Empty(last);
    }

    [Fact]
    public void A_busy_process_on_the_host_is_left_out()
    {
        var used = 0.0;
        IReadOnlyList<ProcessFinding> last = [];
        for (var minute = 0; minute <= 15; minute++)
        {
            var tree = Tree([P(800, 1, "gcc", ["gcc", "big.c"], uid: 1000, cpu: (long)(used * Ticks))]);
            _window.Observe(tree);
            last = [.. ProcessRules.Evaluate(tree, _noHealthchecks, _window)];
            _clock.Advance(TimeSpan.FromMinutes(1));
            used += 60;
        }

        Assert.Empty(last);
    }

    [Fact]
    public void The_share_shown_is_the_last_reading()
    {
        Run(2, 0.5);

        Assert.Equal(0.5, _window.PercentOf(Side(60)) ?? 0, 3);
    }

    [Fact]
    public void A_process_that_ended_is_forgotten()
    {
        Run(5, 1.0);
        _clock.Advance(TimeSpan.FromMinutes(1));
        Observe();

        // Only the host's three and php-fpm's three are left; the worker comes back with no history.
        Assert.Equal(6, _window.Count);
        Observe(Side(400));
        Assert.Null(_window.PercentOf(Side(400)));
    }
}
