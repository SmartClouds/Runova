using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Cloudflare;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>Adding a domain with one press, and taking it away without a trace.</summary>
public sealed class DomainTests
{
    private static readonly string[] _routed =
    [
        "MX example.com 12 route1.mx.cloudflare.net", "MX example.com 53 route2.mx.cloudflare.net", "MX example.com 91 route3.mx.cloudflare.net",
        "TXT example.com v=spf1 include:_spf.mx.cloudflare.net ~all",
    ];

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>The zone without the record of the server's own address.</summary>
    private static string[] Lines(FakeCloudflare.Zone zone) =>
        [.. FakeCloudflare.Lines(zone).Where(line => !line.StartsWith("CNAME", StringComparison.Ordinal))];

    private static Task RecheckAsync(CloudflareWorld world) =>
        world.Factory.Services.GetRequiredService<DomainWatch>().CheckAsync(everything: true, Cancel);

    /// <summary>A domain that is in use: mail at Google, a catch-all, and one address that goes elsewhere.</summary>
    private static void MakeBusy(FakeCloudflare fake, FakeCloudflare.Zone zone)
    {
        fake.AddRecord(zone, "MX", "example.com", "aspmx.l.google.com", 1);
        fake.AddRecord(zone, "MX", "sub.example.com", "mx.elsewhere.example", 5);
        fake.AddRecord(zone, "TXT", "example.com", "v=spf1 include:_spf.google.com -all");
        fake.AddRecord(zone, "TXT", "example.com", "google-site-verification=abc");
        zone.CatchAll = FakeCloudflare.CatchAllOf("forward", enabled: true, "me@elsewhere.example");
        zone.Rules.Add(FakeCloudflare.RuleOf("r1", "info@example.com", "info@elsewhere.example"));
    }

    /// <summary>What a rule does, whatever else Cloudflare keeps about it.</summary>
    private static string Does(JsonObject rule) => string.Join('|', rule["enabled"], rule["name"], rule["matchers"]!.ToJsonString(), rule["actions"]!.ToJsonString());

    [Fact]
    public async Task Every_domain_of_the_account_is_there_to_be_added()
    {
        await using var world = await CloudflareWorld.StartAsync();
        world.Fake.AddZone("second.example");
        world.Fake.AddZone("new.example", status: "pending");
        await world.AddedAsync("example.com");

        var list = await world.DomainsAsync();

        Assert.Equal(["example.com"], list.Domains.Select(d => d.Name));
        Assert.Equal([("new.example", false), ("second.example", true)], list.Available.Select(d => (d.Name, d.Active)));
        Assert.Null(list.Problem);
    }

    [Fact]
    public async Task One_press_and_its_mail_comes_here()
    {
        await using var world = await CloudflareWorld.StartAsync();

        var domain = await world.AddedAsync("example.com");

        Assert.Equal(("example.com", "ready", null), (domain.Name, domain.Receiving, domain.Problem));
        var zone = world.Fake.Zones[0];
        Assert.Equal(_routed, Lines(zone));
        var ((account, name), worker) = Assert.Single(world.Fake.Workers);
        Assert.Equal(FakeCloudflare.Account, account);
        Assert.Equal(name, (string?)zone.CatchAll["actions"]![0]!["value"]![0]);
        Assert.True(zone.CatchAll["enabled"]!.GetValue<bool>());

        // What went up is the Worker that is tested next to its source, with the secret this server checks.
        Assert.Contains("X-Runova-Mail", worker.Script, StringComparison.Ordinal);
        var secret = await world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
        var bindings = worker.Metadata["bindings"]!.AsArray().ToDictionary(b => (string)b!["name"]!, b => ((string)b!["type"]!, (string?)b["text"]));
        Assert.Equal(("plain_text", "https://mail.example.com"), bindings["MAIL_URL"]);
        Assert.Equal(("secret_text", secret), bindings["MAIL_SECRET"]);
    }

    [Fact]
    public async Task Its_addresses_take_mail_then()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");

        var sam = await world.Mail.PersonAsync("sam@example.com");
        await world.Mail.DeliverAsync(MailWorld.Message("a@x"));

