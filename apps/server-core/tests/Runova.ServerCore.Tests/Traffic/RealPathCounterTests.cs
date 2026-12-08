using System.Net;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T035: real visitors per path, so a trap is never put where they go. Only answers in 2xx to
/// requests that are not bots count, under the path as a trap matches it, per site and UTC day,
/// with a cap on paths a day and on visitors a path.
/// </summary>
public sealed class RealPathCounterTests
{
    /// <summary>Wednesday 2026-11-18 00:00 UTC.</summary>
    private const long Wednesday = 1_794_960_000_000;

    private const long Day = 86_400_000;

    private static readonly int _wednesday = (int)(Wednesday / Day);

    private static readonly UserAgentInfo _firefox = new("Firefox", 133, "Windows", TrafficDevice.Desktop, null);

    private static readonly UserAgentInfo _bot = new("Other", 0, "Other", TrafficDevice.Desktop, "Googlebot");

    private static TrafficRequest Request(string path = "/about", int status = 200, ulong visitor = 1, long at = Wednesday + 1000, string site = "blog", UserAgentInfo? agent = null) =>
        new(site, at, IpKey.FromAddress(IPAddress.Parse("203.0.113.7")), TrafficMethod.Get, path, null, status, 100, 5, true, null, "blog.test", agent ?? _firefox, default, visitor, false);

    private static RealPathCounter Fed(params TrafficRequest[] requests) => Fed(new RealPathCounter(), requests);

    private static RealPathCounter Fed(RealPathCounter counter, params TrafficRequest[] requests)
    {
        foreach (var request in requests)
        {
            counter.Add(request);
        }

        return counter;
    }

    [Fact]
    public void Only_answers_in_2xx_to_people_count()
    {
        var counter = Fed(
            Request(status: 200),
            Request(status: 204),
            Request(status: 206),
            Request(status: 301),
            Request(status: 304),
            Request(status: 404),
            Request(status: 500),
            Request(status: 200, agent: _bot));

        var count = Assert.Single(counter.Take());
        Assert.Equal(new RealPathCount("blog", _wednesday, "/about", 3, 1), count);
    }

    [Fact]
    public void Every_way_of_writing_a_path_counts_under_the_path_a_trap_matches()
    {
        var counter = Fed(Request("/About/"), Request("//about"), Request("/%61bout"), Request("/x/../about"));

        var count = Assert.Single(counter.Take());
        Assert.Equal(("/about", 4L), (count.Path, count.Requests));
    }

    [Fact]
    public void Requests_are_counted_once_and_visitors_keep_adding_up_over_the_day()
    {
        var counter = Fed(Request(visitor: 1), Request(visitor: 2), Request(visitor: 1));

        Assert.Equal(new RealPathCount("blog", _wednesday, "/about", 3, 2), Assert.Single(counter.Take()));
        Assert.Empty(counter.Take());

        Fed(counter, Request(visitor: 3), Request(visitor: 1));
        Assert.Equal(new RealPathCount("blog", _wednesday, "/about", 2, 3), Assert.Single(counter.Take()));
    }

    [Fact]
    public void Sites_and_utc_days_are_kept_apart()
    {
        var counter = Fed(
            Request(at: Wednesday - 1),
            Request(at: Wednesday),
            Request(site: "shop"));

        var counts = counter.Take().OrderBy(c => c.Site, StringComparer.Ordinal).ThenBy(c => c.Day).ToList();
        Assert.Equal(
            [new RealPathCount("blog", _wednesday - 1, "/about", 1, 1), new RealPathCount("blog", _wednesday, "/about", 1, 1), new RealPathCount("shop", _wednesday, "/about", 1, 1)],
            counts);
    }

    [Fact]
    public void A_day_follows_at_most_so_many_paths_and_still_counts_the_ones_it_has()
    {
        var counter = Fed(new RealPathCounter(maxPaths: 2, maxVisitors: 100), Request("/a"), Request("/b"), Request("/c"), Request("/a"));

        var counts = counter.Take().OrderBy(c => c.Path, StringComparer.Ordinal).Select(c => (c.Path, c.Requests)).ToList();
        Assert.Equal([("/a", 2L), ("/b", 1L)], counts);
    }

    [Fact]
    public void A_path_counts_at_most_so_many_visitors()
    {
        var counter = Fed(new RealPathCounter(maxPaths: 10, maxVisitors: 3), [.. Enumerable.Range(1, 10).Select(v => Request(visitor: (ulong)v))]);

        var count = Assert.Single(counter.Take());
        Assert.Equal((10L, 3), (count.Requests, count.Visitors));
    }

    [Fact]
    public void Days_before_yesterday_are_forgotten_once_taken()
    {
        var counter = Fed(Request(at: Wednesday + 1000), Request(at: Wednesday + (2 * Day) + 1000));
        Assert.Equal(2, counter.Take().Count);

        Assert.Equal(1, counter.Days);
    }

    [Fact]
    public void A_long_path_is_clipped_like_every_stored_value()
    {
        var counter = Fed(Request("/" + new string('a', 400)));

        Assert.Equal(TrafficSites.MaxValueLength, Assert.Single(counter.Take()).Path.Length);
    }
}
