using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>The token, and the server's own address behind a tunnel.</summary>
public sealed class ConnectionTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> PutTokenAsync(HttpClient client, string token = FakeCloudflare.Token) =>
        client.PutAsJsonAsync("/api/v1/admin/cloudflare/token", new { token }, Cancel);

    [Fact]
    public async Task Before_anything_it_says_what_the_token_needs()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);

        var status = await world.StatusAsync();

        Assert.False(status.Connected);
        Assert.Null(status.Address);
        Assert.Contains(status.Rights, right => right.Label == "Zone > DNS > Edit");
        Assert.StartsWith("https://dash.cloudflare.com/profile/api-tokens?", status.TokenPage, StringComparison.Ordinal);
        Assert.Equal("cloudflare-not-connected", await (await world.AddAsync("example.com")).ProblemAsync());
    }

    /// <summary>AC3.</summary>
    [Fact]
    public async Task A_token_is_checked_kept_sealed_and_never_given_back()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        world.Fake.AddZone("example.com");

        var answer = await PutTokenAsync(world.Owner);

        await CloudflareWorld.OkAsync(answer);
        Assert.True((await world.StatusAsync()).Connected);
        var everything = string.Concat(
            await answer.Content.ReadAsStringAsync(Cancel),
            await world.Owner.GetStringAsync("/api/v1/admin/cloudflare", Cancel),
            await world.Owner.GetStringAsync("/api/v1/audit", Cancel),
            string.Concat(await world.Factory.WithDbAsync(db => db.Secrets.Select(s => s.Value).ToListAsync(Cancel))));
        Assert.DoesNotContain(FakeCloudflare.Token, everything, StringComparison.Ordinal);
        Assert.Contains("cloudflare.connect", everything, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_token_cloudflare_does_not_know_is_not_kept()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);

        var refused = await PutTokenAsync(world.Owner, "some-other-token-0123456789");

        Assert.Equal("validation-failed", await refused.ProblemAsync());
        Assert.False((await world.StatusAsync()).Connected);
    }

    /// <summary>All of them at once, so nobody goes to Cloudflare's page five times.</summary>
    [Fact]
    public async Task Every_missing_right_is_named_together()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        world.Fake.AddZone("example.com");
        world.Fake.Forbidden.UnionWith(["dns_records", "workers", "cfd_tunnel"]);

        var refused = await PutTokenAsync(world.Owner);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        var body = await refused.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        Assert.Equal(["dns", "workers", "tunnel"], body.GetProperty("missingRights").EnumerateArray().Select(r => r.GetString()));
        Assert.False((await world.StatusAsync()).Connected);
    }

    [Fact]
    public async Task Only_the_owner_connects_and_only_after_the_password()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        var (admin, _) = await world.Factory.SignedInAsync("admin@example.com", MailRoles.Admin);

        Assert.Equal("forbidden", await (await PutTokenAsync(admin)).ProblemAsync());
        world.Factory.Time.Advance(TimeSpan.FromMinutes(11));
        Assert.Equal("step-up-required", await (await PutTokenAsync(world.Owner)).ProblemAsync());
        Assert.Empty(world.Fake.Requests);
    }

    [Fact]
    public async Task Forgetting_the_token_leaves_the_mail_running()
    {
        await using var world = await CloudflareWorld.StartAsync();

        await CloudflareWorld.OkAsync(await world.Owner.DeleteAsync("/api/v1/admin/cloudflare/token", Cancel));

        var status = await world.StatusAsync();
        Assert.False(status.Connected);
        Assert.Equal("mail.example.com", status.Address!.Hostname);
        Assert.Single(world.Fake.Tunnels);
    }

    [Fact]
    public async Task The_address_is_a_tunnel_with_a_name_to_it()
    {
        await using var world = await CloudflareWorld.StartAsync();

        var tunnel = Assert.Single(world.Fake.Tunnels);
        Assert.Matches("^runova-mail-[0-9a-f]{8}$", tunnel.Name);
        Assert.Equal("mail.example.com", (string?)tunnel.Ingress![0]!["hostname"]);
        Assert.StartsWith("http://127.0.0.1:", (string?)tunnel.Ingress[0]!["service"], StringComparison.Ordinal);
        Assert.Equal("http_status:404", (string?)tunnel.Ingress[1]!["service"]);
        Assert.Equal([$"CNAME mail.example.com {tunnel.Id}.cfargotunnel.com"], FakeCloudflare.Lines(world.Fake.Zones[0]));
        Assert.True(world.Fake.Zones[0].Records[0]["proxied"]!.GetValue<bool>());
        Assert.Equal("https://mail.example.com", (await world.StatusAsync()).Address!.Url);
    }

    [Fact]
    public async Task Setting_it_again_changes_nothing()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var before = FakeCloudflare.Lines(world.Fake.Zones[0]);

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("Mail.Example.com."));

        Assert.Equal(before, FakeCloudflare.Lines(world.Fake.Zones[0]));
        Assert.Single(world.Fake.Tunnels);
    }

    [Theory]
    [InlineData("not a name")]
    [InlineData("mail.elsewhere.example")]
    [InlineData("notexample.com")]
    [InlineData("example")]
    [InlineData("")]
    public async Task A_name_that_can_not_work_is_refused(string hostname)
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        world.Fake.AddZone("example.com");
        await world.ConnectAsync();
        var writes = world.Fake.Writes;

        Assert.Equal("validation-failed", await (await world.SetAddressAsync(hostname)).ProblemAsync());
        Assert.Equal(writes, world.Fake.Writes);
    }

    /// <summary>AC5, for the server's own name: somebody's site may be there.</summary>
    [Fact]
    public async Task A_name_in_use_is_only_taken_after_a_yes_and_goes_back()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        var zone = world.Fake.AddZone("example.com");
        world.Fake.AddRecord(zone, "A", "mail.example.com", "192.0.2.7", proxied: true);
        world.Fake.AddRecord(zone, "TXT", "mail.example.com", "keep me");
        var before = FakeCloudflare.Lines(zone);
        await world.ConnectAsync();

        var conflicts = await CloudflareWorld.ConflictsAsync(await world.SetAddressAsync("mail.example.com"));
        Assert.Equal(["A 192.0.2.7"], conflicts["record"]);
        Assert.Equal(before, FakeCloudflare.Lines(zone));

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("mail.example.com", "record"));
        Assert.DoesNotContain("A mail.example.com 192.0.2.7", FakeCloudflare.Lines(zone));

        await CloudflareWorld.OkAsync(await world.RemoveAddressAsync());
        Assert.Equal(before, FakeCloudflare.Lines(zone));
        Assert.True(zone.Records.Single(r => (string)r["type"]! == "A")["proxied"]!.GetValue<bool>());
        Assert.Empty(world.Fake.Tunnels);
    }

    /// <summary>AC4. Wherever it stops, pressing the button again ends the same.</summary>
    [Theory]
    [InlineData("POST accounts")]
    [InlineData("PUT accounts")]
    [InlineData("/token")]
    [InlineData("DELETE zones")]
    [InlineData("POST zones")]
    public async Task Stopped_halfway_it_can_be_done_again(string breaks)
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        var zone = world.Fake.AddZone("example.com");
        world.Fake.AddRecord(zone, "A", "mail.example.com", "192.0.2.7");
        await world.ConnectAsync();
        world.Fake.FailOnce = breaks;

        Assert.Equal("cloudflare-failed", await (await world.SetAddressAsync("mail.example.com", "record")).ProblemAsync());
        Assert.Null(world.Fake.FailOnce);
        await CloudflareWorld.OkAsync(await world.SetAddressAsync("mail.example.com", "record"));

        var tunnel = Assert.Single(world.Fake.Tunnels);
        Assert.Equal([$"CNAME mail.example.com {tunnel.Id}.cfargotunnel.com"], FakeCloudflare.Lines(zone));
        await CloudflareWorld.OkAsync(await world.RemoveAddressAsync());
        Assert.Equal(["A mail.example.com 192.0.2.7"], FakeCloudflare.Lines(zone));
    }

    [Fact]
    public async Task Moving_to_another_name_cleans_up_the_old_one_and_tells_the_worker()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");
        var zone = world.Fake.Zones[0];

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("post.example.com"));

        var tunnel = Assert.Single(world.Fake.Tunnels);
        Assert.Contains($"CNAME post.example.com {tunnel.Id}.cfargotunnel.com", FakeCloudflare.Lines(zone));
        Assert.DoesNotContain(FakeCloudflare.Lines(zone), line => line.Contains("mail.example.com", StringComparison.Ordinal));
        var worker = Assert.Single(world.Fake.Workers).Value;
        Assert.Contains(worker.Metadata["bindings"]!.AsArray(), b => (string?)b!["text"] == "https://post.example.com");
    }

    /// <summary>Whoever picks another name after one that did not work gets the first one back as it was.</summary>
    [Theory]
    [InlineData("POST zones")]
    [InlineData("PUT accounts")]
    public async Task A_name_that_was_given_up_on_is_put_back(string breaks)
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");
        var other = world.Fake.AddZone("example.org");
        world.Fake.AddRecord(other, "A", "www.example.org", "192.0.2.7");
        world.Fake.FailOnce = breaks;
        // With the second, the name points here already and only the Worker does not know.
        world.Fake.FailAfter = breaks.StartsWith("PUT", StringComparison.Ordinal) ? 1 : 0;
        Assert.Equal("cloudflare-failed", await (await world.SetAddressAsync("www.example.org", "record")).ProblemAsync());
        Assert.NotEqual(["A www.example.org 192.0.2.7"], FakeCloudflare.Lines(other));

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("post.example.com"));

        Assert.Equal(["A www.example.org 192.0.2.7"], FakeCloudflare.Lines(other));
    }

    /// <summary>The tunnel belongs to an account, so a name in another one needs another tunnel.</summary>
    [Fact]
    public async Task Moving_to_another_account_moves_the_tunnel_too()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var other = world.Fake.AddZone("second.example", account: new string('b', 32));

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("mail.second.example"));

        var tunnel = Assert.Single(world.Fake.Tunnels);
        Assert.Equal(new string('b', 32), tunnel.AccountId);
        Assert.Equal([$"CNAME mail.second.example {tunnel.Id}.cfargotunnel.com"], FakeCloudflare.Lines(other));
        Assert.Empty(FakeCloudflare.Lines(world.Fake.Zones[0]));
    }

    [Fact]
    public async Task An_address_mail_comes_through_is_not_removed()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");

        Assert.Equal("conflict", await (await world.RemoveAddressAsync()).ProblemAsync());
        Assert.Single(world.Fake.Tunnels);
    }

    [Fact]
    public async Task An_address_in_a_domain_cloudflare_lost_can_still_be_removed()
    {
        await using var world = await CloudflareWorld.StartAsync();
        world.Fake.Zones.Clear();

        await CloudflareWorld.OkAsync(await world.RemoveAddressAsync());
        // And again, which has nothing left to do.
        await CloudflareWorld.OkAsync(await world.RemoveAddressAsync());

        Assert.Null((await world.StatusAsync()).Address);
        Assert.Empty(world.Fake.Tunnels);
    }
}
