using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// E110 T2, T4 and AC1: one open alert per site and kind, naming the top addresses with their
/// country and counts, Warning rising to Critical with volume, resolved after ten quiet minutes;
/// attack events written once a minute; auto-block for the kinds chosen, never an app's address.
/// </summary>
public sealed class AttackMonitorTests : IAsyncLifetime
{
    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_794_996_000_000));

    private readonly NginxKit _kit = new();

    private readonly FixedAppAddresses _app = new();

    private readonly ListLogger<AttackMonitor> _log = new();

    private TestDatabase _database = null!;

    private AlertCenter _alerts = null!;

    private AddressBlocks _blocks = null!;

    private AttackMonitor _monitor = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static readonly AttackThresholds _thresholds = new(20, 50, 5, 20, 5, 600, 5, 10);

    private long Now => _clock.GetUtcNow().ToUnixTimeMilliseconds();

    private static IpKey Key(string address) => IpKey.FromAddress(IPAddress.Parse(address));

    private static TrafficConfig Config(bool detection = true, AutoBlockSettings? autoBlock = null, string[]? allowlist = null) => new(
        new TrafficSettings(false, true, [], 90, 730, "UTC"),
        new AttackSettings(detection, _thresholds, allowlist ?? [], 30),
        autoBlock ?? new AutoBlockSettings(false, Enum.GetValues<AttackKind>(), 60, 1000),
        TimeZoneInfo.Utc,
        null,
        1);

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        await _kit.SetUpAsync();
        _alerts = new AlertCenter(_database.Contexts, _clock, new Redactor(), NullLogger<AlertCenter>.Instance);
        _blocks = new AddressBlocks(_database.Contexts, new BlockList(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<BlockList>.Instance), _clock, NullLogger<AddressBlocks>.Instance);
        _monitor = new AttackMonitor(_database.Contexts, _alerts, _blocks, _app, _clock, _log);
    }

    public async ValueTask DisposeAsync()
    {
        _blocks.Dispose();
        _alerts.Dispose();
        _kit.Dispose();
        await _database.DisposeAsync();
    }

    private AttackHit Hit(string address = "198.51.100.7", AttackKind kind = AttackKind.Scan, int count = 1, string path = "/.env", string site = "app", bool siteWide = false, string? country = "DE", string method = "GET", int status = 404, string? host = "app.example.com", string? agent = "zgrab/0.x") =>
        new(site, kind, Key(address), Now, path, country, count, siteWide, method, status, host, agent);

    private void Record(params AttackHit[] hits) => _monitor.Record(hits, site => site + ".example.com");

    private async Task<AlertInfo[]> OpenAsync() => await _alerts.ListAsync(new AlertQuery(), Cancel);

    [Fact]
    public async Task A_scan_opens_one_warning_for_the_site_naming_the_address()
    {
        Record(Hit(count: 20));

        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal((AlertKind.WebScan, "site:app", AlertSeverity.Warning), (alert.Kind, alert.Resource, alert.Severity));
        Assert.Contains("198.51.100.7 (DE)", alert.Message, StringComparison.Ordinal);
        Assert.Contains("app.example.com", alert.Message, StringComparison.Ordinal);
        Assert.Contains("20", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task More_addresses_keep_one_alert_that_turns_critical_with_volume()
    {
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(), Cancel);
        _clock.Advance(TimeSpan.FromMinutes(2));

        Record([.. Enumerable.Range(1, 5).Select(i => Hit(address: $"192.0.2.{i}", count: 30, country: null))]);
        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal(AlertSeverity.Critical, alert.Severity);
        Assert.Contains("6 addresses", alert.Message, StringComparison.Ordinal);
        Assert.Contains("and 3 more", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Each_kind_and_site_has_its_own_alert()
    {
        Record(Hit(count: 20), Hit(kind: AttackKind.BruteForce, count: 20, path: "/wp-login.php"), Hit(site: "blog", count: 20), Hit(kind: AttackKind.Injection, count: 5), Hit(kind: AttackKind.Flood, count: 600));

        await _monitor.UpdateAsync(Config(), Cancel);

        Assert.Equal(
            [(AlertKind.WebScan, "site:app"), (AlertKind.WebScan, "site:blog"), (AlertKind.WebBruteForce, "site:app"), (AlertKind.WebFlood, "site:app"), (AlertKind.WebInjection, "site:app")],
            (await OpenAsync()).Select(a => (a.Kind, a.Resource)).Order());
    }

    [Fact]
    public async Task Ten_quiet_minutes_resolve_the_alert()
    {
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(), Cancel);
        _clock.Advance(TimeSpan.FromMinutes(9));
        Record(Hit());
        await _monitor.UpdateAsync(Config(), Cancel);
        _clock.Advance(TimeSpan.FromMinutes(9));
        await _monitor.UpdateAsync(Config(), Cancel);
        Assert.Single(await OpenAsync());

        _clock.Advance(TimeSpan.FromMinutes(1));
        await _monitor.UpdateAsync(Config(), Cancel);

        Assert.Empty(await OpenAsync());
    }

    [Fact]
    public async Task Turning_detection_off_resolves_what_is_open()
    {
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(), Cancel);

        await _monitor.UpdateAsync(Config(detection: false), Cancel);

        Assert.Empty(await OpenAsync());
    }

    [Fact]
    public async Task An_alert_open_before_a_restart_resolves_once_quiet()
    {
        await _alerts.RaiseAsync(AlertKind.WebFlood, "site:app", AlertSeverity.Warning, "old", Cancel);
        await _monitor.AssumeOpenAsync(Cancel);
        await _monitor.UpdateAsync(Config(), Cancel);
        Assert.Single(await OpenAsync());

        _clock.Advance(TimeSpan.FromMinutes(10));
        await _monitor.UpdateAsync(Config(), Cancel);

        Assert.Empty(await OpenAsync());
    }

    [Fact]
    public async Task Attack_events_are_written_and_carried_on()
    {
        Record(Hit(count: 20, path: "/.env"));
        await _monitor.FlushAsync(Cancel);
        _clock.Advance(TimeSpan.FromMinutes(1));
        Record([.. new[] { "/.git/config", "/.env", "/a", "/b", "/c", "/d" }.Select(path => Hit(path: path))]);
        await _monitor.FlushAsync(Cancel);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var row = await db.AttackEvents.SingleAsync(Cancel);
        Assert.Equal(("app", AttackKind.Scan, "198.51.100.7", "DE", 26), (row.SiteId, row.Kind, row.Address, row.Country, row.Count));
        Assert.Equal(row.FirstSeenAt + 60_000, row.LastSeenAt);
        Assert.Equal(["/.env", "/.git/config", "/a", "/b", "/c"], TrafficMapper.ReadStrings(row.SamplePaths));
    }

    [Fact]
    public async Task Auto_block_blocks_the_kinds_chosen_but_never_an_apps_address_or_a_site_wide_flood()
    {
        _app.Addresses.Add(Key("203.0.113.50"));
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Scan, AttackKind.Flood], 60, 1000);
        Record(
            Hit(count: 20),
            Hit(address: "203.0.113.50", count: 20),
            Hit(address: "192.0.2.9", kind: AttackKind.BruteForce, count: 20),
            Hit(address: "192.0.2.10", kind: AttackKind.Flood, siteWide: true));

        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        await _monitor.FlushAsync(Cancel);

        Assert.Equal(["198.51.100.7"], (await _blocks.ListAsync(Cancel)).Select(b => b.Network));
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.True((await db.AttackEvents.SingleAsync(e => e.Address == "198.51.100.7", Cancel)).Blocked);
    }

    [Fact]
    public async Task An_address_is_blocked_again_when_its_block_runs_out_while_the_attack_goes_on()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Scan], 60, 1000);
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        var first = Assert.Single(await _blocks.ListAsync(Cancel));

        // Its 444 lines still count, so the attack never goes quiet.
        for (var minute = 1; minute <= 61; minute++)
        {
            _clock.Advance(TimeSpan.FromMinutes(1));
            Record(Hit());
            await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        }

        var again = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Equal("198.51.100.7", again.Network);
        Assert.True(again.ExpiresAtUnixMs > first.ExpiresAtUnixMs);
        Assert.True(again.ExpiresAtUnixMs > Now);
    }

    [Fact]
    public async Task An_address_let_back_in_that_attacks_again_is_blocked_at_once_for_the_next_step()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Scan], 60, 1000, [60, 1440], 30);
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        var first = Assert.Single(await _blocks.ListAsync(Cancel));
        await _blocks.UnblockAsync(first.Id, forgive: false, Cancel);

        _clock.Advance(TimeSpan.FromSeconds(5));
        Record(Hit());
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        var again = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Equal((2, Now + (1440 * 60_000L)), (again.Offence, again.ExpiresAtUnixMs));
    }

    [Fact]
    public async Task An_address_the_cap_kept_out_is_blocked_within_a_minute_of_room_coming_free()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Scan], 60, 1);
        var manual = (await _blocks.BlockAsync(new BlockAddressRequest("192.0.2.200"), "maria", null, Cancel)).Blocked!;
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        Assert.Equal(["192.0.2.200"], (await _blocks.ListAsync(Cancel)).Select(b => b.Network));

        await _blocks.UnblockAsync(manual.Id, Cancel);
        _clock.Advance(TimeSpan.FromSeconds(30));
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        Assert.Empty(await _blocks.ListAsync(Cancel));
        _clock.Advance(TimeSpan.FromSeconds(30));
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        Assert.Equal(["198.51.100.7"], (await _blocks.ListAsync(Cancel)).Select(b => b.Network));
    }

    [Fact]
    public async Task An_attack_event_stops_showing_blocked_once_the_block_ran_out()
    {
        Record(Hit(count: 20));
        await _monitor.UpdateAsync(Config(autoBlock: new AutoBlockSettings(true, [AttackKind.Scan], 60, 1000)), Cancel);
        await _monitor.FlushAsync(Cancel);
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            Assert.True((await db.AttackEvents.SingleAsync(Cancel)).Blocked);
        }

        for (var minute = 5; minute <= 65; minute += 5)
        {
            _clock.Advance(TimeSpan.FromMinutes(5));
            Record(Hit());
            await _monitor.UpdateAsync(Config(), Cancel);
        }

        await _blocks.PruneExpiredAsync(Cancel);
        await _monitor.FlushAsync(Cancel);

        await using var check = await _database.Contexts.CreateDbContextAsync(Cancel);
        var row = await check.AttackEvents.SingleAsync(Cancel);
        Assert.False(row.Blocked);
    }

    [Fact]
    public async Task An_ipv6_attacker_is_named_and_blocked_by_its_64_unless_the_allowlist_holds_an_address_in_it()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Scan], 60, 1000);
        var visitor = Key("2001:db8:2::1").Visitor.Base;
        Record(new AttackHit("app", AttackKind.Scan, visitor, Now, "/.env", null, 20, false), new AttackHit("app", AttackKind.Scan, Key("2001:db8:3::"), Now, "/.env", null, 20, false));

        await _monitor.UpdateAsync(Config(autoBlock: autoBlock, allowlist: ["2001:db8:3::7"]), Cancel);
        await _monitor.FlushAsync(Cancel);

        Assert.Contains("2001:db8:2::/64", Assert.Single(await OpenAsync()).Message, StringComparison.Ordinal);
        Assert.Equal(["2001:db8:2::/64"], (await _blocks.ListAsync(Cancel)).Select(b => b.Network));
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.True((await db.AttackEvents.SingleAsync(e => e.Address == "2001:db8:2::/64", Cancel)).Blocked);
        Assert.False((await db.AttackEvents.SingleAsync(e => e.Address == "2001:db8:3::/64", Cancel)).Blocked);
    }

    [Fact]
    public void Addresses_past_the_incident_cap_are_logged_once()
    {
        Record([.. Enumerable.Range(0, AttackMonitor.MaxAddressesPerIncident + 2).Select(i => Hit(address: $"198.18.{i / 256}.{i % 256}", count: 20))]);
        Record(Hit(address: "198.19.0.1", count: 20));

        Assert.Single(_log.Lines, line => line.Contains("More than 1000 addresses", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Attacks_are_listed_newest_first_with_a_series_and_counts()
    {
        Record(Hit(count: 20), Hit(address: "192.0.2.1", kind: AttackKind.BruteForce, count: 20));
        await _monitor.FlushAsync(Cancel);
        _clock.Advance(TimeSpan.FromHours(2));
        Record(Hit(address: "192.0.2.2", kind: AttackKind.Injection, count: 5));
        await _monitor.FlushAsync(Cancel);
        await _blocks.BlockAsync(new BlockAddressRequest("192.0.2.2"), "maria", null, Cancel);

        var summary = await _monitor.ListAsync(new AttackQuery(null, Now - (3 * 3_600_000), Now + 1), Cancel);
        var week = await _monitor.ListAsync(new AttackQuery("app"), Cancel);

        Assert.Equal("192.0.2.2", summary.Events[0].Address);
        Assert.Equal((3, 1), (summary.Addresses, summary.Blocked));
        Assert.Equal(4, summary.Series.Length);
        Assert.Equal((1, 1, 0), (summary.Series[1].Scan, summary.Series[1].BruteForce, summary.Series[1].Injection));
        Assert.Equal(1, summary.Series[3].Injection);
        Assert.Equal(8, week.Series.Length);
        Assert.Equal(3, week.Events.Length);
    }

    private AttackHit Answered(string path = "/wp-content/uploads/x.php", string address = "198.51.100.7", int status = 200) =>
        Hit(address: address, kind: AttackKind.Shell, path: path, status: status) with { Answered = true };

    [Fact]
    public async Task Web_shell_attempts_open_a_warning_naming_the_address()
    {
        Record(Hit(kind: AttackKind.Shell, count: 5, path: "/uploads/x.php"));

        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal((AlertKind.WebShell, "site:app", AlertSeverity.Warning), (alert.Kind, alert.Resource, alert.Severity));
        Assert.Equal("198.51.100.7 (DE) looked for web shells on app.example.com 5 times.", alert.Message);
    }

    [Fact]
    public async Task One_shell_path_that_answered_opens_a_critical_alert_of_its_own()
    {
        Record(Answered());

        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal((AlertKind.WebShellAnswered, "site:app", AlertSeverity.Critical), (alert.Kind, alert.Resource, alert.Severity));
        Assert.Equal("A web shell path answered on app.example.com: /wp-content/uploads/x.php (200), asked by 198.51.100.7 (DE). The site may be compromised.", alert.Message);
    }

    [Fact]
    public async Task Attempts_and_an_answer_are_separate_alerts()
    {
        Record(Hit(kind: AttackKind.Shell, count: 5, path: "/uploads/a.php"), Answered());

        await _monitor.UpdateAsync(Config(), Cancel);

        Assert.Equal(
            [(AlertKind.WebShell, AlertSeverity.Warning), (AlertKind.WebShellAnswered, AlertSeverity.Critical)],
            (await OpenAsync()).Select(a => (a.Kind, a.Severity)).Order());
    }

    [Fact]
    public async Task The_same_path_answering_again_is_not_raised_again_but_another_path_is()
    {
        Record(Answered());
        await _monitor.UpdateAsync(Config(), Cancel);
        _clock.Advance(TimeSpan.FromMinutes(5));

        Record(Answered(), Answered(path: "/wp-content/uploads/x.php?cmd=id"), Answered(address: "192.0.2.4"));
        await _monitor.UpdateAsync(Config(), Cancel);
        Assert.Equal(1, Assert.Single(await OpenAsync()).Occurrences);

        Record(Answered(path: "/uploads/y.php", status: 204));
        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal(2, alert.Occurrences);
        Assert.Equal("Web shell paths answered on app.example.com: /wp-content/uploads/x.php (200), /uploads/y.php (204), asked by 198.51.100.7 (DE) and 1 more address. The site may be compromised.", alert.Message);
    }

    [Fact]
    public async Task An_answered_alert_lasts_a_day_without_answers_not_ten_minutes()
    {
        Record(Answered());
        await _monitor.UpdateAsync(Config(), Cancel);
        _clock.Advance(TimeSpan.FromHours(23));
        await _monitor.UpdateAsync(Config(), Cancel);
        Assert.Single(await OpenAsync());

        _clock.Advance(TimeSpan.FromHours(1));
        await _monitor.UpdateAsync(Config(), Cancel);

        Assert.Empty(await OpenAsync());
    }

    [Fact]
    public async Task An_answered_alert_open_before_a_restart_lasts_a_quiet_day_too()
    {
        await _alerts.RaiseAsync(AlertKind.WebShellAnswered, "site:app", AlertSeverity.Critical, "old", Cancel);
        await _monitor.AssumeOpenAsync(Cancel);
        _clock.Advance(TimeSpan.FromHours(2));
        await _monitor.UpdateAsync(Config(), Cancel);
        Assert.Single(await OpenAsync());

        _clock.Advance(TimeSpan.FromHours(22));
        await _monitor.UpdateAsync(Config(), Cancel);

        Assert.Empty(await OpenAsync());
    }

    [Fact]
    public async Task Auto_block_blocks_shell_attempts_and_answers_when_shell_is_chosen()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Shell], 60, 1000);
        Record(Hit(kind: AttackKind.Shell, count: 5, path: "/uploads/a.php"), Answered(address: "192.0.2.8"), Hit(address: "192.0.2.9", count: 20));

        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        Assert.Equal(["192.0.2.8", "198.51.100.7"], (await _blocks.ListAsync(Cancel)).Select(b => b.Network).Order());
    }

    [Fact]
    public async Task An_answer_is_its_own_attack_event_and_shells_count_in_the_series()
    {
        Record(Hit(kind: AttackKind.Shell, count: 5, path: "/uploads/a.php"), Answered());
        await _monitor.FlushAsync(Cancel);

        var summary = await _monitor.ListAsync(new AttackQuery("app", Now - 3_600_000, Now + 1), Cancel);

        Assert.Equal(2, summary.Events.Length);
        Assert.All(summary.Events, e => Assert.Equal(AttackKind.Shell, e.Kind));
        Assert.Equal(2, summary.Series.Sum(point => point.Shell));
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var answered = await db.AttackEvents.SingleAsync(e => e.Count == 1, Cancel);
        Assert.Contains("\"status\":200", answered.Requests, StringComparison.Ordinal);
    }

    private AttackHit Trapped(string address = "198.51.100.7", string path = "/secret-admin/login", string? country = "DE") =>
        Hit(address: address, kind: AttackKind.Trap, path: path, country: country);

    [Fact]
    public async Task One_request_to_a_trap_opens_a_warning_naming_the_address_and_the_path()
    {
        Record(Trapped());

        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal((AlertKind.WebTrap, "site:app", AlertSeverity.Warning), (alert.Kind, alert.Resource, alert.Severity));
        Assert.Equal("198.51.100.7 (DE) asked app.example.com for a trap path once: /secret-admin/login.", alert.Message);
    }

    [Fact]
    public async Task A_trap_alert_turns_critical_at_five_addresses_not_with_requests()
    {
        Record([.. Enumerable.Repeat(Trapped(), 30)]);
        await _monitor.UpdateAsync(Config(), Cancel);
        Assert.Equal(AlertSeverity.Warning, Assert.Single(await OpenAsync()).Severity);

        Record([.. Enumerable.Range(1, 4).Select(i => Trapped(address: $"192.0.2.{i}", country: null))]);
        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal(AlertSeverity.Critical, alert.Severity);
        Assert.StartsWith("5 addresses asked app.example.com for trap paths: 198.51.100.7 (DE) 30 times", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_trap_hit_with_trap_auto_block_on_blocks_at_once_for_the_ladders_first_step()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Trap], 60, 1000, [60, 1440], 30);
        Record(Trapped());

        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        var block = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Equal(("198.51.100.7", 1, Now + (60 * 60_000L), "Trap path on app.example.com", true), (block.Network, block.Offence, block.ExpiresAtUnixMs, block.Reason, block.Automatic));
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Equal(AttackKind.Trap, (await db.BlockHistory.SingleAsync(Cancel)).Kind);
    }

    [Fact]
    public async Task A_trap_hit_after_an_earlier_block_climbs_the_ladder()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Trap], 60, 1000, [60, 1440], 30);
        Record(Trapped());
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);
        await _blocks.UnblockAsync(Assert.Single(await _blocks.ListAsync(Cancel)).Id, forgive: false, Cancel);

        _clock.Advance(TimeSpan.FromMinutes(30));
        Record(Trapped(path: "/.git/config"));
        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        var again = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Equal((2, Now + (1440 * 60_000L)), (again.Offence, again.ExpiresAtUnixMs));
    }

    [Fact]
    public async Task A_trap_hit_is_not_blocked_unless_trap_is_chosen()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Scan, AttackKind.Shell], 60, 1000);
        Record(Trapped());

        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        Assert.Empty(await _blocks.ListAsync(Cancel));
        Assert.Single(await OpenAsync());
    }

    [Fact]
    public async Task Trap_hits_are_attack_events_of_their_own_kind_and_count_in_the_series()
    {
        Record(Trapped(), Trapped(address: "192.0.2.4"));
        await _monitor.FlushAsync(Cancel);

        var summary = await _monitor.ListAsync(new AttackQuery("app", Now - 3_600_000, Now + 1), Cancel);

        Assert.All(summary.Events, e =>
        {
            Assert.Equal(AttackKind.Trap, e.Kind);
            Assert.Equal(["/secret-admin/login"], e.SamplePaths);
        });
        Assert.Equal(2, summary.Series.Sum(point => point.Trap));
    }

    [Fact]
    public void Every_attack_kind_has_its_own_alert_kind()
    {
        var alerts = Enum.GetValues<AttackKind>().Select(AttackMonitor.AlertKindOf).ToList();

        Assert.Equal(alerts.Count, alerts.Distinct().Count());
        Assert.Equal(AlertKind.WebTrap, AttackMonitor.AlertKindOf(AttackKind.Trap));
        Assert.Equal(AlertKind.WebFirewall, AttackMonitor.AlertKindOf(AttackKind.Firewall));
    }

    private AttackHit Firewalled(string address = "198.51.100.7", string path = "/search", bool blocked = false, string? country = "DE") =>
        Hit(address: address, kind: AttackKind.Firewall, path: path, country: country, status: blocked ? 403 : 200) with
        {
            Rules = [new AttackRuleInfo(942100, "SQL Injection Attack Detected via libinjection", "Matched Data: s&sos found within ARGS:q: 1' OR '1'='1")],
            Blocked = blocked,
        };

    [Fact]
    public async Task A_detect_only_finding_opens_an_info_alert_that_says_it_was_let_through()
    {
        Record(Firewalled());

        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal((AlertKind.WebFirewall, "site:app", AlertSeverity.Info), (alert.Kind, alert.Resource, alert.Severity));
        Assert.Equal("198.51.100.7 (DE) tripped the firewall for requests on app.example.com once. Detect only let it through.", alert.Message);
    }

    [Fact]
    public async Task A_refused_request_makes_the_firewall_alert_a_warning_that_says_so()
    {
        Record(Firewalled(), Firewalled(address: "192.0.2.4", blocked: true, country: null));

        await _monitor.UpdateAsync(Config(), Cancel);

        var alert = Assert.Single(await OpenAsync());
        Assert.Equal(AlertSeverity.Warning, alert.Severity);
        Assert.Equal("2 addresses tripped the firewall for requests on app.example.com: 198.51.100.7 (DE) once, 192.0.2.4 once. It refused 1 of the requests.", alert.Message);
    }

    [Fact]
    public async Task Auto_block_with_firewall_chosen_takes_only_the_addresses_whose_requests_it_refused()
    {
        var autoBlock = new AutoBlockSettings(true, [AttackKind.Firewall], 60, 1000, [60, 1440], 30);
        Record(Firewalled(), Firewalled(address: "192.0.2.4", blocked: true));

        await _monitor.UpdateAsync(Config(autoBlock: autoBlock), Cancel);

        var block = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Equal(("192.0.2.4", "Firewall on app.example.com"), (block.Network, block.Reason));
    }

    [Fact]
    public async Task Firewall_findings_keep_their_rules_and_whether_they_were_refused()
    {
        Record(Firewalled(), Firewalled(path: "/login", blocked: true));
        await _monitor.FlushAsync(Cancel);

        var summary = await _monitor.ListAsync(new AttackQuery("app", Now - 3_600_000, Now + 1), Cancel);
        var details = await _monitor.GetAsync(Assert.Single(summary.Events).Id, Cancel);

        Assert.Equal(AttackKind.Firewall, details!.Event.Kind);
        Assert.Equal(1, summary.Series.Sum(point => point.Firewall));
        Assert.Equal([("/login", true), ("/search", false)], details.Requests.Select(r => (r.Path, r.Blocked == true)));
        Assert.All(details.Requests, r => Assert.Equal(942100, Assert.Single(r.Rules!).RuleId));
        Assert.Equal("Matched Data: s&sos found within ARGS:q: 1' OR '1'='1", details.Requests[0].Rules![0].Data);
    }

    [Fact]
    public async Task Old_attack_events_are_pruned()
    {
        Record(Hit(count: 20));
        await _monitor.FlushAsync(Cancel);
        _clock.Advance(TimeSpan.FromDays(31));

        Assert.Equal(1, await _monitor.PruneAsync(30, Cancel));
    }

    [Fact]
    public async Task An_event_keeps_its_newest_requests_and_tallies_its_answers_and_agents()
    {
        for (var i = 0; i < 30; i++)
        {
            Record(Hit(path: $"/probe-{i}", status: i % 10 == 0 ? 200 : 404, agent: $"agent-{i % 7}", method: i == 29 ? "POST" : "GET"));
            _clock.Advance(TimeSpan.FromSeconds(1));
        }

        await _monitor.FlushAsync(Cancel);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var row = await db.AttackEvents.SingleAsync(Cancel);
        var details = await _monitor.GetAsync(row.Id, Cancel);
        Assert.NotNull(details);
        Assert.Equal(AttackMonitor.KeptRequests, details.Requests.Length);
        Assert.Equal(("/probe-29", "POST", 404, "app.example.com", "agent-1"), (details.Requests[0].Path, details.Requests[0].Method, details.Requests[0].Status, details.Requests[0].Host, details.Requests[0].UserAgent));
        Assert.Equal("/probe-5", details.Requests[^1].Path);
        Assert.True(details.Requests[0].AtUnixMs > details.Requests[^1].AtUnixMs);
        Assert.Equal([("404", 27), ("200", 3)], details.Statuses.Select(t => (t.Value, t.Count)));
        Assert.Equal(30, details.Agents.Sum(t => t.Count));
        Assert.Equal(AttackMonitor.KeptAgents + 1, details.Agents.Length);
        Assert.Equal(AttackMonitor.Other, details.Agents[^1].Value);
        Assert.Equal(("agent-0", 5), (details.Agents[0].Value, details.Agents[0].Count));
    }

    [Fact]
    public async Task Status_codes_tallied_stay_bounded()
    {
        Record([.. Enumerable.Range(0, 40).Select(i => Hit(status: 400 + i))]);

        await _monitor.FlushAsync(Cancel);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var details = await _monitor.GetAsync((await db.AttackEvents.SingleAsync(Cancel)).Id, Cancel);
        Assert.Equal(AttackMonitor.KeptStatuses + 1, details!.Statuses.Length);
        Assert.Equal((AttackMonitor.Other, 40 - AttackMonitor.KeptStatuses), (details.Statuses[^1].Value, details.Statuses[^1].Count));
    }

    [Fact]
    public async Task Details_name_the_other_attacks_from_the_same_address_newest_first()
    {
        Record(Hit(count: 20));
        _clock.Advance(TimeSpan.FromMinutes(1));
        Record(Hit(kind: AttackKind.Injection, count: 5, path: "/?id=1' or 1=1"), Hit(address: "192.0.2.9", count: 20));
        _clock.Advance(TimeSpan.FromMinutes(1));
        Record(Hit(site: "blog", count: 20));
        await _monitor.FlushAsync(Cancel);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var scan = await db.AttackEvents.SingleAsync(e => e.SiteId == "app" && e.Kind == AttackKind.Scan && e.Address == "198.51.100.7", Cancel);
        var details = await _monitor.GetAsync(scan.Id, Cancel);

        Assert.Equal(scan.Id, details!.Event.Id);
        Assert.Equal([("blog", AttackKind.Scan), ("app", AttackKind.Injection)], details.Related.Select(e => (e.SiteId, e.Kind)));
        Assert.Null(await _monitor.GetAsync(scan.Id + 1000, Cancel));
    }

    [Fact]
    public async Task An_event_from_before_requests_were_kept_reads_with_none()
    {
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var row = new AttackEvent { SiteId = "app", Kind = AttackKind.Scan, Address = "198.51.100.7", FirstSeenAt = Now, LastSeenAt = Now, Count = 20, SamplePaths = "[\"/.env\"]" };
        db.AttackEvents.Add(row);
        await db.SaveChangesAsync(Cancel);

        var details = await _monitor.GetAsync(row.Id, Cancel);

        Assert.Equal(["/.env"], details!.Event.SamplePaths);
        Assert.Empty(details.Requests);
        Assert.Empty(details.Statuses);
        Assert.Empty(details.Agents);
    }
}

/// <summary>A logger that keeps what was written, to check a warning went out.</summary>
internal sealed class ListLogger<T> : ILogger<T>
{
    public List<string> Lines { get; } = [];

    public IDisposable? BeginScope<TState>(TState state)
        where TState : notnull => null;

    public bool IsEnabled(LogLevel logLevel) => true;

    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
        Lines.Add(formatter(state, exception));
}

/// <summary>The addresses apps are connected from, as a test sets them.</summary>
internal sealed class FixedAppAddresses : IAppAddresses
{
    public List<IpKey> Addresses { get; } = [];

    public Task<IReadOnlyList<IpKey>> CurrentAsync(CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<IpKey>>([.. Addresses]);

    public Task<IpKey?> OfAsync(Microsoft.AspNetCore.SignalR.HubCallerContext context, CancellationToken cancellationToken) =>
        Task.FromResult<IpKey?>(Addresses.Count > 0 ? Addresses[0] : null);
}
