namespace Runova.ServerCore.Traffic;

/// <summary>
/// What one flush adds for one path of one site on one UTC day: requests since the last flush, and
/// the distinct visitors so far that day (the row keeps the larger).
/// </summary>
internal readonly record struct RealPathCount(string Site, int Day, string Path, long Requests, int Visitors);

/// <summary>A path's real visitors over the last 7 days. Visitors adds up each day's, so one who came back on two days counts twice.</summary>
internal readonly record struct RealVisits(long Requests, int Visitors);

/// <summary>
/// Real visitors per path (T035), so a trap is never put where they go. Statistics only keep the top
/// page views of a day, so this counts on its own: every request the tailer reads that was answered
/// in 2xx and does not come from a bot, under the path as a trap matches it
/// (<see cref="TrapPaths.Normalise"/>), per site and UTC day. A day follows at most
/// <c>maxPaths</c> paths (later new ones are not counted) and a path at most <c>maxVisitors</c>
/// visitors. Days before yesterday are forgotten once taken. Pure, fed from the tailer's one loop.
/// </summary>
internal sealed class RealPathCounter(int maxPaths = RealPathCounter.DefaultMaxPaths, int maxVisitors = RealPathCounter.DefaultMaxVisitors)
{
    public const int DefaultMaxPaths = 5000;

    public const int DefaultMaxVisitors = 100;

    public const long DayMs = 86_400_000;

    private readonly Dictionary<(string Site, int Day), Dictionary<string, Entry>> _days = [];

    /// <summary>The site days held in memory.</summary>
    public int Days => _days.Count;

    public void Add(in TrafficRequest request)
    {
        if (request.Status is < 200 or >= 300 || request.Agent.IsBot)
        {
            return;
        }

        var day = (int)(request.AtUnixMs / DayMs);
        if (!_days.TryGetValue((request.Site, day), out var paths))
        {
            paths = new Dictionary<string, Entry>(StringComparer.Ordinal);
            _days[(request.Site, day)] = paths;
        }

        var path = TrafficSites.Clip(TrapPaths.Normalise(request.Path));
        if (!paths.TryGetValue(path, out var entry))
        {
            if (paths.Count >= maxPaths)
            {
                return;
            }

            entry = new Entry();
            paths[path] = entry;
        }

        entry.Requests++;
        if (entry.Visitors.Count < maxVisitors && entry.Visitors.Add(request.Visitor))
        {
            entry.VisitorsChanged = true;
        }
    }

    /// <summary>What changed since the last take; then forgets days before the newest day's yesterday.</summary>
    public List<RealPathCount> Take()
    {
        var counts = new List<RealPathCount>();
        foreach (var ((site, day), paths) in _days)
        {
            foreach (var (path, entry) in paths)
            {
                if (entry.Requests == 0 && !entry.VisitorsChanged)
                {
                    continue;
                }

                counts.Add(new RealPathCount(site, day, path, entry.Requests, entry.Visitors.Count));
                entry.Requests = 0;
                entry.VisitorsChanged = false;
            }
        }

        if (_days.Count > 0)
        {
            var keep = _days.Keys.Max(key => key.Day) - 1;
            foreach (var key in _days.Keys.Where(key => key.Day < keep).ToList())
            {
                _days.Remove(key);
            }
        }

        return counts;
    }

    private sealed class Entry
    {
        public long Requests { get; set; }

        public HashSet<ulong> Visitors { get; } = [];

        public bool VisitorsChanged { get; set; }
    }
}
