using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;
using Runova.ServerCore.Web;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T035: each site's traps are kept in the core's database and handed to the detector. A path real
/// visitors got answers from in the last 7 days is refused with their count, and so are the
/// WordPress sign-in and admin pages on a WordPress site. Suggested traps suit the site's kind.
/// What the traps caught comes from the trap attack events.
/// </summary>
public sealed class SiteTrapsTests : IAsyncLifetime
{
    /// <summary>Wednesday 2026-11-18 12:00 UTC.</summary>
    private const long Now = 1_794_960_000_000 + (12 * 3_600_000);

    private static readonly int _today = (int)(Now / RealPathCounter.DayMs);

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(Now));

    private readonly string _geoFolder = TestFolders.Create("traps-geo");

    private TestDatabase _database = null!;

    private GeoDatabaseUpdater _geo = null!;

    private TrafficStore _store = null!;

    private TrafficManager _manager = null!;

    private SiteTraps _traps = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        _geo = new GeoDatabaseUpdater(new FakeGeoHttp(), _geoFolder, new GeoCountry(), _clock, NullLogger<GeoDatabaseUpdater>.Instance);
        _store = new TrafficStore(_database.Contexts, _clock);
        _manager = new TrafficManager(_database.Contexts, _store, _geo, _clock);
        _traps = new SiteTraps(_database.Contexts, _store, _manager, _clock);
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        db.Sites.AddRange(
            Site("blog", new UpstreamTarget(UpstreamKind.ServicePort, Port: 8080)),
            Site("press", new UpstreamTarget(UpstreamKind.ServicePort, Port: 8081, Service: "wordpress-app")),
            Site(CoreDomain.CoreDomainSettings.SiteId, new UpstreamTarget(UpstreamKind.RunovaCore)));
        await db.SaveChangesAsync(Cancel);
        await _manager.LoadAsync(Cancel);
    }

    public async ValueTask DisposeAsync()
    {
        _traps.Dispose();
        _manager.Dispose();
        _geo.Dispose();
        TestFolders.Delete(_geoFolder);
        await _database.DisposeAsync();
    }

    private static Site Site(string id, UpstreamTarget upstream) =>
        new() { Id = id, Settings = SiteMapping.Serialize(new SiteSettings(id, [id + ".test"], upstream)) };

    private async Task VisitedAsync(string path, long requests = 12, int visitors = 4, string site = "blog", int daysAgo = 1)
    {
        var delta = new TrafficDelta();
        delta.Paths.Add(new RealPathCount(site, _today - daysAgo, path, requests, visitors));
        await _store.FlushAsync(delta, [], Cancel);
    }

    private async Task<TrapSaveResult> AddAsync(string path, bool prefix = false, string site = "blog") =>
        (await _traps.AddAsync(site, path, prefix, "ana", Cancel))!;

    [Fact]
    public async Task A_path_real_visitors_used_last_week_is_refused_with_their_count()
    {
        await VisitedAsync("/members/login", requests: 310, visitors: 42);

        var check = await _traps.CheckAsync("blog", "/Members/Login/", prefix: false, Cancel);
        var added = await AddAsync("/members/login");

        Assert.Equal(new TrapCheck("/members/login", false, 310, 42, "42 visitors got an answer from this path in the last 7 days (310 requests), so a trap here would catch real visitors."), check);
        Assert.Equal([check!.Problem!], added.Problems);
        Assert.Null(added.Traps);
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.False(await db.TrapPaths.AnyAsync(Cancel));
    }

    [Fact]
    public async Task A_prefix_counts_the_visitors_of_everything_under_it_and_one_visitor_reads_as_one()
    {
        await VisitedAsync("/members/area/page", requests: 1, visitors: 1);

        var prefix = await _traps.CheckAsync("blog", "/members", prefix: true, Cancel);
        var exact = await _traps.CheckAsync("blog", "/members", prefix: false, Cancel);

        Assert.Equal("1 visitor got an answer from under this path in the last 7 days (1 request), so a trap here would catch real visitors.", prefix!.Problem);
        Assert.Equal(new TrapCheck("/members", false, 0, 0), exact);
    }

    [Fact]
    public async Task Visitors_from_before_last_week_or_on_another_site_do_not_count()
    {
        await VisitedAsync("/old", daysAgo: 9);
        await VisitedAsync("/old", site: "press");

        Assert.Null((await _traps.CheckAsync("blog", "/old", prefix: false, Cancel))!.Problem);
    }

    [Fact]
    public async Task A_new_trap_is_saved_the_way_it_is_matched_and_handed_to_the_detector()
    {
        var added = await AddAsync("//Secret-Admin/", prefix: true);

        Assert.Empty(added.Problems);
        var trap = Assert.Single(added.Traps!.Traps);
        Assert.Equal(("/secret-admin", true, 0, "ana", Now), (trap.Path, trap.Prefix, trap.Caught, trap.CreatedBy, trap.CreatedAtUnixMs));
        Assert.Equal(trap.Id, _traps.Current.Match("blog", "/secret-admin/x.php")?.Id);

        using var fresh = new SiteTraps(_database.Contexts, _store, _manager, _clock);
        await fresh.EnsureLoadedAsync(Cancel);
        Assert.Equal(trap.Id, fresh.Current.Match("blog", "/SECRET-ADMIN")?.Id);
    }

    [Theory]
    [InlineData("wp-login.php", "Write a path that starts with /.")]
    [InlineData("/", "A trap on / would catch every visitor. Name a path under it.")]
    [InlineData("/a?b", "Leave out the query (after ?). A trap matches the path only.")]
    public async Task A_path_that_cannot_be_a_trap_is_refused_before_any_count(string path, string problem)
    {
        var check = await _traps.CheckAsync("blog", path, prefix: false, Cancel);

        Assert.Equal(new TrapCheck(null, false, 0, 0, problem), check);
        Assert.Equal([problem], (await AddAsync(path)).Problems);
    }

    [Fact]
    public async Task The_same_trap_twice_is_refused_but_exact_and_prefix_are_different_traps()
    {
        await AddAsync("/hidden");

        Assert.Equal(["This trap is already set."], (await AddAsync("/HIDDEN/")).Problems);
        Assert.Empty((await AddAsync("/hidden", prefix: true)).Problems);
    }

    [Fact]
    public async Task A_site_holds_at_most_so_many_traps()
    {
        for (var i = 0; i < TrapPaths.MaxPerSite; i++)
        {
            Assert.Empty((await AddAsync($"/t{i}")).Problems);
        }

        Assert.Equal([$"A site can have at most {TrapPaths.MaxPerSite} traps. Remove one first."], (await AddAsync("/one-more")).Problems);
    }

    [Fact]
    public async Task The_cores_own_site_and_a_site_left_out_of_traffic_take_no_traps()
    {
        var core = await _traps.CheckAsync(CoreDomain.CoreDomainSettings.SiteId, "/x", prefix: false, Cancel);
        await _manager.SaveTrafficAsync(new TrafficSettings(true, true, ["blog"], 90, 730, "UTC"), "ana", Cancel);
        var excluded = await _traps.CheckAsync("blog", "/x", prefix: false, Cancel);

        Assert.Equal("Runova never reads its own site's log, so a trap there would catch nobody.", core!.Problem);
        Assert.Equal("This site is left out of traffic and detection, so a trap there would catch nobody. Take it back in under Traffic settings first.", excluded!.Problem);
    }

    [Theory]
    [InlineData("/wp-login.php", false)]
    [InlineData("/wp-admin", true)]
    [InlineData("/wp-admin/options.php", false)]
    [InlineData("/wp-admin/users", true)]
    public async Task A_wordpress_site_never_takes_its_own_sign_in_or_admin_pages(string path, bool prefix)
    {
        var check = await _traps.CheckAsync("press", path, prefix, Cancel);

        Assert.Equal("This site looks like WordPress, and this is its sign-in or admin page, so its own people use it.", check!.Problem);
    }

    [Fact]
    public async Task A_site_that_is_not_wordpress_is_offered_the_wordpress_pages_and_the_usual_probes()
    {
        var info = await _traps.ListAsync("blog", Cancel);

        Assert.False(info!.WordPress);
        Assert.Equal([("/wp-login.php", false), ("/wp-admin", true), ("/phpmyadmin", true), ("/.git/config", false)], info.Suggested.Select(s => (s.Path, s.Prefix)));
        Assert.All(info.Suggested, s => Assert.False(string.IsNullOrWhiteSpace(s.Why)));
    }

    [Fact]
    public async Task A_wordpress_site_is_never_offered_its_own_pages()
    {
        var info = await _traps.ListAsync("press", Cancel);

        Assert.True(info!.WordPress);
        Assert.Equal([("/phpmyadmin", true), ("/.git/config", false)], info.Suggested.Select(s => (s.Path, s.Prefix)));
    }

    [Fact]
    public async Task Adding_the_suggested_traps_skips_the_ones_set_and_the_ones_real_visitors_use()
    {
        await AddAsync("/phpmyadmin", prefix: true);
        await VisitedAsync("/.git/config", requests: 3, visitors: 1);

        var result = await _traps.AddSuggestedAsync("blog", "ana", Cancel);

        Assert.Empty(result!.Problems);
        Assert.Equal([("/phpmyadmin", true), ("/wp-admin", true), ("/wp-login.php", false)], result.Traps!.Traps.Select(t => (t.Path, t.Prefix)).OrderBy(t => t.Path, StringComparer.Ordinal));
        var skipped = Assert.Single(result.Skipped!);
        Assert.Equal(("/.git/config", false), (skipped.Path, skipped.Prefix));
        Assert.StartsWith("1 visitor got an answer", skipped.Reason, StringComparison.Ordinal);
        Assert.Equal([("/.git/config", false)], result.Traps.Suggested.Select(s => (s.Path, s.Prefix)));
    }

    [Fact]
    public async Task Adding_the_suggested_traps_on_wordpress_never_adds_its_sign_in_page()
    {
        var result = await _traps.AddSuggestedAsync("press", "ana", Cancel);

        Assert.Equal(["/.git/config", "/phpmyadmin"], result!.Traps!.Traps.Select(t => t.Path).Order(StringComparer.Ordinal));
        Assert.Null(_traps.Current.Match("press", "/wp-login.php"));
    }

    [Fact]
    public async Task A_trap_is_removed_and_stops_catching()
    {
        var trap = Assert.Single((await AddAsync("/hidden")).Traps!.Traps);

        var removed = await _traps.RemoveAsync("blog", trap.Id, Cancel);
        var again = await _traps.RemoveAsync("blog", trap.Id, Cancel);

        Assert.Empty(removed!.Problems);
        Assert.Empty(removed.Traps!.Traps);
        Assert.Null(_traps.Current.Match("blog", "/hidden"));
        Assert.Equal(["There is no such trap."], again!.Problems);
    }

    [Fact]
    public async Task A_trap_of_another_site_cannot_be_removed_through_this_one()
    {
        var trap = Assert.Single((await AddAsync("/hidden", site: "press")).Traps!.Traps);

        Assert.Equal(["There is no such trap."], (await _traps.RemoveAsync("blog", trap.Id, Cancel))!.Problems);
    }

    [Fact]
    public async Task Deleting_a_site_deletes_its_traps()
    {
        await AddAsync("/hidden");
        await AddAsync("/hidden", site: "press");

        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            await db.Sites.Where(s => s.Id == "blog").ExecuteDeleteAsync(Cancel);
        }

        await using var check = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Equal(["press"], await check.TrapPaths.Select(t => t.SiteId).ToListAsync(Cancel));
    }

    [Fact]
    public async Task What_the_traps_caught_comes_from_the_trap_attacks_on_the_site()
    {
        var admin = Assert.Single((await AddAsync("/secret-admin", prefix: true)).Traps!.Traps);
        var git = (await AddAsync("/.git/config")).Traps!.Traps.Single(t => t.Path == "/.git/config");
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            db.AttackEvents.AddRange(
                Event("198.51.100.7", AttackKind.Trap, Now - 50_000, ["/Secret-Admin/login?x=1", "/.git/config"], blocked: true, country: "DE"),
                Event("198.51.100.8", AttackKind.Trap, Now - 40_000, ["//.git/config"]),
                Event("198.51.100.7", AttackKind.Trap, Now - 30_000, ["/secret-admin/"]),
                Event("192.0.2.1", AttackKind.Scan, Now - 20_000, ["/secret-admin/x"]),
                Event("192.0.2.2", AttackKind.Trap, Now - 10_000, ["/secret-admin/x"], site: "press"));
            await db.SaveChangesAsync(Cancel);
        }

        var info = await _traps.ListAsync("blog", Cancel);

        Assert.Equal(2, info!.AddressesCaught);
        Assert.Equal((1, Now - 30_000), Caught(info, admin.Id));
        Assert.Equal((2, Now - 40_000), Caught(info, git.Id));
        Assert.Equal(
            [("198.51.100.7", "/secret-admin/", false), ("198.51.100.8", "//.git/config", false), ("198.51.100.7", "/Secret-Admin/login", true)],
            info.Recent.Select(c => (c.Address, c.Path, c.Blocked)));
        Assert.Equal("DE", info.Recent[^1].Country);

        static (int, long?) Caught(TrapsInfo info, long id) => info.Traps.Single(t => t.Id == id) is var trap ? (trap.Caught, trap.LastCaughtAtUnixMs) : default;
    }

    [Fact]
    public async Task A_site_says_whether_detection_is_on_and_an_unknown_site_has_nothing()
    {
        Assert.False((await _traps.ListAsync("blog", Cancel))!.DetectionOn);

        await _manager.SaveAttacksAsync(_manager.Current.Attacks with { Enabled = true }, "ana", Cancel);

        Assert.True((await _traps.ListAsync("blog", Cancel))!.DetectionOn);
        Assert.Null(await _traps.ListAsync("nope", Cancel));
        Assert.Null(await _traps.CheckAsync("nope", "/x", prefix: false, Cancel));
        Assert.Null(await _traps.AddAsync("nope", "/x", prefix: false, "ana", Cancel));
    }

    private static AttackEvent Event(string address, AttackKind kind, long at, string[] samples, bool blocked = false, string? country = null, string site = "blog") => new()
    {
        SiteId = site,
        Kind = kind,
        Address = address,
        Country = country,
        FirstSeenAt = at,
        LastSeenAt = at,
        Count = samples.Length,
        SamplePaths = TrafficMapper.WriteStrings(samples),
        Blocked = blocked,
    };
}
