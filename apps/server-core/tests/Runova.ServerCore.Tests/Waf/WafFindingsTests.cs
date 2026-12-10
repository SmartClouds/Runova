using System.Text.Json;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.Tests.Waf;

/// <summary>
/// What the firewall would have refused on a site (T041): the requests Detect only let through
/// in its recent Firewall attacks, grouped by rule and path, and how many of them look like an
/// ordinary visitor's, which is what switching to Block warns about.
/// </summary>
public sealed class WafFindingsTests : IAsyncLifetime
{
    private static readonly AttackRuleInfo _sqli = new(942100, "SQL Injection Attack Detected via libinjection", "Matched Data: s&sos found within ARGS:q");

    private static readonly AttackRuleInfo _xss = new(941100, "XSS Attack Detected via libinjection", "Matched Data: XSS data found within ARGS:comment");

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_794_996_000_000));

    private TestDatabase _database = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private long Now => _clock.GetUtcNow().ToUnixTimeMilliseconds();

    public async ValueTask InitializeAsync() => _database = await TestDatabase.CreateAsync();

    public async ValueTask DisposeAsync() => await _database.DisposeAsync();

    private WafFindingsReader Reader() => new(_database.Contexts, _clock);

    private AttackRequestInfo Request(string path, int status = 200, bool blocked = false, long ago = 0, params AttackRuleInfo[] rules) =>
        new(Now - ago, "POST", path, status, "shop.example.com", "Mozilla/5.0", rules.Length == 0 ? [_sqli] : rules, blocked);

    private async Task AddAsync(string address, AttackKind kind = AttackKind.Firewall, string site = "shop", long ago = 0, bool blocked = false, params AttackRequestInfo[] requests)
    {
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        db.AttackEvents.Add(new AttackEvent
        {
            SiteId = site,
            Kind = kind,
            Address = address,
            FirstSeenAt = Now - ago,
            LastSeenAt = Now - ago,
            Count = requests.Length,
            Requests = JsonSerializer.Serialize(requests, CoreJson.Options),
            Blocked = blocked,
        });
        await db.SaveChangesAsync(Cancel);
    }

    [Fact]
    public async Task Detections_are_grouped_by_rule_and_path_without_the_query_busiest_first()
    {
        await AddAsync("198.51.100.7", requests: [Request("/search?q=1"), Request("/search?q=2", ago: 5000), Request("/comment", rules: _xss)]);
        await AddAsync("198.51.100.8", requests: [Request("/search?q=3", ago: 9000)]);

        var findings = await Reader().GetAsync("shop", Cancel);

        Assert.Equal(("shop", 4, 0), (findings.SiteId, findings.Detections, findings.Refused));
        Assert.Equal(Now - (7 * 86_400_000L), findings.SinceUnixMs);
        Assert.Equal(
            [(942100, "/search", 3, 2, Now), (941100, "/comment", 1, 1, Now)],
            findings.Groups.Select(g => (g.RuleId, g.Path, g.Requests, g.Addresses, g.LastSeenAtUnixMs)));
        Assert.Equal("SQL Injection Attack Detected via libinjection", findings.Groups[0].Message);
        Assert.Equal("Matched Data: s&sos found within ARGS:q", findings.Groups[0].Example);
    }

    [Fact]
    public async Task Refused_requests_are_counted_but_not_listed()
    {
        await AddAsync("198.51.100.7", requests: [Request("/search", status: 403, blocked: true), Request("/login")]);

        var findings = await Reader().GetAsync("shop", Cancel);

        Assert.Equal((1, 1), (findings.Detections, findings.Refused));
        Assert.Equal(["/login"], findings.Groups.Select(g => g.Path));
    }

    [Fact]
    public async Task Only_ordinary_looking_requests_count_as_normal()
    {
        await AddAsync("198.51.100.1", requests: [Request("/ok"), Request("/moved", status: 302)]);
        await AddAsync("198.51.100.2", requests: [Request("/missing", status: 404)]);
        await AddAsync("198.51.100.3", requests: [Request("/two", rules: [_sqli, _xss])]);
        await AddAsync("198.51.100.4", requests: [Request("/scanner")]);
        await AddAsync("198.51.100.4", kind: AttackKind.Scan, requests: [Request("/.env", status: 404)]);
        await AddAsync("198.51.100.5", blocked: true, requests: [Request("/blocked-address")]);

        var findings = await Reader().GetAsync("shop", Cancel);

        Assert.Equal(2, findings.NormalLooking);
        Assert.Equal(["/moved", "/ok"], findings.Groups.Where(g => g.NormalLooking > 0).Select(g => g.Path).Order());
    }

    [Fact]
    public async Task Other_sites_other_kinds_and_attacks_older_than_a_week_are_left_out()
    {
        await AddAsync("198.51.100.7", site: "blog", requests: [Request("/blog")]);
        await AddAsync("198.51.100.7", kind: AttackKind.Injection, requests: [Request("/injection")]);
        await AddAsync("198.51.100.7", ago: 8 * 86_400_000L, requests: [Request("/old", ago: 8 * 86_400_000L)]);

        var findings = await Reader().GetAsync("shop", Cancel);

        Assert.Empty(findings.Groups);
        Assert.Equal((0, 0, 0), (findings.Detections, findings.NormalLooking, findings.Refused));
    }

    [Fact]
    public async Task A_row_whose_requests_do_not_read_is_skipped()
    {
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            db.AttackEvents.Add(new AttackEvent { SiteId = "shop", Kind = AttackKind.Firewall, Address = "198.51.100.7", FirstSeenAt = Now, LastSeenAt = Now, Requests = "{not json" });
            await db.SaveChangesAsync(Cancel);
        }

        await AddAsync("198.51.100.8", requests: [Request("/fine")]);

        Assert.Equal(["/fine"], (await Reader().GetAsync("shop", Cancel)).Groups.Select(g => g.Path));
    }

    [Fact]
    public async Task At_most_a_hundred_groups_come_back()
    {
        await AddAsync("198.51.100.7", requests: [.. Enumerable.Range(0, 150).Select(i => Request("/p" + i))]);

        Assert.Equal(WafFindingsReader.MaxGroups, (await Reader().GetAsync("shop", Cancel)).Groups.Length);
    }
}
