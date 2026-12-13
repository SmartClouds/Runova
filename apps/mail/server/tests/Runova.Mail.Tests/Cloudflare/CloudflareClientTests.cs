using System.Net;
using System.Net.Http.Headers;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Time.Testing;
using Runova.Mail.Cloudflare;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

public sealed class CloudflareClientTests : IDisposable
{
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 12, 13, 9, 0, 0, TimeSpan.Zero)) { AutoAdvanceAmount = TimeSpan.FromSeconds(1) };
    private readonly FakeCloudflare _fake;
    private readonly HttpClient _http;

    public CloudflareClientTests()
    {
        _fake = new FakeCloudflare(_time);
        _http = new HttpClient(_fake);
    }

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private CloudflareClient Client(string token = FakeCloudflare.Token) => new(_http, token, _time);

    public void Dispose()
    {
        _http.Dispose();
        _fake.Dispose();
    }

    private async Task<CloudflareException> FailsAsync(Func<CloudflareClient, Task> call, string token = FakeCloudflare.Token)
    {
        // Waiting between tries goes by the fake clock, so it has to be moved along.
        var work = call(Client(token));
        while (!work.IsCompleted)
        {
            _time.Advance(TimeSpan.FromSeconds(5));
            await Task.Yield();
        }

        return await Assert.ThrowsAsync<CloudflareException>(() => work);
    }

    private async Task<T> WorksAsync<T>(Task<T> work)
    {
        while (!work.IsCompleted)
        {
            _time.Advance(TimeSpan.FromSeconds(5));
            await Task.Yield();
        }

        return await work;
    }

    [Fact]
    public async Task Every_page_is_read()
    {
        for (var i = 0; i < 120; i++)
        {
            _fake.AddZone($"site{i}.example");
        }

        var zones = await Client().ZonesAsync(Cancel);

        Assert.Equal(_fake.Zones.Select(z => z.Name), zones.Select(z => z.Name));
        Assert.Equal((FakeCloudflare.Account, "Test account"), (zones[0].Account.Id, zones[0].Account.Name));
    }

    [Fact]
    public async Task A_token_that_does_not_work_is_said_to_be_that()
    {
        var error = await FailsAsync(c => c.ZonesAsync(Cancel), token: "another-token-0123456789");

        Assert.Equal(CloudflareFault.BadToken, error.Fault);
        Assert.DoesNotContain("another-token", error.ToString(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("")]
    [InlineData("short")]
    [InlineData("a token with spaces in it, quite long")]
    [InlineData("token-with-a-line\r\nbreak-0123456789")]
    public async Task What_can_not_be_a_token_is_never_sent(string token)
    {
        Assert.Equal(CloudflareFault.BadToken, (await FailsAsync(c => c.ZonesAsync(Cancel), token)).Fault);
        Assert.Empty(_fake.Requests);
    }

    /// <summary>The words name the right by what Cloudflare's own page calls it.</summary>
    [Fact]
    public async Task A_missing_right_is_named()
    {
        var zone = _fake.AddZone("example.com");
        _fake.Forbidden.Add("dns_records");

        var error = await FailsAsync(c => c.RecordsAsync(zone.Id, "example.com", "MX", Cancel));

        Assert.Equal(CloudflareFault.MissingRight, error.Fault);
        Assert.Contains("Zone > DNS > Edit", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task What_is_not_there_is_its_own_fault() =>
        Assert.Equal(CloudflareFault.NotFound, (await FailsAsync(c => c.RoutingAsync("0123", Cancel))).Fault);

    [Fact]
    public async Task Cloudflares_own_words_are_passed_on_without_what_could_hurt()
    {
        _fake.AddZone("example.com");
        _fake.Next.Enqueue(FakeCloudflare.Error(HttpStatusCode.BadRequest, 4711, "No\n\u001b[31m way " + new string('x', 5_000)));

        var error = await FailsAsync(c => c.ZonesAsync(Cancel));

        Assert.Equal(CloudflareFault.Refused, error.Fault);
        Assert.Contains("4711", error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(error.Message, char.IsControl);
        Assert.True(error.Message.Length < 500);
    }

    [Theory]
    [InlineData(HttpStatusCode.InternalServerError)]
    [InlineData(HttpStatusCode.BadGateway)]
    [InlineData(HttpStatusCode.TooManyRequests)]
    [InlineData(null)]
    public async Task A_hiccup_is_tried_again(HttpStatusCode? status)
    {
        _fake.AddZone("example.com");
        for (var i = 0; i < 2; i++)
        {
            _fake.Next.Enqueue(status is { } code ? new HttpResponseMessage(code) { Content = new StringContent("<html>oops") } : null);
        }

        Assert.Single(await WorksAsync(Client().ZonesAsync(Cancel)));
        Assert.Equal(3, _fake.Requests.Count);
    }

    [Fact]
    public async Task It_gives_up_in_the_end_and_says_so()
    {
        for (var i = 0; i < 10; i++)
        {
            _fake.Next.Enqueue(null);
        }

        Assert.Equal(CloudflareFault.Unreachable, (await FailsAsync(c => c.ZonesAsync(Cancel))).Fault);
        Assert.Equal(4, _fake.Requests.Count);
    }

    /// <summary>Making something twice is worse than saying it did not work. Cloudflare counted a 429 as not done.</summary>
    [Fact]
    public async Task What_makes_something_is_only_tried_again_when_it_surely_was_not_done()
    {
        var zone = _fake.AddZone("example.com");
        var record = new CloudflareRecord { Type = "TXT", Name = "example.com", Content = "hello" };
        _fake.Next.Enqueue(null);

        await FailsAsync(c => c.AddRecordAsync(zone.Id, record, Cancel));
        Assert.Single(_fake.Requests);

        _fake.Next.Enqueue(new HttpResponseMessage(HttpStatusCode.TooManyRequests));
        await WorksAsync(Client().AddRecordAsync(zone.Id, record, Cancel));
        Assert.Single(zone.Records);
    }

    [Fact]
    public async Task It_waits_as_long_as_it_is_told_but_not_for_an_hour()
    {
        var busy = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
        busy.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromHours(1));
        _fake.Next.Enqueue(busy);

        Assert.Equal(CloudflareFault.Busy, (await FailsAsync(c => c.ZonesAsync(Cancel))).Fault);
        Assert.Single(_fake.Requests);
    }

    [Fact]
    public async Task Records_are_found_by_name_and_type_made_changed_and_removed()
    {
        var zone = _fake.AddZone("example.com");
        _fake.AddRecord(zone, "TXT", "example.com", "\"v=spf1 -all\"");
        _fake.AddRecord(zone, "TXT", "other.example.com", "hello");
        _fake.AddRecord(zone, "MX", "example.com", "mx.example.net", 10);

        var text = Assert.Single(await Client().RecordsAsync(zone.Id, "example.com", "TXT", Cancel));
        // Cloudflare gives some TXT records back in the quotes of a zone file.
        Assert.Equal("v=spf1 -all", text.Content);
        var mx = Assert.Single(await Client().RecordsAsync(zone.Id, "example.com", "MX", Cancel));
        Assert.Equal(10, mx.Priority);

        await Client().ChangeRecordAsync(zone.Id, text.Id, "v=spf1 ~all", Cancel);
        await Client().RemoveRecordAsync(zone.Id, mx.Id, Cancel);
        // Gone already is what removing wants.
        await Client().RemoveRecordAsync(zone.Id, mx.Id, Cancel);
        Assert.Equal(["TXT example.com v=spf1 ~all", "TXT other.example.com hello"], FakeCloudflare.Lines(zone));
    }

    [Fact]
    public async Task The_catch_all_goes_back_exactly_as_it_was()
    {
        var zone = _fake.AddZone("example.com");
        _fake.Workers[(FakeCloudflare.Account, "w")] = new FakeCloudflare.Worker(string.Empty, []);
        zone.CatchAll = FakeCloudflare.CatchAllOf("forward", enabled: true, "me@elsewhere.example");
        var before = zone.CatchAll.DeepClone();

        var rule = await Client().CatchAllAsync(zone.Id, Cancel);
        await Client().SetCatchAllAsync(zone.Id, RoutingRule.ToWorker("w"), Cancel);
        Assert.Equal("w", (await Client().CatchAllAsync(zone.Id, Cancel)).Worker);
        await Client().SetCatchAllAsync(zone.Id, rule, Cancel);

        Assert.True(JsonNode.DeepEquals(before["actions"], zone.CatchAll["actions"]));
        Assert.True(zone.CatchAll["enabled"]!.GetValue<bool>());
    }

    [Fact]
    public async Task Rules_of_single_addresses_are_listed_without_the_catch_all()
    {
        var zone = _fake.AddZone("example.com");
        zone.Rules.Add(FakeCloudflare.RuleOf("r1", "info@example.com", "me@elsewhere.example"));

        var rule = Assert.Single(await Client().RulesAsync(zone.Id, Cancel));
        Assert.Equal(["info@example.com"], rule.Addresses);

        await Client().SetRuleAsync(zone.Id, rule with { Enabled = false }, Cancel);
        Assert.False(zone.Rules[0]["enabled"]!.GetValue<bool>());
        Assert.Equal("info@example.com", (string?)zone.Rules[0]["matchers"]![0]!["value"]);
        Assert.Equal("me@elsewhere.example", (string?)zone.Rules[0]["actions"]![0]!["value"]![0]);
    }

    /// <summary>The doctor compares it with this server's clock: signatures stop working when they are far apart.</summary>
    [Fact]
    public async Task It_remembers_cloudflares_clock()
    {
        _fake.ClockAhead = TimeSpan.FromMinutes(10);
        var client = Client();
        Assert.Null(client.ClockAhead);

        await client.ZonesAsync(Cancel);

        Assert.InRange(client.ClockAhead!.Value, TimeSpan.FromMinutes(9.5), TimeSpan.FromMinutes(10.5));
    }

    /// <summary>What comes back from here may be removed. Cloudflare answering with too much must not cost a record.</summary>
    [Fact]
    public async Task Only_the_records_that_were_asked_for_come_back()
    {
        var zone = _fake.AddZone("example.com");
        _fake.Next.Enqueue(new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("""
                {"success":true,"errors":[],"messages":[],"result_info":{"page":1,"per_page":50,"count":3,"total_count":3,"total_pages":1},"result":[
                  {"id":"1","type":"MX","name":"example.com","content":"mx.example.net"},
                  {"id":"2","type":"MX","name":"sub.example.com","content":"mx.example.net"},
                  {"id":"3","type":"TXT","name":"example.com","content":"hello"}]}
                """),
        });

        var records = await Client().RecordsAsync(zone.Id, "example.com", "MX", Cancel);

        Assert.Equal("1", Assert.Single(records).Id);
    }
}
