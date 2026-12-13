using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Admin;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Infrastructure;
using Runova.Mail.Tests.Sending;

namespace Runova.Mail.Tests.Admin;

/// <summary>What became of a message, for whoever has to answer "did it arrive?".</summary>
public sealed class MailLogTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<MailLogPageDto> LogAsync(HttpClient client, string query = "") =>
        (await client.GetFromJsonAsync<MailLogPageDto>("/api/v1/admin/log" + query, Cancel))!;

    private static string Line(MailLogDto line) => $"{line.Direction} {line.From} {line.To} {line.Result}";

    [Fact]
    public async Task Every_message_that_comes_has_a_line_with_what_became_of_it()
    {
        await using var world = await SendingWorld.StartAsync();
        var good = MailWorld.Message("a@x", "Very secret subject", text: "Very secret words");
        await world.Cloudflare.IngestAsync(good, "Sam+News@example.com");
        await world.Cloudflare.IngestAsync(MailWorld.Message("b@x"), "nobody@example.com");
        await world.Sam.Client.PostAsJsonAsync("/api/v1/mail/senders", new { sender = "kim@example.org", allow = false }, Cancel);
        await world.Cloudflare.IngestAsync(MailWorld.Message("c@x"), "sam@example.com");
        // The same one again is nothing new.
        await world.Cloudflare.IngestAsync(good, "sam@example.com");

        var log = await LogAsync(world.Owner);

        Assert.Equal(
            ["in kim@example.org sam@example.com spam", "in kim@example.org nobody@example.com noSuchAddress", "in kim@example.org sam+news@example.com delivered"],
            log.Items.Select(Line));
        Assert.Equal((good.Length, world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds()), (log.Items[^1].Size, log.Items[^1].At));
        // AC8.
        Assert.DoesNotContain("secret", await world.Owner.GetStringAsync("/api/v1/admin/log", Cancel), StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>The sender's server tries for days. That is one message and one line.</summary>
    [Fact]
    public async Task A_message_that_waits_for_room_has_one_line()
    {
        await using var world = await SendingWorld.StartAsync();
        var raw = MailWorld.Message("a@x");
        await world.Factory.WithDbAsync(db => db.Mailboxes.ExecuteUpdateAsync(set => set.SetProperty(m => m.QuotaBytes, 1), Cancel));
        for (var i = 0; i < 3; i++)
        {
            await world.Cloudflare.IngestAsync(raw, "sam@example.com");
            await world.LaterAsync(TimeSpan.FromHours(1));
        }

        Assert.Equal("full", Assert.Single((await LogAsync(world.Owner)).Items).Result);
        await world.Factory.WithDbAsync(db => db.Mailboxes.ExecuteUpdateAsync(set => set.SetProperty(m => m.QuotaBytes, (long?)null), Cancel));
        await world.Cloudflare.IngestAsync(raw, "sam@example.com");
        Assert.Equal("delivered", Assert.Single((await LogAsync(world.Owner)).Items).Result);
    }

    [Fact]
    public async Task A_message_that_goes_has_a_line_for_each_person_and_it_is_kept_up_to_date()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.SendsAsync(await world.WritesAsync("Very secret subject", to: ["kim@example.org", "lee@example.org"]));
        Assert.Equal(
            ["out sam@example.com kim@example.org sent", "out sam@example.com lee@example.org sent"], (await LogAsync(world.Owner)).Items.Select(Line).Order());

        var sendId = (await world.OutgoingAsync(draft.Id)).SendId;
        await world.HappenedAsync(ProviderKinds.Resend, sendId, "delivered", "kim@example.org");
        await world.HappenedAsync(ProviderKinds.Resend, sendId, "bounced", "lee@example.org", "No such person");

        var log = (await LogAsync(world.Owner)).Items.OrderBy(l => l.To).ToList();
        Assert.Equal(["out sam@example.com kim@example.org delivered", "out sam@example.com lee@example.org bounced"], log.Select(Line));
        Assert.Equal((null, "No such person"), (log[0].Detail, log[1].Detail));
        Assert.True(log[0].Size > 100);
        Assert.DoesNotContain("secret", await world.Owner.GetStringAsync("/api/v1/admin/log", Cancel), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task One_that_waits_or_did_not_go_says_why()
    {
        await using var world = await SendingWorld.StartAsync();
        for (var i = 0; i < 2; i++)
        {
            world.Senders.Instead.Add(("POST /emails", () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
        }

        await world.SendsAsync(await world.WritesAsync());
        var waits = Assert.Single((await LogAsync(world.Owner)).Items);
        Assert.Equal("waiting", waits.Result);
        Assert.NotEmpty(waits.Detail!);

        await world.LaterAsync(TimeSpan.FromDays(3));

        var gave = Assert.Single((await LogAsync(world.Owner)).Items);
        Assert.Equal(("failed", waits.Id, waits.At), (gave.Result, gave.Id, gave.At));
        Assert.Contains("two days", gave.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Mail_between_two_people_here_has_one_line()
    {
        await using var world = await SendingWorld.StartAsync();
        await world.Mail.PersonAsync("kim@example.com");

        await world.SendsAsync(await world.WritesAsync(to: ["kim@example.com"]));

        Assert.Equal(["local sam@example.com kim@example.com delivered"], (await LogAsync(world.Owner)).Items.Select(Line));
    }

    [Fact]
    public async Task It_comes_in_pages_and_finds_people()
    {
        await using var world = await SendingWorld.StartAsync();
        for (var i = 0; i < 5; i++)
        {
            await world.Cloudflare.IngestAsync(MailWorld.Message($"{i}@x"), $"no{i}@example.com");
        }

        var seen = new List<string>();
        for (var query = "?limit=2"; query is not null;)
        {
            var page = await LogAsync(world.Owner, query);
            Assert.InRange(page.Items.Count, 1, 2);
            seen.AddRange(page.Items.Select(l => l.To));
            query = page.Next is { } next ? $"?limit=2&before={next}" : null;
        }

        Assert.Equal(["no4@example.com", "no3@example.com", "no2@example.com", "no1@example.com", "no0@example.com"], seen);
        Assert.Equal(["no3@example.com"], (await LogAsync(world.Owner, "?search=NO3")).Items.Select(l => l.To));
        Assert.Equal(5, (await LogAsync(world.Owner, "?result=noSuchAddress")).Items.Count);
        Assert.Empty((await LogAsync(world.Owner, "?result=delivered")).Items);
        Assert.Empty((await LogAsync(world.Owner, "?direction=out")).Items);
    }

    /// <summary>Both what is typed and what a sender calls itself are text.</summary>
    [Theory]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("'; DROP TABLE MailLog; --")]
    public async Task A_search_finds_only_what_it_says(string text)
    {
        await using var world = await SendingWorld.StartAsync();
        await world.Cloudflare.IngestAsync(MailWorld.Message("a@x"), "plain@example.com");
        Assert.Empty((await LogAsync(world.Owner, "?search=" + Uri.EscapeDataString(text))).Items);

        await world.Cloudflare.IngestAsync(MailWorld.Message("b@x"), $"odd{text}@example.com");

        var found = Assert.Single((await LogAsync(world.Owner, "?search=" + Uri.EscapeDataString(text))).Items);
        Assert.Equal($"odd{text}@example.com".ToLowerInvariant(), found.To);
        Assert.Equal(2, (await LogAsync(world.Owner)).Items.Count);
    }

    /// <summary>An address that only looks like theirs, in a message somebody else got, is not theirs to see.</summary>
    [Fact]
    public async Task A_domain_admin_sees_the_mail_of_their_domains()
    {
        await using var world = await SendingWorld.StartAsync();
        world.Cloudflare.Fake.AddZone("other.example");
        await world.Cloudflare.AddedAsync("other.example");
        var domain = (await world.Cloudflare.DomainAsync("other.example")).Id;
        var made = await AdminWorld.ReadAsync<NewPersonDto>(await world.Owner.PostAsJsonAsync(
            "/api/v1/admin/people", new { email = "da@other.example", displayName = "Dee", role = MailRoles.DomainAdmin, domainIds = new[] { domain } }, Cancel));
        var admin = world.Factory.App((await world.Factory.SignInAsync("da@other.example", made.Password)).AccessToken);
        await admin.PutAsJsonAsync("/api/v1/me/password", new { currentPassword = made.Password, newPassword = MailFactory.Password }, Cancel);
        await using (var scope = world.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<MailLog>().NoteIncomingAsync("forged@other.example", "sam@example.com", 1, DeliveryResult.Delivered, Cancel);
        }

        await world.Cloudflare.IngestAsync(MailWorld.Message("a@x"), "sam@example.com");
        await world.Cloudflare.IngestAsync(MailWorld.Message("b@x"), "da@other.example");
        await world.SendsAsync(await world.WritesAsync(to: ["da@other.example"]));
        await world.SendsAsync(await world.WritesAsync(to: ["kim@example.org"]));

        Assert.Equal(
            ["local sam@example.com da@other.example delivered", "in kim@example.org da@other.example delivered"], (await LogAsync(admin)).Items.Select(Line));
        Assert.Equal(5, (await LogAsync(world.Owner)).Items.Count);
        Assert.Equal(2, (await LogAsync(world.Owner, $"?domainId={domain}")).Items.Count);
    }

    [Fact]
    public async Task It_is_kept_for_a_month_and_never_grows_without_end()
    {
        await using var world = await SendingWorld.StartAsync();
        await world.Cloudflare.IngestAsync(MailWorld.Message("a@x"), "old@example.com");
        await world.LaterAsync(TimeSpan.FromDays(20));
        await world.Cloudflare.IngestAsync(MailWorld.Message("b@x"), "new@example.com");
        await world.LaterAsync(TimeSpan.FromDays(11));
        await using (var scope = world.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<MailSweep>().RunAsync(Cancel);
        }

        Assert.Equal(["new@example.com"], (await LogAsync(world.Owner)).Items.Select(l => l.To));

        // Somebody guesses addresses all day long. The clean-up does not wait for the night.
        await world.Factory.WithDbAsync(async db =>
        {
            db.MailLog.Add(new MailLogLine { Id = (MailLog.MaxLines * 3) - 1, At = world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), To = "guess@example.com" });
            return await db.SaveChangesAsync(Cancel);
        });
        await world.Cloudflare.IngestAsync(MailWorld.Message("c@x"), "last@example.com");
        Assert.Equal(["last@example.com", "guess@example.com"], (await LogAsync(world.Owner)).Items.Select(l => l.To));
    }

    [Fact]
    public async Task Nothing_of_somebody_who_is_removed_stays_in_it()
    {
        await using var world = await AdminWorld.StartAsync();
        var sam = await world.AddedAsync("sam@example.com");
        var kim = await world.AddedAsync("kim@example.com");
        await world.SetAddressAsync("team@example.com", sam.Id, kim.Id);
        await using (var scope = world.Factory.Services.CreateAsyncScope())
        {
            var log = scope.ServiceProvider.GetRequiredService<MailLog>();
            foreach (var to in new[] { "sam@example.com", "sam+shop@example.com", "samuel@example.com", "team@example.com", "kim@example.com" })
            {
                await log.NoteIncomingAsync("a@example.org", to, 1, DeliveryResult.Delivered, Cancel);
            }
        }

        Assert.Equal(HttpStatusCode.NoContent, (await world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}", Cancel)).StatusCode);

        Assert.Equal(["kim@example.com", "team@example.com", "samuel@example.com"], (await LogAsync(world.Owner)).Items.Select(l => l.To));
    }
}
