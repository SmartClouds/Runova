using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Cloudflare;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Cloudflare;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Sending;

/// <summary>One key for the server, and then each domain sends with the same press that makes it receive.</summary>
public sealed class DomainSendingTests
{
    public static TheoryData<string> Kinds => [.. ProviderKinds.All];

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> SetSendingAsync(CloudflareWorld world, DomainDto domain, Guid? providerId = null, params string[] replace) =>
        world.Owner.PostAsJsonAsync($"/api/v1/admin/domains/{domain.Id}/sending", new { providerId, replace }, Cancel);

    private static async Task<(CloudflareWorld World, ProviderDto Account)> ConnectedAsync(string kind)
    {
        var world = await CloudflareWorld.StartAsync();
        var account = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, kind));
        return (world, account);
    }

    private static Task<HttpResponseMessage> ConnectAsync(CloudflareWorld world, string kind, string? key = null) =>
        world.Owner.PutAsJsonAsync("/api/v1/admin/providers", new { kind, key = key ?? SendingWorld.KeyOf(kind) }, Cancel);

    private static async Task WatchAsync(CloudflareWorld world, bool everything = false) =>
        await ((DomainWatch)world.Factory.Services.GetService(typeof(DomainWatch))!).CheckAsync(everything, Cancel);

    private static FakeCloudflare.Zone Zone(CloudflareWorld world, string name = "example.com") => world.Fake.Zones.Single(z => z.Name == name);

    /// <summary>AC7, and the one press.</summary>
    [Theory]
    [InlineData(ProviderKinds.Resend, "TXT resend._domainkey.example.com p=RESENDKEY", "MX send.example.com 10 feedback-smtp.us-east-1.amazonses.com")]
    [InlineData(ProviderKinds.SendGrid, "CNAME s1._domainkey.example.com s1.domainkey.u1.wl.sendgrid.net", "CNAME em1.example.com u1.wl.sendgrid.net")]
    [InlineData(ProviderKinds.Brevo, "TXT mail._domainkey.example.com k=rsa;p=BREVOKEY", "TXT example.com brevo-code:1234")]
    public async Task One_press_lets_a_domain_send_and_removing_it_leaves_nothing(string kind, params string[] expected)
    {
        var (world, account) = await ConnectedAsync(kind);
        await using var _ = world;
        var zone = Zone(world);
        world.Fake.AddRecord(zone, "TXT", "example.com", "google-site-verification=abc");
        var before = FakeCloudflare.Lines(zone);

        var domain = await world.AddedAsync("example.com");

        Assert.Equal(("ready", "ready", account.Id), (domain.Receiving, domain.Sending, domain.ProviderId));
        var after = FakeCloudflare.Lines(zone);
        Assert.All([.. before, .. expected, "TXT _dmarc.example.com v=DMARC1; p=none;"], line => Assert.Contains(line, after));
        // Cloudflare's proxy would hide where a key's name points.
        Assert.DoesNotContain(zone.Records, r => r["type"]!.ToString() == "CNAME" && r["name"]!.ToString() != "mail.example.com" && r["proxied"]?.GetValue<bool>() != false);
        // Mail still comes in here and not at the provider.
        Assert.DoesNotContain(after, line => line.Contains("inbound-smtp", StringComparison.Ordinal) || line.Contains("mx.elsewhere", StringComparison.Ordinal));

        Assert.Equal(HttpStatusCode.NoContent, (await world.RemoveAsync(domain)).StatusCode);
        Assert.Equal(before, FakeCloudflare.Lines(zone));
        Assert.Empty(world.Factory.Senders.Domains);
    }

    [Fact]
    public async Task Pressing_again_changes_nothing()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        await world.AddedAsync("example.com");
        var lines = FakeCloudflare.Lines(Zone(world));

        await world.AddedAsync("example.com");
        await WatchAsync(world, everything: true);

        Assert.Equal(lines, FakeCloudflare.Lines(Zone(world)));
        Assert.Single(world.Factory.Senders.Domains);
    }

    [Fact]
    public async Task Without_a_provider_a_domain_receives_and_one_later_lets_it_send()
    {
        await using var world = await CloudflareWorld.StartAsync();
        var domain = await world.AddedAsync("example.com");
        Assert.Equal(("ready", "notSetUp", (Guid?)null), (domain.Receiving, domain.Sending, domain.ProviderId));
        Assert.Equal("sending-not-set-up", await (await SetSendingAsync(world, domain)).ProblemAsync());

        await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Resend));
        Assert.Equal("settingUp", (await world.DomainAsync("example.com")).Sending);
        await WatchAsync(world);

        Assert.Equal("ready", (await world.DomainAsync("example.com")).Sending);
    }

    [Theory]
    [MemberData(nameof(Kinds))]
    public async Task It_waits_until_the_provider_sees_the_records(string kind)
    {
        var (world, _) = await ConnectedAsync(kind);
        await using var __ = world;
        world.Factory.Senders.SeesRecords = false;

        var domain = await world.AddedAsync("example.com");
        Assert.Equal(("ready", "checking"), (domain.Receiving, domain.Sending));
        Assert.Contains("checking the DNS records", domain.SendingProblem, StringComparison.Ordinal);
        await WatchAsync(world);
        Assert.Equal("checking", (await world.DomainAsync("example.com")).Sending);

        world.Factory.Senders.SeesRecords = true;
        await WatchAsync(world);
        var ready = await world.DomainAsync("example.com");
        Assert.Equal(("ready", (string?)null), (ready.Sending, ready.SendingProblem));
    }

    [Fact]
    public async Task It_notices_when_a_domain_stops_working_and_when_it_works_again()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.SendGrid);
        await using var __ = world;
        await world.AddedAsync("example.com");
        var senders = world.Factory.Senders;
        senders.Domains[0].Verified = senders.SeesRecords = false;

        await WatchAsync(world, everything: true);
        var broken = await world.DomainAsync("example.com");
        Assert.Equal("broken", broken.Sending);
        Assert.Contains("s1._domainkey", broken.SendingProblem, StringComparison.Ordinal);

        senders.SeesRecords = true;
        await WatchAsync(world, everything: true);
        Assert.Equal("ready", (await world.DomainAsync("example.com")).Sending);
    }

    [Fact]
    public async Task A_provider_that_is_away_is_asked_again_by_itself()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        world.Factory.Senders.Instead.Add(("GET /domains", () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));

        var domain = await world.AddedAsync("example.com");
        Assert.Equal(("ready", "settingUp"), (domain.Receiving, domain.Sending));
        Assert.Contains("not available", domain.SendingProblem, StringComparison.Ordinal);
        await WatchAsync(world);

        Assert.Equal("ready", (await world.DomainAsync("example.com")).Sending);
    }

    /// <summary>Such as a plan that has room for one domain only.</summary>
    [Fact]
    public async Task A_provider_that_says_no_is_quoted_and_receiving_still_works()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        world.Factory.Senders.Instead.Add(("POST /domains", () => FakeSenders.Json(HttpStatusCode.UnprocessableEntity, new { name = "validation_error", message = "Your plan includes 1 domain. Upgrade to add more." })));

        var domain = await world.AddedAsync("example.com");

        Assert.Equal(("ready", "broken"), (domain.Receiving, domain.Sending));
        Assert.Contains("Upgrade to add more", domain.SendingProblem, StringComparison.Ordinal);
        // Pressing again, after the person did something about it.
        Assert.Equal("ready", (await SendingWorld.ReadAsync<DomainDto>(await SetSendingAsync(world, domain))).Sending);
    }

    [Fact]
    public async Task Other_records_under_a_needed_name_are_asked_about_and_come_back()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.SendGrid);
        await using var __ = world;
        var zone = Zone(world);
        world.Fake.AddRecord(zone, "CNAME", "s1._domainkey.example.com", "s1.domainkey.u999.wl.sendgrid.net");
        world.Fake.AddRecord(zone, "TXT", "_dmarc.example.com", "v=DMARC1; p=reject; rua=mailto:x@example.com");
        var before = FakeCloudflare.Lines(zone);

        var domain = await world.AddedAsync("example.com");
        Assert.Equal(("ready", "broken"), (domain.Receiving, domain.Sending));
        Assert.Contains("s1._domainkey.example.com", domain.SendingProblem, StringComparison.Ordinal);
        Assert.Contains("CNAME s1._domainkey.example.com s1.domainkey.u999.wl.sendgrid.net", FakeCloudflare.Lines(zone));
        // The watch never says yes for a person.
        await WatchAsync(world, everything: true);
        Assert.Contains("CNAME s1._domainkey.example.com s1.domainkey.u999.wl.sendgrid.net", FakeCloudflare.Lines(zone));

        var conflicts = await CloudflareWorld.ConflictsAsync(await SetSendingAsync(world, domain));
        Assert.Equal(["CNAME s1._domainkey.example.com s1.domainkey.u999.wl.sendgrid.net"], conflicts["sendingRecord"]);
        Assert.Equal("ready", (await SendingWorld.ReadAsync<DomainDto>(await SetSendingAsync(world, domain, replace: "sendingRecord"))).Sending);
        // A policy somebody chose is theirs.
        Assert.Equal(
            ["TXT _dmarc.example.com v=DMARC1; p=reject; rua=mailto:x@example.com"],
            FakeCloudflare.Lines(zone).Where(line => line.Contains("_dmarc", StringComparison.Ordinal)));

        await world.RemoveAsync(domain);
        Assert.Equal(before, FakeCloudflare.Lines(zone));
    }

    /// <summary>There can be one SPF record for a name.</summary>
    [Fact]
    public async Task An_spf_record_that_is_there_is_added_to_and_taken_back()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        var zone = Zone(world);
        world.Fake.AddRecord(zone, "TXT", "send.example.com", "v=spf1 include:other.example -all");
        var before = FakeCloudflare.Lines(zone);

        var domain = await world.AddedAsync("example.com");
        Assert.Contains("TXT send.example.com v=spf1 include:other.example include:amazonses.com -all", FakeCloudflare.Lines(zone));
        await world.RemoveAsync(domain);

        Assert.Equal(before, FakeCloudflare.Lines(zone));
    }

    /// <summary>It was in the person's account before, with mail of other systems going through it.</summary>
    [Fact]
    public async Task A_domain_that_was_at_the_provider_stays_there()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        world.Factory.Senders.Domains.Add(new FakeSenders.Domain("resend", "theirs", "example.com") { Verified = true });
        var zone = Zone(world);
        world.Fake.AddRecord(zone, "TXT", "resend._domainkey.example.com", "p=RESENDKEY");

        var domain = await world.AddedAsync("example.com");
        Assert.Equal("ready", domain.Sending);
        await world.RemoveAsync(domain);

        Assert.Equal("theirs", Assert.Single(world.Factory.Senders.Domains).Id);
        Assert.Contains("TXT resend._domainkey.example.com p=RESENDKEY", FakeCloudflare.Lines(zone));
    }

    /// <summary>AC7, with a server that stops at every single step.</summary>
    [Fact]
    public async Task Wherever_it_breaks_it_goes_on_and_can_be_undone()
    {
        var stops = 0;
        foreach (var part in new[] { "dns_records", "email/routing" })
        {
            var (world, _) = await ConnectedAsync(ProviderKinds.Resend);
            await using var __ = world;
            var zone = Zone(world);
            world.Fake.AddRecord(zone, "TXT", "send.example.com", "v=spf1 include:other.example -all");
            var before = FakeCloudflare.Lines(zone);
            for (var after = 0; ; after++)
            {
                (world.Fake.FailOnce, world.Fake.FailAfter) = (part, after);
                await world.AddAsync("example.com");
                if (world.Fake.FailOnce is not null)
                {
                    // There are no more such calls.
                    break;
                }

                stops++;
                await world.AddedAsync("example.com");
                Assert.Equal("ready", (await world.DomainAsync("example.com")).Sending);
                Assert.Equal(HttpStatusCode.NoContent, (await world.RemoveAsync(await world.DomainAsync("example.com"))).StatusCode);
                Assert.Equal(before, FakeCloudflare.Lines(zone));
            }
        }

        Assert.InRange(stops, 15, 100);
    }

    [Fact]
    public async Task A_removal_that_breaks_anywhere_is_finished_by_the_next()
    {
        var (world, _) = await ConnectedAsync(ProviderKinds.SendGrid);
        await using var __ = world;
        var zone = Zone(world);
        world.Fake.AddRecord(zone, "CNAME", "s1._domainkey.example.com", "s1.domainkey.u999.wl.sendgrid.net");
        world.Fake.AddRecord(zone, "TXT", "example.com", "v=spf1 include:other.example -all");
        var before = FakeCloudflare.Lines(zone);
        var stops = 0;
        for (var after = 0; ; after++)
        {
            var domain = await world.AddedAsync("example.com", "sendingRecord");
            Assert.Equal("ready", domain.Sending);
            (world.Fake.FailOnce, world.Fake.FailAfter) = ("zones/", after);
            var removed = await world.RemoveAsync(domain);
            var broke = world.Fake.FailOnce is null;
            world.Fake.FailOnce = null;
            if (broke)
            {
                stops++;
                Assert.False(removed.IsSuccessStatusCode);
                Assert.Equal(HttpStatusCode.NoContent, (await world.RemoveAsync(domain)).StatusCode);
            }

            Assert.Equal(before, FakeCloudflare.Lines(zone));
            Assert.Empty(world.Factory.Senders.Domains);
            if (!broke)
            {
                break;
            }
        }

        Assert.InRange(stops, 10, 100);
    }

    [Fact]
    public async Task A_domain_moves_to_another_provider()
    {
        var (world, resend) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        var domain = await world.AddedAsync("example.com");
        var brevo = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Brevo));
        Assert.Equal((true, false), (resend.IsDefault, brevo.IsDefault));
        Assert.Equal(resend.Id, (await world.DomainAsync("example.com")).ProviderId);

        var moved = await SendingWorld.ReadAsync<DomainDto>(await SetSendingAsync(world, domain, brevo.Id));

        Assert.Equal(("ready", brevo.Id), (moved.Sending, moved.ProviderId));
        Assert.DoesNotContain(FakeCloudflare.Lines(Zone(world)), line => line.Contains("RESENDKEY", StringComparison.Ordinal) || line.Contains("send.example.com", StringComparison.Ordinal));
        Assert.Equal("brevo", Assert.Single(world.Factory.Senders.Domains).Provider);
        Assert.Equal("validation-failed", await (await SetSendingAsync(world, domain, Guid.NewGuid())).ProblemAsync());
        Assert.Equal(HttpStatusCode.NotFound, (await SetSendingAsync(world, domain with { Id = Guid.NewGuid() })).StatusCode);
    }

    /// <summary>A question, or a key that stopped working, is no reason to stop sending.</summary>
    [Fact]
    public async Task Until_the_move_can_be_made_the_domain_sends_as_before()
    {
        var (world, resend) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        var zone = Zone(world);
        var domain = await world.AddedAsync("example.com");
        var sendGrid = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.SendGrid));
        world.Fake.AddRecord(zone, "CNAME", "s1._domainkey.example.com", "s1.domainkey.u999.wl.sendgrid.net");
        var before = FakeCloudflare.Lines(zone);

        async Task SameAsync()
        {
            Assert.Equal(before, FakeCloudflare.Lines(zone));
            var now = await world.DomainAsync("example.com");
            Assert.Equal(("ready", resend.Id), (now.Sending, now.ProviderId));
            Assert.Equal("resend", Assert.Single(world.Factory.Senders.Domains).Provider);
        }

        var conflicts = await CloudflareWorld.ConflictsAsync(await SetSendingAsync(world, domain, sendGrid.Id));
        Assert.Equal(["CNAME s1._domainkey.example.com s1.domainkey.u999.wl.sendgrid.net"], conflicts["sendingRecord"]);
        await SameAsync();

        world.Factory.Senders.BadKeys.Add(FakeSenders.SendGridKey);
        Assert.False((await SetSendingAsync(world, domain, sendGrid.Id, "sendingRecord")).IsSuccessStatusCode);
        await SameAsync();

        world.Factory.Senders.BadKeys.Clear();
        var moved = await SendingWorld.ReadAsync<DomainDto>(await SetSendingAsync(world, domain, sendGrid.Id, "sendingRecord"));
        Assert.Equal(("ready", sendGrid.Id), (moved.Sending, moved.ProviderId));
        Assert.Equal("sendgrid", Assert.Single(world.Factory.Senders.Domains).Provider);
    }

    [Fact]
    public async Task Removing_a_provider_undoes_its_domains_and_another_takes_over()
    {
        var (world, resend) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        await world.AddedAsync("example.com");
        var brevo = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Brevo));

        Assert.Equal(HttpStatusCode.NoContent, (await world.Owner.DeleteAsync($"/api/v1/admin/providers/{resend.Id}", Cancel)).StatusCode);

        Assert.DoesNotContain(FakeCloudflare.Lines(Zone(world)), line => line.Contains("RESENDKEY", StringComparison.Ordinal));
        Assert.Equal("brevo", Assert.Single(world.Factory.Senders.Hooks).Provider);
        Assert.Empty(world.Factory.Senders.Domains);
        // Its key is gone from the database too.
        Assert.DoesNotContain(await world.Factory.WithDbAsync(db => db.Secrets.Select(s => s.Name).ToListAsync(Cancel)), name => name.Contains(resend.Id.ToString("N"), StringComparison.Ordinal));
        await WatchAsync(world);
        var domain = await world.DomainAsync("example.com");
        Assert.Equal(("ready", brevo.Id), (domain.Sending, domain.ProviderId));
        Assert.Equal(HttpStatusCode.NotFound, (await world.Owner.DeleteAsync($"/api/v1/admin/providers/{resend.Id}", Cancel)).StatusCode);
    }

    [Fact]
    public async Task A_provider_can_go_when_cloudflare_can_not_be_reached()
    {
        var (world, resend) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        await world.AddedAsync("example.com");
        world.Fake.TokenWorks = false;

        Assert.Equal("cloudflare-failed", await (await world.Owner.DeleteAsync($"/api/v1/admin/providers/{resend.Id}", Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await world.Owner.DeleteAsync($"/api/v1/admin/providers/{resend.Id}?onlyHere=true", Cancel)).StatusCode);

        Assert.Equal("notSetUp", (await world.DomainAsync("example.com")).Sending);
    }

    [Fact]
    public async Task A_new_key_for_another_account_sets_the_domains_up_there()
    {
        var (world, first) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        await world.AddedAsync("example.com");
        // The other account has neither the domain nor the hook.
        world.Factory.Senders.Domains.Clear();
        world.Factory.Senders.Hooks.Clear();

        var second = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Resend));
        await WatchAsync(world);

        Assert.Equal(first.Id, second.Id);
        Assert.Equal("ready", (await world.DomainAsync("example.com")).Sending);
        Assert.Single(world.Factory.Senders.Domains);
        Assert.Single(world.Factory.Senders.Hooks);
    }

    /// <summary>AC6, and nothing is kept of a key that does not work.</summary>
    [Fact]
    public async Task A_key_is_tried_before_it_is_kept_and_shown_to_nobody()
    {
        await using var world = await CloudflareWorld.StartAsync();

        Assert.Equal("validation-failed", await (await ConnectAsync(world, ProviderKinds.Resend, "re_wrong_0123456789abcdef")).ProblemAsync());
        Assert.Equal("validation-failed", await (await ConnectAsync(world, ProviderKinds.Resend, "x")).ProblemAsync());
        Assert.Equal("validation-failed", await (await ConnectAsync(world, "mailgun", FakeSenders.ResendKey)).ProblemAsync());
        world.Factory.Senders.Instead.Add(("GET /domains", () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
        Assert.Equal("provider-failed", await (await ConnectAsync(world, ProviderKinds.Resend)).ProblemAsync());
        Assert.Empty((await world.Owner.GetFromJsonAsync<ProviderListDto>("/api/v1/admin/providers", Cancel))!.Providers);

        var connected = await (await ConnectAsync(world, ProviderKinds.Resend, " " + FakeSenders.ResendKey + "\n")).Content.ReadAsStringAsync(Cancel);
        var listed = await world.Owner.GetStringAsync("/api/v1/admin/providers", Cancel);
        var audit = await world.Owner.GetStringAsync("/api/v1/audit", Cancel);

        Assert.Contains("provider.connect", audit, StringComparison.Ordinal);
        foreach (var text in new[] { connected, listed, audit })
        {
            Assert.DoesNotContain(FakeSenders.ResendKey, text, StringComparison.Ordinal);
            Assert.DoesNotContain(FakeSenders.ResendSigning, text, StringComparison.Ordinal);
        }

        Assert.All(
            await world.Factory.WithDbAsync(db => db.Secrets.Select(s => s.Value).ToListAsync(Cancel)),
            value => Assert.DoesNotContain(FakeSenders.ResendKey, value, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Only_an_owner_connects_or_removes_one()
    {
        var (world, account) = await ConnectedAsync(ProviderKinds.Resend);
        await using var _ = world;
        var (admin, _) = await world.Factory.SignedInAsync("admin@example.com", MailRoles.Admin);
        var (user, _) = await world.Factory.SignedInAsync("user@example.com");

        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PutAsJsonAsync("/api/v1/admin/providers", new { kind = "resend", key = FakeSenders.ResendKey }, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.DeleteAsync($"/api/v1/admin/providers/{account.Id}", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PostAsync($"/api/v1/admin/providers/{account.Id}/default", null, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/v1/admin/providers", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await user.GetAsync("/api/v1/admin/providers", Cancel)).StatusCode);
    }

    [Fact]
    public async Task New_domains_use_the_default()
    {
        var (world, resend) = await ConnectedAsync(ProviderKinds.Resend);
        await using var __ = world;
        var brevo = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Brevo));

        Assert.Equal(HttpStatusCode.NoContent, (await world.Owner.PostAsync($"/api/v1/admin/providers/{brevo.Id}/default", null, Cancel)).StatusCode);
        Assert.Equal(brevo.Id, (await world.AddedAsync("example.com")).ProviderId);

        var list = (await world.Owner.GetFromJsonAsync<ProviderListDto>("/api/v1/admin/providers", Cancel))!;
        Assert.Equal([(brevo.Id, true), (resend.Id, false)], list.Providers.Select(p => (p.Id, p.IsDefault)));
        Assert.Equal(3, list.Kinds.Count);
        Assert.Equal(HttpStatusCode.NotFound, (await world.Owner.PostAsync($"/api/v1/admin/providers/{Guid.NewGuid()}/default", null, Cancel)).StatusCode);
    }

    [Fact]
    public async Task Hooks_follow_the_servers_address()
    {
        await using var world = await CloudflareWorld.StartAsync(ready: false);
        world.Fake.AddZone("example.com");
        await world.ConnectAsync();
        await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Resend));
        Assert.Empty(world.Factory.Senders.Hooks);

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("mail.example.com"));
        await WatchAsync(world);
        Assert.StartsWith("https://mail.example.com/hooks/", Assert.Single(world.Factory.Senders.Hooks).Url, StringComparison.Ordinal);

        await CloudflareWorld.OkAsync(await world.SetAddressAsync("post.example.com"));
        await WatchAsync(world);
        await WatchAsync(world);
        Assert.StartsWith("https://post.example.com/hooks/", Assert.Single(world.Factory.Senders.Hooks).Url, StringComparison.Ordinal);
    }

    /// <summary>Some plans have no hooks. Mail goes out all the same.</summary>
    [Fact]
    public async Task Without_a_hook_it_still_sends_and_says_what_is_missing()
    {
        await using var world = await CloudflareWorld.StartAsync();
        world.Factory.Senders.Instead.Add(("POST /webhooks", () => FakeSenders.Json(HttpStatusCode.UnprocessableEntity, new { name = "validation_error", message = "No webhooks on this plan" })));

        var account = await SendingWorld.ReadAsync<ProviderDto>(await ConnectAsync(world, ProviderKinds.Resend));
        Assert.Contains("No webhooks on this plan", account.HookProblem, StringComparison.Ordinal);
        Assert.Equal("ready", (await world.AddedAsync("example.com")).Sending);
        // Not every minute, but every hour.
        await WatchAsync(world);
        Assert.Empty(world.Factory.Senders.Hooks);
        await WatchAsync(world, everything: true);

        Assert.Single(world.Factory.Senders.Hooks);
        var list = JsonSerializer.Serialize(await world.Owner.GetFromJsonAsync<ProviderListDto>("/api/v1/admin/providers", Cancel));
        Assert.DoesNotContain("No webhooks", list, StringComparison.Ordinal);
    }
}
