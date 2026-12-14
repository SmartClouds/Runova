using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Website.Api.Notifications;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Mail;
using Runova.Website.IntegrationTests.Infrastructure;
using static Runova.Website.IntegrationTests.Infrastructure.TestDependencies;

namespace Runova.Website.IntegrationTests.Mail;

/// <summary>From a server's "there is something new" to the push on the phone (E159).</summary>
public sealed class MailPushTests(PostgresFixture postgres) : IAsyncLifetime
{
    private readonly FakeTimeProvider _time = new(DateTimeOffset.UtcNow);
    private readonly FakePush _push = new();
    private string _database = "";
    private WebsiteApiFactory _factory = null!;

    public async ValueTask InitializeAsync()
    {
        _database = await postgres.CreateDatabaseAsync();
        _factory = Start();
    }

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private WebsiteApiFactory Start() => new(_database, time: _time, services: _push.Register);

    private async Task<T> ReadAsync<T>(Func<AppDbContext, Task<T>> read)
    {
        using var scope = _factory.Services.CreateScope();
        return await read(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    private Task<List<MailPush>> WaitingAsync() => ReadAsync(db => db.MailPushes.AsNoTracking().ToListAsync(Ct));

    /// <summary>Until the queue looks like this, moving the clock by this much at every look.</summary>
    private async Task UntilAsync(Func<List<MailPush>, bool> done, TimeSpan step = default)
    {
        for (var looks = 0; looks < 400; looks++)
        {
            if (done(await WaitingAsync()))
            {
                return;
            }

            _time.Advance(step);
            await Task.Delay(25, Ct);
        }

        Assert.Fail("The queue never got there.");
    }

    [Fact]
    public async Task New_mail_reaches_the_phones_that_listen()
    {
        var (_, sam) = await AccountAsync(_factory);
        var (_, kim) = await AccountAsync(_factory, "Kim");
        var server = await TestMail.RegisterAsync(_factory, sam);
        var android = await TestMail.PhoneAsync(_factory, sam, "token-a");
        // Anyone with a mailbox on the server can listen, and not only its owner.
        var ios = await TestMail.PhoneAsync(_factory, kim, "token-i", "ios");
        var other = await TestMail.PhoneAsync(_factory, kim, "token-o");
        var first = await TestMail.SubscribeAsync(android, server, "sams-mailbox");
        var second = await TestMail.SubscribeAsync(ios, server, "kims-mailbox");
        await TestMail.SubscribeAsync(other, server, "kims-mailbox");

        var gone = await TestMail.SendAsync(server, "0193-message", first, second);
        var pushes = await _push.WaitForAsync(2);
        await UntilAsync(q => q.Count == 0);

        Assert.Empty(gone);
        Assert.Equal(2, _push.Received.Count);
        var toAndroid = pushes.Single(p => p.Token == "token-a");
        Assert.Equal(("New mail", "mail", "0193-message", "sams-mailbox", "mail", "android"), (toAndroid.Line, toAndroid.Category, toAndroid.ItemId, toAndroid.AccountTag, toAndroid.App, toAndroid.Platform));
        Assert.Equal("kims-mailbox", pushes.Single(p => p.Token == "token-i").AccountTag);
        Assert.NotNull(await ReadAsync(db => db.MailServers.Select(s => s.LastEventAt).SingleAsync(Ct)));
    }

    [Fact]
    public async Task A_burst_is_one_push_now_and_one_for_the_rest()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam), server);

        await TestMail.SendAsync(server, "m1", subscription);
        await _push.WaitForAsync(1);
        await UntilAsync(q => q.Count == 0);
        for (var i = 2; i <= 6; i++)
        {
            await TestMail.SendAsync(server, $"m{i}", subscription);
        }

