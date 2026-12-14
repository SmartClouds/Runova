using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Audit;
using Runova.Mail.Cli;
using Runova.Mail.Data;
using Runova.Mail.Mailboxes;
using Runova.Mail.Push;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Push;

/// <summary>The phones of the people here, woken through runovahq.com (E159).</summary>
public sealed class PushTests : IAsyncLifetime
{
    private readonly MailWorld _world = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private MailFactory Factory => _world.Factory;

    private FakeRunova Runova => Factory.Runova;

    public ValueTask InitializeAsync() => ValueTask.CompletedTask;

    public async ValueTask DisposeAsync() => await _world.DisposeAsync();

    private async Task<HttpClient> OwnerAsync() => (await Factory.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner)).Client;

    private static Task<HttpResponseMessage> TryConnectAsync(HttpClient owner, string? key = FakeRunova.Key) =>
        owner.PutAsJsonAsync("/api/v1/admin/push", new { key }, Cancel);

    private static async Task ConnectAsync(HttpClient owner) => Assert.Equal(HttpStatusCode.OK, (await TryConnectAsync(owner)).StatusCode);

    private static async Task<PushStatusDto> StatusAsync(HttpClient owner) => (await owner.GetFromJsonAsync<PushStatusDto>("/api/v1/admin/push", Cancel))!;

    /// <summary>A phone of somebody with a mailbox, which listens.</summary>
    private async Task<(HttpClient Phone, Guid Subscription)> PhoneAsync(string email = "sam@example.com")
    {
        if (!await Factory.WithDbAsync(db => db.Users.AnyAsync(u => u.Email == email, Cancel)))
        {
            await _world.PersonAsync(email);
        }

        var phone = Factory.App((await Factory.SignInAsync(email)).AccessToken);
        var subscription = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.NoContent, (await phone.PutAsJsonAsync("/api/v1/push/subscription", new { id = subscription }, Cancel)).StatusCode);
        return (phone, subscription);
    }

    private async Task UntilAsync(Func<Task<bool>> done, TimeSpan step = default)
    {
        for (var i = 0; i < 400; i++)
        {
            if (await done())
            {
                return;
            }

            Factory.Time.Advance(step);
            await Task.Delay(20, Cancel);
        }

        Assert.Fail("It never happened.");
    }

    private Task UntilSentAsync(int count, TimeSpan step = default) => UntilAsync(() => Task.FromResult(Runova.Events.Count >= count), step);

    private Task<int> WaitingAsync() => Factory.WithDbAsync(db => db.PushSubscriptions.CountAsync(s => s.MessageId != null, Cancel));

    [Fact]
    public async Task An_owner_connects_the_server_with_a_key()
    {
        var owner = await OwnerAsync();
        var before = await StatusAsync(owner);

        var answer = await TryConnectAsync(owner, $"  {FakeRunova.Key}\n");

        var after = await StatusAsync(owner);
        Assert.Equal(new PushStatusDto(false, null, null, null, 0, null, "https://runovahq.com/account/mail-servers"), before);
        Assert.Equal(after, await answer.Content.ReadFromJsonAsync<PushStatusDto>(Cancel));
        Assert.Equal(new PushStatusDto(true, Runova.ServerId, Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), null, 0, null, "https://runovahq.com/account/mail-servers"), after);
        Assert.Equal(["POST https://runovahq.com/api/v1/mail-server-registrations"], Runova.Requests);
        var stored = await Factory.WithDbAsync(db => db.Secrets.Where(s => s.Name == PushConnection.SecretName).Select(s => s.Value).SingleAsync(Cancel));
        Assert.DoesNotContain(Runova.Secret!, stored, StringComparison.Ordinal);
        var audit = await Factory.WithDbAsync(db => db.AuditEvents.Where(e => e.Action.StartsWith("push.")).ToListAsync(Cancel));
        Assert.Equal(("push.connect", AuditResults.Success), (Assert.Single(audit).Action, audit[0].Result));
        Assert.DoesNotContain("rmk1", audit[0].Parameters ?? string.Empty, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("not a key")]
    [InlineData("rmk1.a\r\nX-Evil: 1")]
    public async Task What_is_no_key_is_not_sent_anywhere(string? key)
    {
        var owner = await OwnerAsync();

        var refused = await TryConnectAsync(owner, key);

        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Empty(Runova.Requests);
    }

    [Fact]
    public async Task A_key_that_is_refused_changes_nothing()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        var before = await StatusAsync(owner);

        var used = await TryConnectAsync(owner);
        Runova.Instead = () => throw new HttpRequestException("No route to host.");
        var away = await TryConnectAsync(owner);
        Runova.Instead = () => new HttpResponseMessage(HttpStatusCode.Created) { Content = new StringContent("<html>") };
        var odd = await TryConnectAsync(owner);

        Assert.Equal(HttpStatusCode.BadRequest, used.StatusCode);
        Assert.Contains("used already", await used.Content.ReadAsStringAsync(Cancel), StringComparison.Ordinal);
        Assert.Equal("runova-failed", await away.ProblemAsync());
        Assert.Equal("runova-failed", await odd.ProblemAsync());
        Assert.Equal(before, await StatusAsync(owner));
    }

    [Fact]
    public async Task New_mail_wakes_every_phone_of_the_person_and_nobody_elses()
    {
        await ConnectAsync(await OwnerAsync());
        var (_, first) = await PhoneAsync();
        var (_, second) = await PhoneAsync();
        await PhoneAsync("kim@example.com");

        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await UntilSentAsync(2);
        await UntilAsync(async () => await WaitingAsync() == 0);

        var message = Assert.Single(await _world.MessagesAsync(await Factory.WithDbAsync(db =>
            db.Mailboxes.Where(m => db.Users.Any(u => u.Id == m.UserId && u.Email == "sam@example.com")).Select(m => m.Id).SingleAsync(Cancel))));
        Assert.Equal(new[] { first, second }.Order(), Runova.Events.Select(e => e.Subscription).Order());
        Assert.All(Runova.Events, e => Assert.Equal(message.Id.ToString("N"), e.Message));
    }

    [Fact]
    public async Task Only_what_lands_unread_in_the_inbox_wakes_a_phone()
    {
        await ConnectAsync(await OwnerAsync());
        var (_, subscription) = await PhoneAsync();
        var mailbox = await Factory.WithDbAsync(db => db.Mailboxes.SingleAsync(Cancel));
        await Factory.WithDbAsync(async db =>
        {
            var archive = await db.Folders.Where(f => f.Kind == FolderKinds.Archive).Select(f => f.Id).SingleAsync(Cancel);
            db.Rules.Add(new MailRule { MailboxId = mailbox.Id, Position = 1, SubjectContains = "Newsletter", MoveToFolderId = archive });
            db.Rules.Add(new MailRule { MailboxId = mailbox.Id, Position = 2, SubjectContains = "Receipt", MarkRead = true });
            db.SenderRules.Add(new SenderRule { MailboxId = mailbox.Id, Sender = "bad@example.org", Allow = false });
            return await db.SaveChangesAsync(Cancel);
        });

        await _world.DeliverAsync(MailWorld.Message("1@x", subject: "Newsletter"));
        await _world.DeliverAsync(MailWorld.Message("2@x", subject: "Receipt"));
        await _world.DeliverAsync(MailWorld.Message("3@x", from: "bad@example.org"));
        Assert.Equal(0, await WaitingAsync());
        await _world.DeliverAsync(MailWorld.Message("4@x", subject: "Lunch?"));
        await UntilSentAsync(1);

        Assert.Equal(subscription, Assert.Single(Runova.Events).Subscription);
        Assert.Equal(4, (await _world.MessagesAsync(mailbox.Id)).Count);
    }

    [Fact]
    public async Task Mail_that_comes_while_a_push_is_on_its_way_is_told_too()
    {
        await ConnectAsync(await OwnerAsync());
        await PhoneAsync();
        Runova.During = async () => await _world.DeliverAsync(MailWorld.Message("2@x"));

        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await UntilSentAsync(2, TimeSpan.FromMilliseconds(200));

        Assert.Equal(2, Runova.Events.Select(e => e.Message).Distinct().Count());
    }

    [Fact]
    public async Task Runova_out_of_reach_is_tried_again_for_an_hour()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        await PhoneAsync();
        Runova.Instead = () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);

        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await UntilAsync(() => Task.FromResult(Runova.Requests.Count >= 4), TimeSpan.FromSeconds(5));
        Assert.Contains("runovahq.com", (await StatusAsync(owner)).Problem, StringComparison.Ordinal);
        Runova.Instead = null;
        await UntilSentAsync(1, TimeSpan.FromSeconds(10));
        await UntilAsync(async () => (await StatusAsync(owner)).Problem is null);
        Assert.NotNull((await StatusAsync(owner)).SentAt);

        Runova.Instead = () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        await _world.DeliverAsync(MailWorld.Message("2@x"));
        var start = Factory.Time.GetUtcNow();
        await UntilAsync(async () => await WaitingAsync() == 0, TimeSpan.FromSeconds(30));
        Assert.InRange(Factory.Time.GetUtcNow() - start, TimeSpan.FromHours(1), TimeSpan.FromHours(2));
        Assert.Single(Runova.Events);
    }

    [Fact]
    public async Task A_server_that_was_removed_stops_asking_and_says_so()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        await PhoneAsync();
        Runova.Secret = null;

        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await UntilAsync(async () => (await StatusAsync(owner)).Problem is not null);
        var asked = Runova.Requests.Count;
        await _world.DeliverAsync(MailWorld.Message("2@x"));
        Factory.Time.Advance(TimeSpan.FromMinutes(10));
        await Task.Delay(200, Cancel);

        Assert.Contains("new key", (await StatusAsync(owner)).Problem, StringComparison.Ordinal);
        Assert.Equal(asked, Runova.Requests.Count);
        Runova.KeyIsUsed = false;
        await ConnectAsync(owner);
        Assert.Null((await StatusAsync(owner)).Problem);
        // The same server on runovahq.com, so the phones stay, and hear what they missed.
        await UntilSentAsync(1);
    }

    [Fact]
    public async Task A_phone_that_is_gone_is_forgotten()
    {
        await ConnectAsync(await OwnerAsync());
        var (_, gone) = await PhoneAsync();
        var (_, kept) = await PhoneAsync();
        Runova.Gone.Add(gone);

        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await UntilAsync(async () => await WaitingAsync() == 0);

        Assert.Equal([kept], await Factory.WithDbAsync(db => db.PushSubscriptions.Select(s => s.SubscriptionId).ToListAsync(Cancel)));
    }

    [Fact]
    public async Task Signing_out_or_turning_the_person_off_ends_it()
    {
        await ConnectAsync(await OwnerAsync());
        var (signedOut, _) = await PhoneAsync();
        var (_, live) = await PhoneAsync();
        await PhoneAsync("kim@example.com");
        // Both have mail waiting at that moment.
        Runova.Instead = () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await _world.DeliverAsync(MailWorld.Message("2@x"), "kim@example.com");
        Assert.Equal(3, await WaitingAsync());

        await signedOut.PostAsync("/api/v1/auth/sign-out", null, Cancel);
        await Factory.WithDbAsync(db => db.Users.Where(u => u.Email == "kim@example.com").ExecuteUpdateAsync(set => set.SetProperty(u => u.DisabledAt, 1), Cancel));
        Runova.Instead = null;
        await UntilSentAsync(1, TimeSpan.FromSeconds(5));
        for (var i = 0; i < 10; i++)
        {
            Factory.Time.Advance(TimeSpan.FromSeconds(5));
            await Task.Delay(50, Cancel);
        }

        Assert.Equal([live], Runova.Events.Select(e => e.Subscription).Distinct());
    }

    [Fact]
    public async Task A_phone_asks_where_to_subscribe_and_can_stop()
    {
        await _world.PersonAsync("sam@example.com");
        var phone = Factory.App((await Factory.SignInAsync("sam@example.com")).AccessToken);
        Task<PhonePushDto?> AskAsync() => phone.GetFromJsonAsync<PhonePushDto>("/api/v1/push", Cancel);

        Assert.Equal(new PhonePushDto(null, null), await AskAsync());
        Assert.Equal("conflict", await (await phone.PutAsJsonAsync("/api/v1/push/subscription", new { id = Guid.NewGuid() }, Cancel)).ProblemAsync());
        await ConnectAsync(await OwnerAsync());
        Assert.Equal(new PhonePushDto(Runova.ServerId, null), await AskAsync());
        var (first, second) = (Guid.NewGuid(), Guid.NewGuid());
        foreach (var id in new[] { first, first, second })
        {
            Assert.Equal(HttpStatusCode.NoContent, (await phone.PutAsJsonAsync("/api/v1/push/subscription", new { id }, Cancel)).StatusCode);
        }

        Assert.Equal(new PhonePushDto(Runova.ServerId, second), await AskAsync());
        Assert.Equal(HttpStatusCode.BadRequest, (await phone.PutAsJsonAsync("/api/v1/push/subscription", new { }, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await phone.DeleteAsync("/api/v1/push/subscription", Cancel)).StatusCode);
        Assert.Equal(new PhonePushDto(Runova.ServerId, null), await AskAsync());
    }

    [Fact]
    public async Task Only_a_phone_can_listen()
    {
        await ConnectAsync(await OwnerAsync());
        await _world.PersonAsync("sam@example.com");
        var desktop = Factory.App((await Factory.SignInAsync("sam@example.com", client: "desktop")).AccessToken);

        var refused = await desktop.PutAsJsonAsync("/api/v1/push/subscription", new { id = Guid.NewGuid() }, Cancel);

        Assert.Equal("forbidden", await refused.ProblemAsync());
    }

    [Fact]
    public async Task Connecting_to_another_account_lets_the_old_phones_go()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        await PhoneAsync();
        Assert.Equal(1, (await StatusAsync(owner)).Phones);
        (Runova.ServerId, Runova.KeyIsUsed) = (Guid.NewGuid(), false);

        await ConnectAsync(owner);

        Assert.Equal((Runova.ServerId, 0), ((await StatusAsync(owner)).ServerId, (await StatusAsync(owner)).Phones));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Disconnecting_says_goodbye_and_works_without_an_answer(bool answers)
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        await PhoneAsync();
        Runova.Instead = answers ? null : () => throw new HttpRequestException("No route to host.");

        var response = await owner.DeleteAsync("/api/v1/admin/push", Cancel);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Contains("DELETE https://runovahq.com/api/v1/mail-servers/current", Runova.Requests);
        Assert.False((await StatusAsync(owner)).Connected);
        Assert.Equal((0, 0), await Factory.WithDbAsync(async db => (
            await db.PushSubscriptions.CountAsync(Cancel), await db.Secrets.CountAsync(s => s.Name == PushConnection.SecretName, Cancel))));
    }

    [Fact]
    public async Task Only_an_owner_connects()
    {
        var (admin, _) = await Factory.SignedInAsync("admin@example.com", MailRoles.Admin);

        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/v1/admin/push", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await TryConnectAsync(admin)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.DeleteAsync("/api/v1/admin/push", Cancel)).StatusCode);
    }

    [Fact]
    public async Task The_console_connects_it_too()
    {
        var owner = await OwnerAsync();
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?> { ["Mail:DataDirectory"] = Factory.DataDirectory }).Build();
        async Task<(int Code, string Text)> RunAsync(string key)
        {
            var (output, errors) = (new StringWriter(), new StringWriter());
            var code = await PushCommands.ConnectAsync(configuration, key, output, errors, Cancel, services =>
            {
                services.AddSingleton<TimeProvider>(Factory.Time);
                services.AddHttpClient(PushConnection.HttpName).ConfigurePrimaryHttpMessageHandler(() => Runova);
            });
            return (code, output.ToString() + errors);
        }

        var connected = await RunAsync(FakeRunova.Key);
        var again = await RunAsync(FakeRunova.Key);
        var nonsense = await RunAsync("nonsense");

        Assert.Equal(0, connected.Code);
        Assert.Equal(1, again.Code);
        Assert.Contains("used already", again.Text, StringComparison.Ordinal);
        Assert.Equal(1, nonsense.Code);
        Assert.True((await StatusAsync(owner)).Connected);
        // The running server takes it up without a restart.
        await PhoneAsync();
        await _world.DeliverAsync(MailWorld.Message("1@x"));
        await UntilSentAsync(1);
    }

    /// <summary>The key and the secret would be readable on the way.</summary>
    [Theory]
    [InlineData("http://runova.example.com", "https://runovahq.com")]
    [InlineData("nonsense", "https://runovahq.com")]
    [InlineData("https://runova.example.com", "https://runova.example.com")]
    public async Task Only_an_encrypted_address_takes_the_place_of_runovahq(string setting, string used)
    {
        await OwnerAsync();
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Mail:DataDirectory"] = Factory.DataDirectory, [PushConnection.SiteSetting] = setting }).Build();

        await PushCommands.ConnectAsync(configuration, FakeRunova.Key, TextWriter.Null, TextWriter.Null, Cancel, services =>
        {
            services.AddSingleton<TimeProvider>(Factory.Time);
            services.AddHttpClient(PushConnection.HttpName).ConfigurePrimaryHttpMessageHandler(() => Runova);
        });

        Assert.Equal([$"POST {used}/api/v1/mail-server-registrations"], Runova.Requests);
    }

    [Fact]
    public void A_status_shows_no_secret()
    {
        var dto = PushMapper.ToDto(new PushServer { ServerId = Guid.Empty, ConnectedAt = 5, SentAt = 6, Problem = "stored" }, 3, "now", "https://x/");

        Assert.Equal(new PushStatusDto(true, Guid.Empty, 5, 6, 3, "stored", "https://x/"), dto);
        Assert.Equal("now", PushMapper.ToDto(new PushServer(), 0, "now", "https://x/").Problem);
        Assert.DoesNotContain(typeof(PushStatusDto).GetProperties(), p => p.Name.Contains("Secret", StringComparison.OrdinalIgnoreCase));
    }
}
