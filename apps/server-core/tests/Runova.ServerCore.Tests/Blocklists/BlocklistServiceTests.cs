using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Blocklists;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>
/// T039: turning a source on downloads it and has nginx refuse what the filter lets through, from
/// lists.conf alone, so blocks by hand and auto-blocks stay as they are. A failing download keeps
/// the last good list and raises a Warning alert that resolves once it works again. AbuseIPDB's
/// key is kept sealed and never shows up in what the app is sent or in the logs.
/// </summary>
public sealed class BlocklistServiceTests : IAsyncLifetime
{
    private const string Key = "c0ffee0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567";

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_796_800_000_000));

    private readonly NginxKit _kit = new();

    private readonly FakeListServer _server;

    private readonly FakeApps _apps = new();

    private readonly LogRecorder _logs = new();

    private readonly EphemeralDataProtectionProvider _protection = new();

    private TestDatabase _database = null!;

    private AlertCenter _alerts = null!;

    private BlocklistService _service = null!;

    public BlocklistServiceTests() => _server = new FakeListServer(Serve);

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>What each feed answers, by feed id; a missing one is a 404.</summary>
    private Dictionary<string, Func<HttpRequestMessage, HttpResponseMessage>> Feeds { get; } = new(StringComparer.Ordinal)
    {
        ["firehol-level1"] = _ => Text(Fixtures.Read("blocklists/firehol_level1.netset"), "\"fh-1\""),
        ["spamhaus-drop-v4"] = _ => Text(Fixtures.Read("blocklists/spamhaus-drop_v4.json"), null),
        ["spamhaus-drop-v6"] = _ => Text(Fixtures.Read("blocklists/spamhaus-drop_v6.json"), null),
        ["abuseipdb"] = _ => Text(Fixtures.Read("blocklists/abuseipdb-blacklist.txt"), null),
    };

    private string ListsFileText => _kit.Machine.Text(_kit.Layout.ListsFile)!;

    private string BlockedFileText => _kit.Machine.Text(_kit.Layout.BlockListFile)!;

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        await _kit.SetUpAsync();
        _alerts = new AlertCenter(_database.Contexts, _clock, new Redactor(), NullLogger<AlertCenter>.Instance);
        var options = BlocklistOptions.Default with { BaseUrl = "https://lists.test/" };
        _service = new BlocklistService(
            _database.Contexts,
            new BlocklistFetcher(new FakeHttpClients(_server), options),
            new ListsFile(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<ListsFile>.Instance),
            _protection,
            _alerts,
            _apps,
            _clock,
            options,
            _logs.Logger<BlocklistService>());
    }

    public async ValueTask DisposeAsync()
    {
        _service.Dispose();
        _kit.Dispose();
        await _database.DisposeAsync();
    }

    private static HttpResponseMessage Text(string body, string? etag)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "text/plain") };
        if (etag is not null)
        {
            response.Headers.ETag = new EntityTagHeaderValue(etag);
        }

        return response;
    }

    private HttpResponseMessage Serve(HttpRequestMessage request)
    {
        var id = request.RequestUri!.AbsolutePath.TrimStart('/');
        return Feeds.TryGetValue(id, out var answer) ? answer(request) : new HttpResponseMessage(HttpStatusCode.NotFound);
    }

    private async Task<BlocklistSourceInfo> SourceAsync(string id) => (await _service.ListAsync(Cancel)).Sources.Single(s => s.Id == id);

    private async Task<BlocklistsResult> EnableAsync(string id)
    {
        var result = await _service.EnableAsync(id, "olivia", Cancel);
        Assert.Empty(result.Problems);
        return result;
    }

    [Fact]
    public async Task Every_source_starts_off_and_nginx_is_given_nothing()
    {
        var info = await _service.ListAsync(Cancel);

        Assert.Equal(["spamhaus-drop", "firehol-level1", "abuseipdb"], info.Sources.Select(s => s.Id));
        Assert.All(info.Sources, source => Assert.Equal((false, BlocklistState.Off, 0), (source.Enabled, source.State, source.InUse)));
        Assert.True(info.NginxReadsLists);
        Assert.Equal(0, info.InUse);
        Assert.Equal((long)TimeSpan.FromDays(1).TotalMilliseconds, info.RefreshEveryMs);
        Assert.Equal(ListsFile.Render([]), ListsFileText);
        Assert.Empty(_server.Requests);
        var abuse = info.Sources.Single(s => s.Id == "abuseipdb");
        Assert.Equal((true, false, "https://www.abuseipdb.com/legal"), (abuse.NeedsKey, abuse.HasKey, abuse.Terms));
    }

    [Fact]
    public async Task Turning_a_source_on_downloads_it_and_nginx_refuses_what_the_filter_lets_through()
    {
        var result = await EnableAsync("firehol-level1");

        var firehol = result.Blocklists.Sources.Single(s => s.Id == "firehol-level1");
        Assert.Equal((true, BlocklistState.Ok, 37, 29, "olivia"), (firehol.Enabled, firehol.State, firehol.Entries, firehol.InUse, firehol.EnabledBy));
        Assert.Equal([new BlocklistDropCount(BlocklistDrop.TooWide, 1), new BlocklistDropCount(BlocklistDrop.Reserved, 7)], firehol.LeftOut);
        Assert.Equal(_clock.GetUtcNow().ToUnixTimeMilliseconds(), firehol.UpdatedAtUnixMs);
        Assert.Equal(29, result.Blocklists.InUse);
        Assert.Contains("1.10.16.0/20 1;\n", ListsFileText, StringComparison.Ordinal);
        Assert.Contains("50.16.16.211 1;\n", ListsFileText, StringComparison.Ordinal);
        Assert.DoesNotContain("10.0.0.0/8", ListsFileText, StringComparison.Ordinal);
        Assert.DoesNotContain("224.0.0.0/3", ListsFileText, StringComparison.Ordinal);
        Assert.DoesNotContain("0.0.0.0/8", ListsFileText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Spamhaus_reads_both_of_its_feeds()
    {
        var result = await EnableAsync("spamhaus-drop");

        var spamhaus = result.Blocklists.Sources.Single(s => s.Id == "spamhaus-drop");
        Assert.Equal((18, 18), (spamhaus.Entries, spamhaus.InUse));
        Assert.Contains("2001:678:254::/48 1;\n", ListsFileText, StringComparison.Ordinal);
        Assert.Equal(["https://lists.test/spamhaus-drop-v4", "https://lists.test/spamhaus-drop-v6"], _server.Requests.Select(r => r.Url).Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task A_network_two_lists_hold_is_written_once_and_counted_for_both()
    {
        await EnableAsync("spamhaus-drop");
        var result = await EnableAsync("firehol-level1");

        Assert.Equal(1, ListsFileText.Split('\n').Count(line => line == "1.10.16.0/20 1;"));
        Assert.Equal(18 + 29 - 9, result.Blocklists.InUse);
    }

    [Fact]
    public async Task A_lists_update_leaves_blocks_by_hand_and_auto_blocks_exactly_as_they_were()
    {
        using var blocks = new AddressBlocks(_database.Contexts, new BlockList(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<BlockList>.Instance), _clock, NullLogger<AddressBlocks>.Instance);
        await blocks.BlockAsync(new BlockAddressRequest("192.0.2.0/24", "By hand", 0), "olivia", null, Cancel);
        await blocks.AutoBlockAsync(
            [new AutoBlockCandidate(IpKey.FromAddress(IPAddress.Parse("198.51.100.7")), AttackKind.Scan, "app", "app.example.com")],
            new AutoBlockSettings(true, [AttackKind.Scan], 60, 100),
            [],
            Cancel);
        var blocked = BlockedFileText;
        Assert.Contains("198.51.100.7 1;", blocked, StringComparison.Ordinal);

        await EnableAsync("firehol-level1");
        await _service.RefreshAsync(Cancel);
        await _service.DisableAsync("firehol-level1", Cancel);

        Assert.Equal(blocked, BlockedFileText);
        Assert.Equal(2, (await blocks.ListAsync(Cancel)).Length);
    }

    [Fact]
    public async Task A_list_that_has_not_changed_costs_a_304_and_keeps_its_entries()
    {
        await EnableAsync("firehol-level1");
        Feeds["firehol-level1"] = request => request.Headers.IfNoneMatch.Any(tag => tag.Tag == "\"fh-1\"")
            ? new HttpResponseMessage(HttpStatusCode.NotModified)
            : Text("5.5.5.5\n", null);
        _clock.Advance(TimeSpan.FromHours(2));

        await _service.RefreshAsync(Cancel);

        var firehol = await SourceAsync("firehol-level1");
        Assert.Equal((BlocklistState.Ok, 37, 29), (firehol.State, firehol.Entries, firehol.InUse));
        Assert.Equal(_clock.GetUtcNow().ToUnixTimeMilliseconds(), firehol.CheckedAtUnixMs);
        Assert.Equal("\"fh-1\"", _server.Requests[^1].IfNoneMatch);
        Assert.Contains("1.10.16.0/20 1;\n", ListsFileText, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_failing_source_keeps_its_last_good_list_and_raises_a_warning_that_resolves_when_it_works_again()
    {
        await EnableAsync("firehol-level1");
        var before = ListsFileText;
        Feeds["firehol-level1"] = _ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        _clock.Advance(TimeSpan.FromHours(2));

        await _service.RefreshAsync(Cancel);

        var firehol = await SourceAsync("firehol-level1");
        Assert.Equal((BlocklistState.Failing, 37, 29), (firehol.State, firehol.Entries, firehol.InUse));
        Assert.Contains("HTTP 503", firehol.Error, StringComparison.Ordinal);
        Assert.Equal(_clock.GetUtcNow().ToUnixTimeMilliseconds(), firehol.FailingSinceUnixMs);
        Assert.Equal(before, ListsFileText);
        var alert = Assert.Single(await _alerts.OpenAsync(AlertKind.BlocklistFetchFailed, Cancel));
        Assert.Equal((AlertSeverity.Warning, "blocklist:firehol-level1"), (alert.Severity, alert.Resource));
        Assert.Contains("FireHOL level 1", alert.Message, StringComparison.Ordinal);
        Assert.Contains("HTTP 503", alert.Message, StringComparison.Ordinal);

        Feeds["firehol-level1"] = _ => Text("5.42.92.0/24\n", "\"fh-2\"");
        _clock.Advance(TimeSpan.FromHours(2));
        await _service.RefreshAsync(Cancel);

        firehol = await SourceAsync("firehol-level1");
        Assert.Equal((BlocklistState.Ok, 1, null, null), (firehol.State, firehol.InUse, firehol.Error, firehol.FailingSinceUnixMs));
        Assert.Empty(await _alerts.OpenAsync(AlertKind.BlocklistFetchFailed, Cancel));
        Assert.Equal(ListsFile.Render(["5.42.92.0/24"]), ListsFileText);
    }

    [Fact]
    public async Task A_list_whose_format_changed_keeps_the_last_good_one()
    {
        await EnableAsync("firehol-level1");
        Feeds["firehol-level1"] = _ => Text("<!DOCTYPE html>\n<html><body>Moved</body></html>\n", "\"fh-html\"");
        _clock.Advance(TimeSpan.FromHours(2));

        await _service.RefreshAsync(Cancel);

        var firehol = await SourceAsync("firehol-level1");
        Assert.Equal((BlocklistState.Failing, 29), (firehol.State, firehol.InUse));
        Assert.Contains("format", firehol.Error, StringComparison.Ordinal);
        Assert.Single(await _alerts.OpenAsync(AlertKind.BlocklistFetchFailed, Cancel));

        // The broken copy's ETag is not kept, so the next try asks for the whole list again.
        await _service.RefreshAsync(Cancel);
        Assert.Equal("\"fh-1\"", _server.Requests[^1].IfNoneMatch);
    }

    [Fact]
    public async Task The_tick_downloads_a_list_once_a_day_and_a_failed_one_again_after_an_hour()
    {
        await EnableAsync("firehol-level1");
        var asked = _server.Requests.Count;

        _clock.Advance(TimeSpan.FromHours(23));
        await _service.TickAsync(Cancel);
        Assert.Equal(asked, _server.Requests.Count);

        _clock.Advance(TimeSpan.FromHours(1));
        Feeds["firehol-level1"] = _ => new HttpResponseMessage(HttpStatusCode.InternalServerError);
        await _service.TickAsync(Cancel);
        Assert.Equal(asked + 1, _server.Requests.Count);

        _clock.Advance(TimeSpan.FromMinutes(30));
        await _service.TickAsync(Cancel);
        Assert.Equal(asked + 1, _server.Requests.Count);

        _clock.Advance(TimeSpan.FromMinutes(30));
        await _service.TickAsync(Cancel);
        Assert.Equal(asked + 2, _server.Requests.Count);
    }

    [Fact]
    public async Task The_tick_picks_up_a_new_allowlist_entry_and_an_app_connected_from_a_listed_address()
    {
        await EnableAsync("firehol-level1");
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            var setting = await db.TrafficSettings.FirstOrDefaultAsync(s => s.Id == TrafficSetting.SingletonId, Cancel);
            if (setting is null)
            {
                setting = new TrafficSetting();
                db.TrafficSettings.Add(setting);
            }

            setting.Allowlist = "[\"1.10.16.0/20\"]";
            await db.SaveChangesAsync(Cancel);
        }

        _apps.Addresses = [IpKey.FromAddress(IPAddress.Parse("1.19.4.5"))];

        await _service.TickAsync(Cancel);

        Assert.DoesNotContain("1.10.16.0/20", ListsFileText, StringComparison.Ordinal);
        Assert.DoesNotContain("1.19.0.0/16", ListsFileText, StringComparison.Ordinal);
        var firehol = await SourceAsync("firehol-level1");
        Assert.Equal(27, firehol.InUse);
        Assert.Contains(new BlocklistDropCount(BlocklistDrop.Allowlisted, 1), firehol.LeftOut);
        Assert.Contains(new BlocklistDropCount(BlocklistDrop.AppAddress, 1), firehol.LeftOut);
    }

    [Fact]
    public async Task Cloudflares_ranges_are_kept_out_even_when_a_list_holds_them()
    {
        Feeds["firehol-level1"] = _ => Text("104.16.0.0/13\n173.245.48.0/20\n5.42.92.0/24\n", null);

        await EnableAsync("firehol-level1");

        Assert.Equal(ListsFile.Render(["5.42.92.0/24"]), ListsFileText);
        Assert.Contains(new BlocklistDropCount(BlocklistDrop.Cloudflare, 2), (await SourceAsync("firehol-level1")).LeftOut);
    }

    [Fact]
    public async Task Turning_a_source_off_takes_its_entries_out_of_nginx_at_once()
    {
        await EnableAsync("firehol-level1");
        Feeds["firehol-level1"] = _ => new HttpResponseMessage(HttpStatusCode.InternalServerError);
        await _service.RefreshAsync(Cancel);

        var result = await _service.DisableAsync("firehol-level1", Cancel);

        Assert.Empty(result.Problems);
        var firehol = result.Blocklists.Sources.Single(s => s.Id == "firehol-level1");
        Assert.Equal((false, BlocklistState.Off, 0, 0, null), (firehol.Enabled, firehol.State, firehol.Entries, firehol.InUse, firehol.Error));
        Assert.Equal(ListsFile.Render([]), ListsFileText);
        Assert.Empty(await _alerts.OpenAsync(AlertKind.BlocklistFetchFailed, Cancel));
    }

    [Fact]
    public async Task When_nginx_refuses_the_lists_the_old_ones_stay_and_the_reason_is_shown()
    {
        await EnableAsync("spamhaus-drop");
        var before = ListsFileText;
        _kit.Machine.TestFailure = machine => machine.Text(_kit.Layout.ListsFile)!.Contains("50.16.16.211", StringComparison.Ordinal)
            ? "nginx: [emerg] could not build geo in /etc/nginx/runova/lists.conf"
            : null;

        var result = await _service.EnableAsync("firehol-level1", "olivia", Cancel);

        Assert.Equal(before, ListsFileText);
        Assert.Contains("could not build geo", result.Blocklists.NginxError, StringComparison.Ordinal);
        Assert.True(_kit.Machine.Running);
    }

    [Fact]
    public async Task Unknown_sources_are_refused()
    {
        Assert.NotEmpty((await _service.EnableAsync("../etc/passwd", "olivia", Cancel)).Problems);
        Assert.NotEmpty((await _service.DisableAsync("nope", Cancel)).Problems);
        Assert.NotEmpty((await _service.SaveKeyAsync("firehol-level1", Key, Cancel)).Problems);
    }

    [Fact]
    public async Task A_source_that_needs_a_key_cannot_be_turned_on_without_one()
    {
        var result = await _service.EnableAsync("abuseipdb", "olivia", Cancel);

        Assert.Contains("key", Assert.Single(result.Problems), StringComparison.OrdinalIgnoreCase);
        Assert.False((await SourceAsync("abuseipdb")).Enabled);
        Assert.Empty(_server.Requests);
    }

    [Fact]
    public async Task The_abuseipdb_key_is_sealed_sent_in_its_header_and_never_appears_in_a_dto_or_a_log()
    {
        var saved = await _service.SaveKeyAsync("abuseipdb", " " + Key + " ", Cancel);
        var enabled = await _service.EnableAsync("abuseipdb", "olivia", Cancel);
        Feeds["abuseipdb"] = _ => new HttpResponseMessage(HttpStatusCode.Unauthorized) { Content = new StringContent($"bad key {Key}") };
        _clock.Advance(TimeSpan.FromHours(2));
        await _service.RefreshAsync(Cancel);
        var check = await _service.CheckAsync("185.220.101.4", Cancel);
        var list = await _service.ListAsync(Cancel);

        Assert.Empty(saved.Problems);
        Assert.Empty(enabled.Problems);
        Assert.True(list.Sources.Single(s => s.Id == "abuseipdb").HasKey);
        Assert.Contains($"Key: {Key}", _server.Requests[0].Headers);
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            var row = await db.BlocklistSources.SingleAsync(s => s.Id == "abuseipdb", Cancel);
            Assert.NotNull(row.ProtectedKey);
            Assert.DoesNotContain(Key, row.ProtectedKey, StringComparison.Ordinal);
            Assert.Equal(Key, _protection.CreateProtector(Compatibility.FrozenIdentifiers.BlocklistKeyPurpose).Unprotect(row.ProtectedKey));
        }

        foreach (var sent in new object[] { saved, enabled, check, list })
        {
            Assert.DoesNotContain(Key, JsonSerializer.Serialize(sent, CoreJson.Options), StringComparison.Ordinal);
        }

        Assert.DoesNotContain(Key, new SaveBlocklistKeyRequest("abuseipdb", Key).ToString(), StringComparison.Ordinal);
        Assert.NotEmpty(_logs.Lines);
        Assert.All(_logs.Lines, line => Assert.DoesNotContain(Key, line, StringComparison.Ordinal));
        Assert.All(await _alerts.ListAsync(new AlertQuery(IncludeResolved: true), Cancel), alert => Assert.DoesNotContain(Key, alert.Message, StringComparison.Ordinal));
    }

    [Theory]
    [InlineData("abc\r\nX-Evil: 1")]
    [InlineData("key with spaces")]
    [InlineData("'; DROP TABLE BlocklistSources; --")]
    public async Task A_key_that_is_not_one_is_refused(string key)
    {
        var result = await _service.SaveKeyAsync("abuseipdb", key, Cancel);

        Assert.NotEmpty(result.Problems);
        Assert.False((await SourceAsync("abuseipdb")).HasKey);
    }

    [Fact]
    public async Task Removing_the_key_turns_the_source_off()
    {
        await _service.SaveKeyAsync("abuseipdb", Key, Cancel);
        await EnableAsync("abuseipdb");
        Assert.Contains("185.220.101.4 1;", ListsFileText, StringComparison.Ordinal);

        var result = await _service.SaveKeyAsync("abuseipdb", "", Cancel);

        var abuse = result.Blocklists.Sources.Single(s => s.Id == "abuseipdb");
        Assert.Equal((false, false), (abuse.Enabled, abuse.HasKey));
        Assert.Equal(ListsFile.Render([]), ListsFileText);
    }

    [Fact]
    public async Task Checking_an_address_names_the_lists_that_hold_it_and_whether_nginx_uses_them()
    {
        await EnableAsync("spamhaus-drop");
        await EnableAsync("firehol-level1");

        var held = await _service.CheckAsync(" 1.10.16.7 ", Cancel);
        var reserved = await _service.CheckAsync("10.1.2.3", Cancel);
        var none = await _service.CheckAsync("8.8.8.8", Cancel);
        var v6 = await _service.CheckAsync("2001:678:254::1", Cancel);

        Assert.Equal("1.10.16.7", held.Address);
        Assert.Equal(
            [new BlocklistMatch("spamhaus-drop", "Spamhaus DROP", "1.10.16.0/20", true, null), new BlocklistMatch("firehol-level1", "FireHOL level 1", "1.10.16.0/20", true, null)],
            held.Matches);
        Assert.Equal([new BlocklistMatch("firehol-level1", "FireHOL level 1", "10.0.0.0/8", false, BlocklistDrop.Reserved)], reserved.Matches);
        Assert.Empty(none.Matches);
        Assert.Empty(none.Problems);
        Assert.Equal("2001:678:254::/48", Assert.Single(v6.Matches).Network);
    }

    [Theory]
    [InlineData("")]
    [InlineData("not an address")]
    [InlineData("1.10.16.0/20")]
    [InlineData("'; DROP TABLE BlocklistFeeds; --")]
    [InlineData("' OR '1'='1")]
    [InlineData("%")]
    public async Task Checking_something_that_is_not_an_address_says_so(string text)
    {
        await EnableAsync("firehol-level1");

        var check = await _service.CheckAsync(text, Cancel);

        Assert.NotEmpty(check.Problems);
        Assert.Empty(check.Matches);
        Assert.Equal(37, (await SourceAsync("firehol-level1")).Entries);
    }

    [Fact]
    public async Task A_source_turned_off_is_not_checked_and_its_stored_copy_is_gone()
    {
        await EnableAsync("firehol-level1");
        await _service.DisableAsync("firehol-level1", Cancel);

        Assert.Empty((await _service.CheckAsync("1.10.16.7", Cancel)).Matches);
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Empty(await db.BlocklistFeeds.ToListAsync(Cancel));
    }

    [Fact]
    public async Task A_release_from_before_the_lists_is_reported_until_the_next_apply()
    {
        var current = await _kit.Control.CurrentReleaseAsync(_kit.Layout, Cancel);
        var path = $"{_kit.Layout.ReleaseDirectory(current!.Value)}/{Runova.ServerCore.Nginx.NginxRenderer.HttpFile}";
        _kit.Machine.WriteText(path, _kit.Machine.Text(path)!.Replace($"    include {_kit.Layout.ListsFile};\n", string.Empty, StringComparison.Ordinal));

        Assert.False((await _service.ListAsync(Cancel)).NginxReadsLists);
    }

    private sealed class FakeApps : IAppAddresses
    {
        public IReadOnlyList<IpKey> Addresses { get; set; } = [];

        public Task<IpKey?> OfAsync(Microsoft.AspNetCore.SignalR.HubCallerContext context, CancellationToken cancellationToken) => Task.FromResult<IpKey?>(null);

        public Task<IReadOnlyList<IpKey>> CurrentAsync(CancellationToken cancellationToken) => Task.FromResult(Addresses);
    }

    /// <summary>Every line logged, formatted, with its exception, so a test can look for a secret in it.</summary>
    private sealed class LogRecorder
    {
        private readonly ConcurrentQueue<string> _lines = new();

        public IReadOnlyList<string> Lines => [.. _lines];

        public ILogger<T> Logger<T>() => new Recorder<T>(_lines);

        private sealed class Recorder<T>(ConcurrentQueue<string> lines) : ILogger<T>
        {
            public IDisposable? BeginScope<TState>(TState state)
                where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
                lines.Enqueue($"{logLevel} {formatter(state, exception)} {exception} {state}");
        }
    }
}