        var waiting = Assert.Single(await WaitingAsync());
        Assert.Equal(("m6", 5), (waiting.MessageId, waiting.Events));
        Assert.Equal(_time.GetUtcNow().AddSeconds(10), waiting.DueAt, TimeSpan.FromMilliseconds(1));
        Assert.Single(_push.Received);
        await UntilAsync(q => q.Count == 0, TimeSpan.FromSeconds(1));
        Assert.Equal(["m1", "m6"], _push.Received.Select(p => p.ItemId));
    }

    [Fact]
    public async Task Mail_that_comes_while_a_push_is_on_its_way_gets_one_of_its_own()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam), server);
        _push.During = () => TestMail.SendAsync(server, "m2", subscription);

        await TestMail.SendAsync(server, "m1", subscription);
        await _push.WaitForAsync(1);
        await UntilAsync(q => q.Count == 0, TimeSpan.FromSeconds(1));

        Assert.Equal(["m1", "m2"], _push.Received.Select(p => p.ItemId));
    }

    [Fact]
    public async Task A_push_that_fails_is_tried_again_and_survives_a_restart()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam), server);
        _push.Result = PushSendResult.Failed;

        await TestMail.SendAsync(server, "m1", subscription);
        await UntilAsync(q => q is [{ Tries: 1 }]);
        Assert.Equal(_time.GetUtcNow().AddSeconds(15), Assert.Single(await WaitingAsync()).DueAt, TimeSpan.FromMilliseconds(1));
        _factory.Dispose();
        _push.Result = PushSendResult.Sent;
        _factory = Start();
        using var started = _factory.CreateClient();
        await UntilAsync(q => q.Count == 0, TimeSpan.FromSeconds(5));

        Assert.Equal(["m1", "m1"], _push.Received.Select(p => p.ItemId));
    }

    [Fact]
    public async Task After_an_hour_it_is_given_up()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam), server);
        _push.Result = PushSendResult.Failed;
        var start = _time.GetUtcNow();

        await TestMail.SendAsync(server, "m1", subscription);
        await UntilAsync(q => q.Count == 0, TimeSpan.FromSeconds(20));

        Assert.InRange(_time.GetUtcNow() - start, TimeSpan.FromHours(1), TimeSpan.FromHours(2));
        Assert.InRange(_push.Received.Count, 5, 15);
        Assert.Equal(1, await ReadAsync(db => db.MailSubscriptions.CountAsync(Ct)));
    }

    [Fact]
    public async Task A_phone_that_is_gone_loses_its_token_and_no_other()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam, "token-gone"), server);
        await TestMail.PhoneAsync(_factory, sam, "token-kept");
        _push.Result = PushSendResult.Unregistered;

        await TestMail.SendAsync(server, "m1", subscription);
        await _push.WaitForAsync(1);
        await UntilAsync(q => q.Count == 0);

        Assert.Equal(["token-kept"], await ReadAsync(db => db.PushDevices.Select(d => d.PushToken).ToListAsync(Ct)));
        await TestMail.SendAsync(server, "m2", subscription);
        await UntilAsync(q => q.Count == 0);
        Assert.Single(_push.Received);
    }

    [Fact]
    public async Task A_server_is_told_which_subscriptions_are_gone()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var other = await TestMail.RegisterAsync(_factory, sam, "Work");
        var phone = await TestMail.PhoneAsync(_factory, sam);
        var ended = await TestMail.SubscribeAsync(phone, server, "mailbox-1");
        var kept = await TestMail.SubscribeAsync(phone, server, "mailbox-2");
        var elsewhere = await TestMail.SubscribeAsync(phone, other, "mailbox-3");
        var unknown = Guid.NewGuid();

        Assert.Equal(HttpStatusCode.NoContent, (await phone.Client.DeleteAsync($"/api/v1/mail-subscriptions/{ended}", Ct)).StatusCode);
        var gone = await TestMail.SendAsync(server, "m1", ended, kept, elsewhere, unknown);
        await _push.WaitForAsync(1);
        await UntilAsync(q => q.Count == 0);

        Assert.Equal(new[] { ended, elsewhere, unknown }.Order(), gone.Order());
        Assert.Equal("mailbox-2", Assert.Single(_push.Received).AccountTag);
    }

    [Fact]
    public async Task Only_the_mail_app_listens_and_only_to_a_server_that_is_there()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var (waiting, _) = await TestMail.AddAsync(sam, "Not yet");
        var mail = await TestMail.PhoneAsync(_factory, sam);
        var runova = await TestPhones.SignInAsync(_factory, sam);

        await ProblemAssert.IsAsync(await TestMail.TrySubscribeAsync(runova.Client, server.ServerId), HttpStatusCode.Forbidden, "forbidden");
        await ProblemAssert.IsAsync(await TestMail.TrySubscribeAsync(mail.Client, Guid.NewGuid()), HttpStatusCode.NotFound, "not-found");
        await ProblemAssert.IsAsync(await TestMail.TrySubscribeAsync(mail.Client, waiting.GetProperty("serverId").GetGuid()), HttpStatusCode.NotFound, "not-found");
        await ProblemAssert.ValidationAsync(await TestMail.TrySubscribeAsync(mail.Client, server.ServerId, "sam@example.com"), "accountTag");
        await ProblemAssert.ValidationAsync(await TestMail.TrySubscribeAsync(mail.Client, server.ServerId, null), "accountTag");
        await ProblemAssert.ValidationAsync(await mail.Client.PostAsJsonAsync("/api/v1/mail-subscriptions", new { accountTag = "mailbox-1" }, Ct), "serverId");
    }

    [Fact]
    public async Task Listening_twice_is_the_same_subscription_and_nobody_ends_that_of_another()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var phone = await TestMail.PhoneAsync(_factory, sam, "token-1");
        var second = await TestMail.PhoneAsync(_factory, sam, "token-2");

        var first = await TestMail.SubscribeAsync(phone, server);
        var again = await TestMail.SubscribeAsync(phone, server);
        var theirs = await TestMail.SubscribeAsync(second, server);
        await second.Client.DeleteAsync($"/api/v1/mail-subscriptions/{first}", Ct);

        Assert.Equal(first, again);
        Assert.NotEqual(first, theirs);
        Assert.Equal(2, await ReadAsync(db => db.MailSubscriptions.CountAsync(Ct)));
    }

    [Fact]
    public async Task A_server_has_room_for_five_hundred_phones()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var phone = await TestMail.PhoneAsync(_factory, sam);
        var others = await TestMail.PhoneAsync(_factory, (await AccountAsync(_factory)).Client);
        await ReadAsync(async db =>
        {
            db.MailSubscriptions.AddRange(Enumerable.Range(0, 499).Select(i => new MailSubscription
            {
                MailServerId = server.Id,
                SessionId = others.SessionId,
                PublicId = Guid.NewGuid(),
                AccountTag = $"mailbox-x{i}",
                CreatedAt = _time.GetUtcNow(),
            }));
            return await db.SaveChangesAsync(Ct);
        });

        var last = await Task.WhenAll(Enumerable.Range(0, 3).Select(i => TestMail.TrySubscribeAsync(phone.Client, server.ServerId, $"mailbox-y{i}")));

        Assert.Single(last, r => r.StatusCode == HttpStatusCode.OK);
        await ProblemAssert.IsAsync(last.First(r => r.StatusCode != HttpStatusCode.OK), HttpStatusCode.Conflict, "conflict");
    }

    /// <summary>Or one person could take every place there is, and nobody else's phone would hear of mail (E168).</summary>
    [Fact]
    public async Task Nobody_takes_the_places_of_everybody()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var (_, kim) = await AccountAsync(_factory);
        var phones = new[] { await TestMail.PhoneAsync(_factory, kim, "kim-1"), await TestMail.PhoneAsync(_factory, kim, "kim-2") };

        for (var i = 0; i < 20; i++)
        {
            await TestMail.SubscribeAsync(phones[i % 2], server, $"mailbox-{i}");
        }

        foreach (var phone in phones)
        {
            await ProblemAssert.IsAsync(await TestMail.TrySubscribeAsync(phone.Client, server.ServerId, "mailbox-more"), HttpStatusCode.Conflict, "conflict");
        }

        // What is there goes on, and so do the others.
        await TestMail.SubscribeAsync(phones[0], server, "mailbox-0");
        await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam, "sam-1"), server);
    }

    [Fact]
    public async Task An_event_has_no_place_for_anything_about_the_message()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam), server);

        object[] refused =
        [
            new { events = new object[] { new { subscription, message = "m1", subject = "Your invoice" } } },
            new { events = new object[] { new { subscription, message = "m1" } }, from = "kim@example.com" },
            new { events = new object[] { new { subscription, message = "Your invoice from Kim" } } },
            new { events = new object[] { new { subscription, message = "'; DROP TABLE x; --" } } },
            new { events = new object[] { new { subscription, message = new string('a', 41) } } },
            new { events = new object[] { new { subscription } } },
            new { events = new object[] { new { message = "m1" } } },
            new { events = new object?[] { null } },
            new { events = Array.Empty<object>() },
            new { events = Enumerable.Repeat(new { subscription, message = "m1" }, 101) },
            new { },
        ];
        foreach (var body in refused)
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await TestMail.TrySendAsync(server, body)).StatusCode);
        }

        Assert.Empty(await WaitingAsync());
        Assert.Empty(_push.Received);
    }

    [Fact]
    public async Task A_server_asks_sixty_times_a_minute_at_most()
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var other = await TestMail.RegisterAsync(_factory, sam, "Work");
        for (var i = 0; i < 60; i++)
        {
            await TestMail.SendAsync(server, "m1", Guid.NewGuid());
        }

        await ProblemAssert.IsAsync(
            await TestMail.TrySendAsync(server, new { events = new[] { new { subscription = Guid.NewGuid(), message = "m1" } } }), HttpStatusCode.TooManyRequests, "rate-limited");
        await TestMail.SendAsync(other, "m1", Guid.NewGuid());
        _time.Advance(TimeSpan.FromMinutes(1));
        await TestMail.SendAsync(server, "m1", Guid.NewGuid());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task A_sign_in_that_is_over_gets_no_push(bool revoked)
    {
        var (_, sam) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, sam), server);
        var now = _time.GetUtcNow();
        await ReadAsync(db => db.AccountSessions.Where(s => s.Kind == AccountSessionKinds.Mail).ExecuteUpdateAsync(
            s => _ = revoked ? s.SetProperty(x => x.RevokedAt, now) : s.SetProperty(x => x.RefreshExpiresAt, now), Ct));

        await TestMail.SendAsync(server, "m1", subscription);
        await UntilAsync(q => q.Count == 0);

        Assert.Empty(_push.Received);
    }

    [Fact]
    public async Task A_disabled_account_gets_no_push()
    {
        var (_, sam) = await AccountAsync(_factory);
        var (kimUser, kim) = await AccountAsync(_factory, "Kim");
        var server = await TestMail.RegisterAsync(_factory, sam);
        var subscription = await TestMail.SubscribeAsync(await TestMail.PhoneAsync(_factory, kim), server);
        await ReadAsync(db => db.Users.Where(u => u.Id == kimUser.Id).ExecuteUpdateAsync(u => u.SetProperty(x => x.DisabledAt, _time.GetUtcNow()), Ct));

        await TestMail.SendAsync(server, "m1", subscription);
        await UntilAsync(q => q.Count == 0);

        Assert.Empty(_push.Received);
    }
}