        Assert.Single(await world.Mail.MessagesAsync(sam.Id));
    }

    /// <summary>AC4.</summary>
    [Fact]
    public async Task Adding_it_again_changes_nothing()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var first = await world.AddedAsync("example.com");
        var writes = world.Fake.Writes;

        var again = await world.AddedAsync("Example.com");

        Assert.Equal(first.Id, again.Id);
        Assert.Equal(writes, world.Fake.Writes);
        Assert.Single((await world.DomainsAsync()).Domains);
    }

    /// <summary>AC4. Each kind of call that changes something breaks once, and the second press finishes the work.</summary>
    [Theory]
    [InlineData("PUT accounts")]
    [InlineData("DELETE zones")]
    [InlineData("POST zones")]
    [InlineData("PATCH zones")]
    [InlineData("catch_all")]
    [InlineData("/rules/r1")]
    public async Task Stopped_halfway_it_can_be_done_again_and_still_undone(string breaks)
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        MakeBusy(world.Fake, zone);
        var before = (string.Join('\n', Lines(zone)), Does(zone.CatchAll), Does(zone.Rules[0]));
        world.Fake.FailOnce = breaks;

        Assert.Equal("cloudflare-failed", await (await world.AddAsync("example.com", "mx", "catchAll", "rules")).ProblemAsync());
        Assert.Null(world.Fake.FailOnce);
        var domain = await world.AddedAsync("example.com", "mx", "catchAll", "rules");

        Assert.Equal("ready", domain.Receiving);
        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));
        Assert.Equal(before, (string.Join('\n', Lines(zone)), Does(zone.CatchAll), Does(zone.Rules[0])));
    }

    /// <summary>AC5.</summary>
    [Fact]
    public async Task What_is_there_is_asked_about_and_left_alone_until_a_yes()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        MakeBusy(world.Fake, zone);
        var writes = world.Fake.Writes;

        var conflicts = await CloudflareWorld.ConflictsAsync(await world.AddAsync("example.com"));

        Assert.Equal(["aspmx.l.google.com"], conflicts["mx"]);
        Assert.Equal(["forward to me@elsewhere.example"], conflicts["catchAll"]);
        Assert.Equal(["info@example.com: forward to info@elsewhere.example"], conflicts["rules"]);
        // A yes to one of them is not a yes to the others.
        Assert.Equal(["catchAll", "rules"], (await CloudflareWorld.ConflictsAsync(await world.AddAsync("example.com", "mx"))).Keys.Order(StringComparer.Ordinal));
        Assert.Equal(writes, world.Fake.Writes);
        Assert.Empty((await world.DomainsAsync()).Domains);
    }

    [Fact]
    public async Task After_a_yes_it_is_replaced_and_comes_back_with_the_domain_gone()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        MakeBusy(world.Fake, zone);
        var before = Lines(zone);

        var domain = await world.AddedAsync("example.com", "mx", "catchAll", "rules");

        Assert.Equal("ready", domain.Receiving);
        Assert.Contains("TXT example.com v=spf1 include:_spf.google.com include:_spf.mx.cloudflare.net -all", Lines(zone));
        Assert.Single(Lines(zone), line => line.Contains("v=spf1", StringComparison.Ordinal));
        Assert.DoesNotContain(Lines(zone), line => line.Contains("aspmx", StringComparison.Ordinal));
        Assert.Contains("MX sub.example.com 5 mx.elsewhere.example", Lines(zone));
        Assert.False(zone.Rules[0]["enabled"]!.GetValue<bool>());

        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Equal(before, Lines(zone));
        Assert.Equal("forward", (string?)zone.CatchAll["actions"]![0]!["type"]);
        Assert.True(zone.Rules[0]["enabled"]!.GetValue<bool>());
        Assert.False(zone.RoutingOn);
        Assert.Empty(world.Fake.Workers);
        Assert.Empty((await world.DomainsAsync()).Domains);
    }

    /// <summary>Email Routing was on before, for single addresses. Removing the domain must not turn it off.</summary>
    [Fact]
    public async Task Routing_that_was_on_before_stays_on()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        await new CloudflareClient(new HttpClient(world.Fake), FakeCloudflare.Token, world.Factory.Time).TurnRoutingOnAsync(zone.Id, Cancel);
        zone.CatchAll = FakeCloudflare.CatchAllOf("drop", enabled: true);

        // A catch-all that only throws mail away is nothing to ask about.
        var domain = await world.AddedAsync("example.com");
        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.True(zone.RoutingOn);
        Assert.Equal(_routed, Lines(zone));
        Assert.Equal("drop", (string?)zone.CatchAll["actions"]![0]!["type"]);
    }

    /// <summary>
    /// Email Routing was tried once and left on when the mail moved to Google, so Google's records are
    /// what counts, and those come back.
    /// </summary>
    [Fact]
    public async Task Mail_that_went_past_routing_goes_past_it_again()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        zone.RoutingOn = true;
        world.Fake.AddRecord(zone, "MX", "example.com", "aspmx.l.google.com", 1);
        world.Fake.AddRecord(zone, "TXT", "example.com", "v=spf1 include:_spf.google.com -all");
        var before = Lines(zone);

        var domain = await world.AddedAsync("example.com", "mx");
        Assert.Contains(_routed[0], Lines(zone));
        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Equal(before, Lines(zone));
        Assert.True(zone.RoutingOn);
    }

    /// <summary>A redirect has to become an include to make room for Cloudflare, which is looser.</summary>
    [Fact]
    public async Task An_spf_record_that_points_elsewhere_comes_back_as_it_was()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        world.Fake.AddRecord(zone, "TXT", "example.com", "v=spf1 redirect=_spf.example.net");
        var before = Lines(zone);

        var domain = await world.AddedAsync("example.com");
        Assert.Contains("TXT example.com v=spf1 include:_spf.example.net include:_spf.mx.cloudflare.net ~all", Lines(zone));
        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Equal(before, Lines(zone));
    }

    /// <summary>Somebody who left should not get the mail of their address again.</summary>
    [Fact]
    public async Task An_address_rule_that_was_changed_or_removed_since_stays_that_way()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        zone.Rules.Add(FakeCloudflare.RuleOf("r1", "info@example.com", "left@elsewhere.example"));
        zone.Rules.Add(FakeCloudflare.RuleOf("r2", "shop@example.com", "shop@elsewhere.example"));
        zone.Rules.Add(FakeCloudflare.RuleOf("r3", "jobs@example.com", "jobs@elsewhere.example"));
        zone.Rules.Add(FakeCloudflare.RuleOf("r4", "old@example.com", "old@elsewhere.example"));
        var domain = await world.AddedAsync("example.com", "rules");
        zone.Rules[0] = FakeCloudflare.RuleOf("r1", "info@example.com", "new@elsewhere.example");
        zone.Rules[1] = FakeCloudflare.RuleOf("r2", "shop@example.com", "new@elsewhere.example");
        zone.Rules[1]["enabled"] = false;
        zone.Rules.RemoveAt(3);
        var theirs = (Does(zone.Rules[0]), Does(zone.Rules[1]));

        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Equal(theirs, (Does(zone.Rules[0]), Does(zone.Rules[1])));
        Assert.True(zone.Rules[2]["enabled"]!.GetValue<bool>());
        Assert.False(zone.RoutingOn);
        Assert.Empty(world.Fake.Workers);
    }

    /// <summary>A domain on its way from one account to another is in both for a while.</summary>
    [Fact]
    public async Task A_domain_in_two_accounts_is_the_one_that_works()
    {
        await using var world = await CloudflareWorld.StartAsync();
        world.Fake.AddZone("example.org", "pending", new string('b', 32));
        var working = world.Fake.AddZone("example.org");

        var domain = await world.AddedAsync("example.org");

        Assert.Equal("ready", domain.Receiving);
        Assert.Equal(_routed.Length, Lines(working).Length);
    }

    [Fact]
    public async Task The_worker_goes_up_once_for_an_account_and_stays_for_the_others()
    {
        await using var world = await CloudflareWorld.StartAsync();
        world.Fake.AddZone("second.example");
        world.Fake.AddZone("other-account.example", account: new string('b', 32));
        var first = await world.AddedAsync("example.com");
        await world.AddedAsync("second.example");
        await world.AddedAsync("other-account.example");

        Assert.Equal(2, world.Fake.Workers.Count);
        Assert.Equal(2, world.Fake.Requests.Count(r => r.Method == "PUT" && r.Path.Contains("/workers/", StringComparison.Ordinal)));
        await CloudflareWorld.OkAsync(await world.RemoveAsync(first));
        Assert.Equal(2, world.Fake.Workers.Count);
    }

    /// <summary>Two servers of one person can share an account, and neither may take the other's Worker.</summary>
    [Fact]
    public async Task Two_servers_have_names_of_their_own()
    {
        await using var one = await CloudflareWorld.StartAsync();
        await using var other = await CloudflareWorld.StartAsync();

        Assert.NotEqual(one.Fake.Tunnels[0].Name, other.Fake.Tunnels[0].Name);
    }

    [Fact]
    public async Task Without_an_address_there_is_nowhere_to_send_the_mail()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        world.Fake.AddZone("example.com");
        await world.ConnectAsync();

        Assert.Equal("address-required", await (await world.AddAsync("example.com")).ProblemAsync());
    }

    [Theory]
    [InlineData("elsewhere.example")]
    [InlineData("not a domain")]
    [InlineData("sub.example.com")]
    public async Task A_domain_cloudflare_does_not_have_is_refused(string name)
    {
        await using var world = await CloudflareWorld.StartAsync();

        Assert.Equal("validation-failed", await (await world.AddAsync(name)).ProblemAsync());
        Assert.Empty((await world.DomainsAsync()).Domains);
    }

    [Fact]
    public async Task A_domain_that_is_not_active_yet_finishes_by_itself()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.AddZone("new.example", status: "pending");

        var domain = await world.AddedAsync("new.example");
        Assert.Equal("waitingForNameservers", domain.Receiving);
        Assert.Contains("ada.ns.cloudflare.com", domain.Problem, StringComparison.Ordinal);
        Assert.False(zone.RoutingOn);

        world.Fake.Zones[world.Fake.Zones.IndexOf(zone)] = zone with { Status = "active" };
        await RecheckAsync(world);

        domain = await world.DomainAsync("new.example");
        Assert.Equal(("ready", null), (domain.Receiving, domain.Problem));
    }

    /// <summary>The watch finishes work that was agreed to, and only that.</summary>
    [Fact]
    public async Task Something_new_in_the_way_stops_it_while_it_waits()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.AddZone("new.example", status: "pending");
        await world.AddedAsync("new.example");
        world.Fake.AddRecord(zone, "MX", "new.example", "mx.somebody.example", 1);
        world.Fake.Zones[world.Fake.Zones.IndexOf(zone)] = zone with { Status = "active" };

        await RecheckAsync(world);

        Assert.Equal("broken", (await world.DomainAsync("new.example")).Receiving);
        Assert.Equal(["MX new.example 1 mx.somebody.example"], FakeCloudflare.Lines(world.Fake.Zones[^1]));
    }

    /// <summary>Somebody moved the mail elsewhere, perhaps on purpose. The server says so, and takes nothing back by itself.</summary>
    [Fact]
    public async Task What_somebody_changed_later_is_told_and_not_undone()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");
        var zone = world.Fake.Zones[0];
        zone.CatchAll = FakeCloudflare.CatchAllOf("forward", enabled: true, "me@elsewhere.example");
        var writes = world.Fake.Writes;

        await RecheckAsync(world);

        var domain = await world.DomainAsync("example.com");
        Assert.Equal("broken", domain.Receiving);
        Assert.Contains("catch-all", domain.Problem, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(writes, world.Fake.Writes);

        // Adding it again repairs it, after the same question as before.
        Assert.Single(await CloudflareWorld.ConflictsAsync(await world.AddAsync("example.com")));
        Assert.Equal("ready", (await world.AddedAsync("example.com", "catchAll")).Receiving);
    }

    [Fact]
    public async Task Cloudflare_being_away_does_not_make_a_domain_broken()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");
        world.Fake.TokenWorks = false;

        await RecheckAsync(world);

        var list = await world.DomainsAsync();
        Assert.Equal("ready", Assert.Single(list.Domains).Receiving);
        Assert.NotNull(list.Problem);
        Assert.Empty(list.Available);
    }

    [Fact]
    public async Task Removing_a_domain_takes_its_addresses_and_leaves_the_mail()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var domain = await world.AddedAsync("example.com");
        var sam = await world.Mail.PersonAsync("sam@example.com");
        await world.Mail.DeliverAsync(MailWorld.Message("a@x"));

        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Empty(await world.Factory.WithDbAsync(db => db.Addresses.ToListAsync(Cancel)));
        Assert.Single(await world.Mail.MessagesAsync(sam.Id));
    }

    /// <summary>The domain was sold. It must still be possible to take it off this server.</summary>
    [Fact]
    public async Task A_domain_cloudflare_lost_can_still_be_removed()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var domain = await world.AddedAsync("example.com");
        world.Fake.Zones.Clear();

        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Empty((await world.DomainsAsync()).Domains);
    }

    [Fact]
    public async Task With_cloudflare_away_removing_needs_to_be_meant()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var domain = await world.AddedAsync("example.com");
        world.Fake.TokenWorks = false;

        Assert.Equal("cloudflare-failed", await (await world.RemoveAsync(domain)).ProblemAsync());
        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain, "?onlyHere=true"));

        Assert.Empty((await world.DomainsAsync()).Domains);
    }

    [Fact]
    public async Task People_without_the_role_get_nowhere()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var (user, _) = await world.Factory.SignedInAsync("user@example.com");
        var (domainAdmin, _) = await world.Factory.SignedInAsync("da@example.com", MailRoles.DomainAdmin);

        foreach (var client in new[] { user, domainAdmin })
        {
            Assert.Equal(HttpStatusCode.Forbidden, (await client.PostAsJsonAsync("/api/v1/admin/domains", new { name = "example.com" }, Cancel)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.DeleteAsync($"/api/v1/admin/domains/{Guid.NewGuid()}", Cancel)).StatusCode);
            Assert.Equal(HttpStatusCode.Forbidden, (await client.DeleteAsync("/api/v1/admin/address", Cancel)).StatusCode);
        }
    }

    [Fact]
    public async Task Both_are_in_the_audit_trail()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var domain = await world.AddedAsync("example.com");
        await world.RemoveAsync(domain);

        var trail = await world.Owner.GetStringAsync("/api/v1/audit", Cancel);

        Assert.Contains("domain.add", trail, StringComparison.Ordinal);
        Assert.Contains("domain.remove", trail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_domain_cloudflare_lost_says_so()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");
        world.Fake.Zones.Clear();

        await RecheckAsync(world);

        var domain = await world.DomainAsync("example.com");
        Assert.Equal("broken", domain.Receiving);
        Assert.Contains("does not have this domain", domain.Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task While_cloudflare_checks_the_records_it_is_not_ready()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        zone.RoutingStatus = "unconfigured";

        Assert.Equal("settingUp", (await world.AddedAsync("example.com")).Receiving);

        zone.RoutingStatus = "ready";
        await world.Factory.Services.GetRequiredService<DomainWatch>().CheckAsync(everything: false, Cancel);
        Assert.Equal("ready", (await world.DomainAsync("example.com")).Receiving);
    }

    /// <summary>It was in the record before this server came, so it is not this server's to take out.</summary>
    [Fact]
    public async Task An_spf_record_that_had_cloudflare_already_keeps_it()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var zone = world.Fake.Zones[0];
        world.Fake.AddRecord(zone, "TXT", "example.com", "v=spf1 include:_spf.mx.cloudflare.net include:send.example -all");
        var domain = await world.AddedAsync("example.com");

        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Equal(["TXT example.com v=spf1 include:_spf.mx.cloudflare.net include:send.example -all"], Lines(zone));
    }

    /// <summary>The Worker comes with the server, so a new version of the server can bring a new one.</summary>
    [Fact]
    public async Task After_an_update_the_new_worker_goes_up()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await world.AddedAsync("example.com");
        int Uploads() => world.Fake.Requests.Count(r => r.Method == "PUT" && r.Path.Contains("workers/scripts", StringComparison.Ordinal));
        await RecheckAsync(world);
        Assert.Equal(1, Uploads());

        await world.Factory.WithDbAsync(db => db.CloudflareWorkers.ExecuteUpdateAsync(w => w.SetProperty(x => x.Fingerprint, "of the version before"), Cancel));
        await RecheckAsync(world);
        await RecheckAsync(world);

        Assert.Equal(2, Uploads());
    }

    [Fact]
    public async Task A_domain_that_is_not_here_can_not_be_removed_and_a_bad_name_not_added()
    {
        await using var world = await CloudflareWorld.StartAsync();

        Assert.Equal("not-found", await (await world.Owner.DeleteAsync($"/api/v1/admin/domains/{Guid.NewGuid()}", Cancel)).ProblemAsync());
        Assert.Equal("validation-failed", await (await world.AddAsync("not a domain")).ProblemAsync());
    }

    [Fact]
    public async Task One_domain_that_can_not_be_checked_does_not_hold_up_the_others()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var other = world.Fake.AddZone("example.org");
        await world.AddedAsync("example.com");
        await world.AddedAsync("example.org");
        other.CatchAll = FakeCloudflare.CatchAllOf("forward", enabled: true, "me@elsewhere.example");
        world.Fake.FailOnce = $"GET zones/{world.Fake.Zones[0].Id}/dns_records";

        await RecheckAsync(world);

        Assert.Equal("ready", (await world.DomainAsync("example.com")).Receiving);
        Assert.Equal("broken", (await world.DomainAsync("example.org")).Receiving);
    }

    /// <summary>Somebody moved the mail elsewhere first, and removes the domain here after that.</summary>
    [Fact]
    public async Task Removing_a_domain_leaves_what_somebody_set_up_since()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var domain = await world.AddedAsync("example.com");
        var zone = world.Fake.Zones[0];
        zone.CatchAll = FakeCloudflare.CatchAllOf("forward", enabled: true, "me@elsewhere.example");
        var theirs = Does(zone.CatchAll);

        await CloudflareWorld.OkAsync(await world.RemoveAsync(domain));

        Assert.Equal(theirs, Does(zone.CatchAll));
    }
}
