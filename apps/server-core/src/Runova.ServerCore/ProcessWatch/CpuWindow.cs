namespace Runova.ServerCore.ProcessWatch;

/// <summary>
/// When the process watch runs by itself (T038), and the edges of its CPU rule (D021). The tests
/// turn the background off and check when they want.
/// </summary>
internal sealed record ProcessWatchOptions(
    bool RunInBackground = true,
    TimeSpan? Every = null,
    TimeSpan? FirstAfter = null,
    double CpuThreshold = 0.8,
    TimeSpan? CpuFor = null,
    int MaxProcesses = 20_000,
    int? CorePid = null)
{
    /// <summary>The core's own PID, which Kill refuses with its parents.</summary>
    public int OwnPid => CorePid ?? Environment.ProcessId;

    public TimeSpan CheckEvery => Every ?? TimeSpan.FromMinutes(1);

    public TimeSpan FirstDelay => FirstAfter ?? TimeSpan.FromSeconds(20);

    public TimeSpan CpuSustained => CpuFor ?? TimeSpan.FromMinutes(10);
}

/// <summary>
/// The share of a core each process used between two readings, and since when it has stayed at or
/// over the threshold (T038, D021). A process is its PID and start time, so a reused PID starts
/// from nothing. Not thread-safe: the watch reads under its own lock.
/// </summary>
internal sealed class CpuWindow(TimeProvider time, ProcessWatchOptions options)
{
    private readonly Dictionary<(int Pid, long Start), Sample> _samples = [];

    /// <summary>How many processes it remembers.</summary>
    public int Count => _samples.Count;

    /// <summary>Takes a reading of every process in the table and forgets the ones that ended.</summary>
    public void Observe(ProcessTree tree)
    {
        ArgumentNullException.ThrowIfNull(tree);
        var now = time.GetUtcNow();
        var seen = new HashSet<(int, long)>();
        foreach (var process in tree.Processes)
        {
            var key = (process.Pid, process.StartTicks);
            seen.Add(key);
            if (!_samples.TryGetValue(key, out var last))
            {
                _samples[key] = new Sample(process.CpuTicks, now, null, null);
                continue;
            }

            var seconds = (now - last.At).TotalSeconds;
            if (seconds <= 0)
            {
                continue;
            }

            var share = Math.Max(0, process.CpuTicks - last.Ticks) / (double)ProcFormats.UserHz / seconds;
            var above = share >= options.CpuThreshold;
            _samples[key] = new Sample(process.CpuTicks, now, share, above ? last.AboveSince ?? last.At : null);
        }

        foreach (var gone in _samples.Keys.Where(key => !seen.Contains(key)).ToList())
        {
            _samples.Remove(gone);
        }
    }

    /// <summary>The share of one core in the last reading (1.0 is a whole core), null before the second.</summary>
    public double? PercentOf(ProcEntry process) =>
        _samples.TryGetValue((process.Pid, process.StartTicks), out var sample) ? sample.Share : null;

    /// <summary>How long it has stayed at or over the threshold, when that is the whole window or more.</summary>
    public TimeSpan? Sustained(ProcEntry process)
    {
        if (!_samples.TryGetValue((process.Pid, process.StartTicks), out var sample) || sample.AboveSince is not { } since)
        {
            return null;
        }

        var lasted = sample.At - since;
        return lasted >= options.CpuSustained ? lasted : null;
    }

    private sealed record Sample(long Ticks, DateTimeOffset At, double? Share, DateTimeOffset? AboveSince);
}
