using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Cloudflare;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>Looks at every part mail goes through, says what is wrong, and repairs what the server set up.</summary>
public sealed class DoctorTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<Dictionary<string, CheckDto>> LookAsync(CloudflareWorld world, bool repair = false)
    {
        var response = repair
            ? await world.Owner.PostAsync("/api/v1/admin/doctor/repair", null, Cancel)
            : await world.Owner.GetAsync("/api/v1/admin/doctor", Cancel);
        await CloudflareWorld.OkAsync(response);
        return (await response.Content.ReadFromJsonAsync<DoctorDto>(Cancel))!.Checks.ToDictionary(c => c.Domain is null ? c.Id : $"{c.Id}:{c.Domain}");
    }

    /// <summary>No test runs a real tunnel, so that one part is always down here.</summary>
    private static string[] Wrong(Dictionary<string, CheckDto> checks) =>
        [.. checks.Where(c => c.Value.State is "failed" or "warning" && c.Key != "tunnel").Select(c => c.Key).Order(StringComparer.Ordinal)];

    private static async Task<CloudflareWorld> HealthyAsync()
    {
        var world = await CloudflareWorld.StartAsync();
        await CloudflareWorld.OkAsync(await world.Owner.PutAsJsonAsync("/api/v1/admin/providers", new { kind = "resend", key = FakeSenders.ResendKey }, Cancel));
        await world.AddedAsync("example.com");
        return world;
    }

    private static async Task<CheckDto> RoundTripAsync(CloudflareWorld world)
    {
        var domain = await world.DomainAsync("example.com");
        var response = await world.Owner.PostAsync($"/api/v1/admin/doctor/round-trip/{domain.Id}", null, Cancel);
        await CloudflareWorld.OkAsync(response);
        return (await response.Content.ReadFromJsonAsync<CheckDto>(Cancel))!;
    }

    private static async Task<string> TestAddressAsync(CloudflareWorld world)
    {
        for (var i = 0; i < 200 && world.Factory.Senders.Sent.Count == 0; i++)
        {
            await Task.Delay(20, Cancel);
        }

        return Assert.Single(world.Factory.Senders.Sent).Body.GetProperty("to")[0].GetString()!;
    }

    /// <summary>A message out through the provider and back in through the Worker.</summary>
    [Fact]
    public async Task A_test_message_goes_all_the_way_round()
    {
        await using var world = await HealthyAsync();

        var trip = RoundTripAsync(world);
        var address = await TestAddressAsync(world);
        Assert.EndsWith("@example.com", address, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await world.IngestAsync(MailWorld.Message("other@x"), "runova-check-0000@example.com")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await world.IngestAsync(MailWorld.Message("test@x"), address)).StatusCode);

        var check = await trip;
        Assert.Equal(("ok", "example.com"), (check.State, check.Domain));
        Assert.Contains("Resend", check.Detail, StringComparison.Ordinal);
        // It is in no mailbox, and nobody can use its address a second time.
        Assert.Empty(world.Mail.Store.Names);
        Assert.Equal(HttpStatusCode.NotFound, (await world.IngestAsync(MailWorld.Message("test@x"), address)).StatusCode);
    }

    [Fact]
    public async Task A_test_message_that_stays_away_is_said()
    {
        await using var world = await HealthyAsync();

        var trip = RoundTripAsync(world);
        await TestAddressAsync(world);
        for (var i = 0; i < 100 && !trip.IsCompleted; i++)
        {
            world.Factory.Time.Advance(TimeSpan.FromSeconds(5));
            await Task.Delay(20, Cancel);
        }

        var check = await trip;
        Assert.Equal("failed", check.State);
        Assert.Contains("did not come back", check.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_test_message_the_provider_refuses_is_quoted()
    {
        await using var world = await HealthyAsync();
        world.Factory.Senders.Instead.Add(("POST /emails", () => FakeSenders.Json(HttpStatusCode.UnprocessableEntity, new { name = "validation_error", message = "Not today" })));

        Assert.Contains("Not today", (await RoundTripAsync(world)).Detail, StringComparison.Ordinal);
        Assert.Equal(HttpStatusCode.NotFound, (await world.Owner.PostAsync($"/api/v1/admin/doctor/round-trip/{Guid.NewGuid()}", null, Cancel)).StatusCode);
    }

    [Fact]
    public async Task A_key_that_was_taken_back_is_named()
    {
        await using var world = await HealthyAsync();
        world.Factory.Senders.BadKeys.Add(FakeSenders.ResendKey);

        var checks = await LookAsync(world);

        Assert.Equal(["provider.resend"], Wrong(checks));
        Assert.Equal("failed", checks["provider.resend"].State);
        Assert.DoesNotContain(FakeSenders.ResendKey, checks["provider.resend"].Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Sending_that_broke_is_found_and_repaired()
    {
        await using var world = await HealthyAsync();
        world.Fake.Zones[0].Records.RemoveAll(r => ((string)r["name"]!).Contains("_domainkey", StringComparison.Ordinal));
        world.Factory.Senders.Domains[0].Verified = false;

        var checks = await LookAsync(world);
        Assert.Equal(["sending:example.com"], Wrong(checks));
        Assert.True(checks["sending:example.com"].CanRepair);

        Assert.Empty(Wrong(await LookAsync(world, repair: true)));
        Assert.Contains("TXT resend._domainkey.example.com p=RESENDKEY", FakeCloudflare.Lines(world.Fake.Zones[0]));
    }

    [Fact]
    public async Task Without_a_sending_service_it_says_what_people_can_not_do()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");

        Assert.Equal(["provider", "sending:example.com"], Wrong(await LookAsync(world)));
    }

    [Fact]
    public async Task With_everything_right_nothing_is_wrong()
    {
        await using var world = await HealthyAsync();

        var checks = await LookAsync(world);

        Assert.Empty(Wrong(checks));
        Assert.Equal(["clock", "files", "provider.resend", "publicAddress", "receiving:example.com", "record", "sending:example.com", "token", "tunnel", "worker:example.com"], checks.Keys.Order(StringComparer.Ordinal));
        Assert.Equal("failed", checks["tunnel"].State);
        Assert.Contains("cloudflared", checks["tunnel"].Detail, StringComparison.Ordinal);
    }

    /// <summary>A new server has not failed at anything. It is only not set up.</summary>
    [Fact]
    public async Task Before_the_setup_it_only_says_what_is_next()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);

        var checks = await LookAsync(world);

        Assert.Equal("warning", checks["token"].State);
        Assert.DoesNotContain("publicAddress", checks.Keys);
        Assert.Equal("ok", checks["files"].State);
    }

    [Fact]
    public async Task A_dead_token_is_the_one_thing_named()
    {
        await using var world = await HealthyAsync();
        world.Fake.TokenWorks = false;

        var checks = await LookAsync(world);

        // What can only be seen with the token is not called broken.
        Assert.Equal(["token"], Wrong(checks));
        Assert.Equal("unknown", checks["record"].State);
        Assert.Equal("unknown", checks["worker:example.com"].State);
    }

    [Fact]
    public async Task A_missing_record_is_found_and_put_back()
    {
        await using var world = await HealthyAsync();
        var zone = world.Fake.Zones[0];
        zone.Records.RemoveAll(r => (string)r["type"]! == "CNAME");

        var checks = await LookAsync(world);
        Assert.Equal(["record"], Wrong(checks));
        Assert.True(checks["record"].CanRepair);

        Assert.Empty(Wrong(await LookAsync(world, repair: true)));
        Assert.Single(zone.Records, r => (string)r["type"]! == "CNAME");
    }

    [Fact]
    public async Task A_deleted_worker_is_found_and_goes_up_again()
    {
        await using var world = await HealthyAsync();
        world.Fake.Workers.Clear();

        Assert.Equal(["worker:example.com"], Wrong(await LookAsync(world)));

        Assert.Empty(Wrong(await LookAsync(world, repair: true)));
        Assert.Single(world.Fake.Workers);
    }

    /// <summary>A Worker with another address in it sends the mail to nowhere.</summary>
    [Fact]
    public async Task A_worker_somebody_changed_is_found_and_repaired()
    {
        await using var world = await HealthyAsync();
        var worker = world.Fake.Workers.Single().Value;
        worker.Metadata["bindings"]!.AsArray().Single(b => (string)b!["name"]! == "MAIL_URL")!["text"] = "https://old.example.com";

        Assert.Equal(["worker:example.com"], Wrong(await LookAsync(world)));
        Assert.Empty(Wrong(await LookAsync(world, repair: true)));
    }

    [Fact]
    public async Task Routing_turned_off_is_found_and_turned_on()
    {
        await using var world = await HealthyAsync();
        world.Fake.Zones[0].RoutingOn = false;

        var checks = await LookAsync(world);
        Assert.Equal(["receiving:example.com"], Wrong(checks));
        Assert.True(checks["receiving:example.com"].CanRepair);

        Assert.Empty(Wrong(await LookAsync(world, repair: true)));
        Assert.True(world.Fake.Zones[0].RoutingOn);
    }

    /// <summary>AC5 holds for the doctor too: what somebody else set up is theirs to decide about.</summary>
    [Fact]
    public async Task What_belongs_to_somebody_else_is_never_repaired_away()
    {
        await using var world = await HealthyAsync();
        var zone = world.Fake.Zones[0];
        zone.CatchAll = FakeCloudflare.CatchAllOf("forward", enabled: true, "me@elsewhere.example");

        var checks = await LookAsync(world, repair: true);

        Assert.Equal(["receiving:example.com"], Wrong(checks));
        Assert.False(checks["receiving:example.com"].CanRepair);
        Assert.Equal("forward", (string?)zone.CatchAll["actions"]![0]!["type"]);
    }

    /// <summary>Signatures are only good for five minutes, so a clock that is off stops all mail.</summary>
    [Theory]
    [InlineData(0, "ok")]
    [InlineData(2, "warning")]
    [InlineData(-6, "failed")]
    public async Task A_clock_that_is_off_is_found(int minutes, string state)
    {
        await using var world = await HealthyAsync();
        world.Fake.ClockAhead = TimeSpan.FromMinutes(minutes);

        Assert.Equal(state, (await LookAsync(world))["clock"].State);
    }

    [Fact]
    public async Task Another_server_on_the_address_is_noticed()
    {
        await using var world = await HealthyAsync();
        world.Factory.PublicSide = new Answering(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("Welcome to nginx!") });

        var checks = await LookAsync(world);

        Assert.Equal(["publicAddress"], Wrong(checks));
        Assert.Contains("another", checks["publicAddress"].Detail, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task An_address_that_does_not_answer_is_noticed()
    {
        await using var world = await HealthyAsync();
        world.Factory.PublicSide = new Answering(new HttpResponseMessage((HttpStatusCode)530));

        Assert.Equal(["publicAddress"], Wrong(await LookAsync(world)));
    }

    [Fact]
    public async Task Files_that_can_not_be_reached_are_noticed()
    {
        await using var world = await HealthyAsync();
        world.Mail.Store.Down = true;

        Assert.Equal(["files"], Wrong(await LookAsync(world)));
    }

    /// <summary>It answers anybody, so what it gives away must be worth nothing.</summary>
    [Fact]
    public async Task The_proof_can_not_be_used_as_a_signature()
    {
        await using var world = await HealthyAsync();
        using var app = world.Factory.App();

        Assert.Equal(HttpStatusCode.BadRequest, (await app.GetAsync(Ingest.CheckPath, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await app.GetAsync($"{Ingest.CheckPath}?question={new string('a', 65)}", Cancel)).StatusCode);
        var proof = await app.GetStringAsync($"{Ingest.CheckPath}?question=v1", Cancel);
        var secret = await world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
        Assert.NotEqual(Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), "v1"u8)), proof);
        Assert.Equal(Ingest.Proof(secret, "v1"), proof);
        Assert.NotEqual(proof, await app.GetStringAsync($"{Ingest.CheckPath}?question=v2", Cancel));
    }

    [Fact]
    public async Task Only_admins_look_and_only_the_owner_repairs()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var (user, _) = await world.Factory.SignedInAsync("user@example.com");
        var (admin, _) = await world.Factory.SignedInAsync("admin@example.com", MailRoles.Admin);

        Assert.Equal(HttpStatusCode.Forbidden, (await user.GetAsync("/api/v1/admin/doctor", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/v1/admin/doctor", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PostAsync("/api/v1/admin/doctor/repair", null, Cancel)).StatusCode);
    }

    private sealed class Answering(HttpResponseMessage answer) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) => Task.FromResult(answer);
    }
}
