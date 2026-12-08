using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T035: the real visitors per path are written with the statistics' minute flush, read back for
/// the last 7 days for one path or everything under a folder, pruned after 8 days and deleted with
/// a site's statistics. Paths come from the access log, so hostile ones are stored and matched as
/// they are: quotes stay text, and % and _ are no wildcards.
/// </summary>
public sealed class RealPathStoreTests : IAsyncLifetime
{
    /// <summary>Wednesday 2026-11-18 00:00 UTC.</summary>
    private const long Wednesday = 1_794_960_000_000;

    private const long Day = 86_400_000;

    private static readonly int _today = (int)(Wednesday / Day);

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(Wednesday + (12 * 3_600_000)));

    private TestDatabase _database = null!;

    private TrafficStore _store = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        _store = new TrafficStore(_database.Contexts, _clock);
    }

    public async ValueTask DisposeAsync() => await _database.DisposeAsync();

    private async Task FlushAsync(params RealPathCount[] counts)
    {
        var delta = new TrafficDelta();
        delta.Paths.AddRange(counts);
        await _store.FlushAsync(delta, [], Cancel);
    }

    private static RealPathCount Count(string path, long requests = 1, int visitors = 1, int daysAgo = 0, string site = "blog") =>
        new(site, _today - daysAgo, path, requests, visitors);

    private Task<RealVisits> VisitsAsync(string path, bool prefix = false, string site = "blog") =>
        _store.RealVisitsAsync(site, path, prefix, Cancel);

    [Fact]
    public async Task Flushes_add_requests_and_keep_the_larger_visitor_count()
    {
        await FlushAsync(Count("/about", requests: 5, visitors: 3));
        await FlushAsync(Count("/about", requests: 2, visitors: 4));
        await FlushAsync(Count("/about", requests: 1, visitors: 2));

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var row = await db.TrafficPathDays.SingleAsync(Cancel);
        Assert.Equal(("blog", _today, "/about", 8L, 4), (row.SiteId, row.Day, row.Path, row.Requests, row.Visitors));
    }

    [Fact]
    public async Task A_path_reads_its_last_7_days_on_its_own_site_only()
    {
        await FlushAsync(
            Count("/about", requests: 5, visitors: 3),
            Count("/about", requests: 2, visitors: 2, daysAgo: 6),
            Count("/about", requests: 100, visitors: 50, daysAgo: 8),
            Count("/about", requests: 9, visitors: 9, site: "shop"),
            Count("/about/team", requests: 4, visitors: 4));

        Assert.Equal(new RealVisits(7, 5), await VisitsAsync("/about"));
        Assert.Equal(new RealVisits(0, 0), await VisitsAsync("/contact"));
    }

    [Fact]
    public async Task A_prefix_reads_the_folder_and_everything_under_it_and_nothing_longer()
    {
        await FlushAsync(Count("/shop", requests: 1), Count("/shop/cart", requests: 2), Count("/shop/a/b", requests: 4), Count("/shopping", requests: 8), Count("/blog/shop", requests: 16));

        Assert.Equal(7, (await VisitsAsync("/shop", prefix: true)).Requests);
        Assert.Equal(1, (await VisitsAsync("/shop")).Requests);
    }

    [Fact]
    public async Task Hostile_paths_are_stored_and_matched_as_text()
    {
        const string drop = "/'; drop table trafficdays; --";
        const string always = "/' or '1'='1";
        await FlushAsync(Count(drop, requests: 1), Count(always, requests: 2), Count("/a%b/x", requests: 4), Count("/a_b/x", requests: 8), Count("/axb/x", requests: 16), Count("/a\\b/x", requests: 32));
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            db.TrafficDays.Add(new TrafficDay { SiteId = "blog", Day = _today, StartUnixMs = Wednesday, Sketch = [] });
            await db.SaveChangesAsync(Cancel);
        }

        Assert.Equal(1, (await VisitsAsync(drop)).Requests);
        Assert.Equal(2, (await VisitsAsync(always)).Requests);
        Assert.Equal(4, (await VisitsAsync("/a%b", prefix: true)).Requests);
        Assert.Equal(8, (await VisitsAsync("/a_b", prefix: true)).Requests);
        Assert.Equal(32, (await VisitsAsync("/a\\b", prefix: true)).Requests);
        Assert.Equal(0, (await VisitsAsync("/%", prefix: true)).Requests);
        Assert.Equal(0, (await VisitsAsync("/' or '1'='1' --", prefix: true)).Requests);

        await using var check = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Equal(6, await check.TrafficPathDays.CountAsync(Cancel));
        Assert.Contains(drop, await check.TrafficPathDays.Select(p => p.Path).ToListAsync(Cancel));
        Assert.Equal(1, await check.TrafficDays.CountAsync(Cancel));
    }

    [Fact]
    public async Task Retention_keeps_8_days_of_paths()
    {
        await FlushAsync(Count("/a", daysAgo: 0), Count("/b", daysAgo: 8), Count("/c", daysAgo: 9));

        await _store.PruneAsync(90, 730, Cancel);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Equal(["/a", "/b"], await db.TrafficPathDays.OrderBy(p => p.Path).Select(p => p.Path).ToListAsync(Cancel));
    }

    [Fact]
    public async Task Deleting_a_sites_statistics_deletes_its_paths()
    {
        await FlushAsync(Count("/a"), Count("/a", site: "shop"));

        await _store.DeleteAsync("blog", Cancel);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Equal(["shop"], await db.TrafficPathDays.Select(p => p.SiteId).ToListAsync(Cancel));
    }
}
