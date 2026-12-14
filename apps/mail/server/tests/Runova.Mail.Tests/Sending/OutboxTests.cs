using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Api;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Sending;

/// <summary>From Send to gone: at once, later, taken back, and with everything that can go wrong on the way.</summary>
public sealed class OutboxTests
{
    private static readonly string[] _kinds = [ProviderKinds.Resend, ProviderKinds.SendGrid, ProviderKinds.Brevo];

    public static TheoryData<string> Providers => [.. _kinds];

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static HttpResponseMessage Busy(int seconds)
    {
        var answer = FakeSenders.Json(HttpStatusCode.TooManyRequests, new { message = "Too many requests" });
        answer.Headers.RetryAfter = new RetryConditionHeaderValue(TimeSpan.FromSeconds(seconds));
        return answer;
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public async Task A_message_goes_out_and_is_in_sent(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        var draft = await world.SendsAsync(await world.WritesAsync());

        var mail = Assert.Single(world.Senders.Sent);
        Assert.Equal(provider, mail.Provider);
        Assert.Equal(("sent", "sent"), ((await world.RowAsync(draft.Id)).SendState, await world.FolderOfAsync(draft.Id)));
        var shown = await world.Sam.MessageAsync(draft.Id);
        Assert.Equal(("kim@example.org", "sent"), (Assert.Single(shown.Deliveries).Address, shown.Deliveries[0].State));
        Assert.Contains("Hello", shown.Html, StringComparison.Ordinal);
        Assert.Equal((0, 1), ((await world.Sam.FolderAsync("drafts")).Total, (await world.Sam.FolderAsync("sent")).Total));
        // The raw message is there now, the draft is not, and nothing else is left in the store.
        Assert.Equal(HttpStatusCode.OK, (await world.Sam.Client.GetAsync($"/api/v1/mail/messages/{draft.Id}/raw", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await world.Sam.Client.GetAsync($"/api/v1/mail/drafts/{draft.Id}", Cancel)).StatusCode);
        Assert.Equal(2, world.Mail.Store.Names.Count);
        Assert.Equal(shown.Summary.Size, (await world.Sam.MailboxAsync()).UsedBytes);
        Assert.Equal(["Plans"], await world.Sam.SearchAsync("hello"));
    }

    /// <summary>
    /// A stolen password must not make a spammer of the server, so what went out counts for the day
    /// whatever is done to the message afterwards (E168).
    /// </summary>
    [Fact]
    public async Task A_message_that_went_out_counts_after_it_was_deleted()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.SendsAsync(await world.WritesAsync());
        var sent = (await world.Sam.MessageAsync(draft.Id)).Summary;
        await world.Sam.DoAsync("trash", sent);
        await world.Sam.DoAsync("delete", sent);

        var again = await world.Sam.Client.PutAsJsonAsync(
            $"/api/v1/mail/drafts/{draft.Id}", new { version = 0, to = new[] { new { address = "lee@example.org" } }, subject = "More", html = "<p>x</p>" }, Cancel);

        Assert.Equal("already-sent", await again.ProblemAsync());
        Assert.Equal("kim@example.org", Assert.Single((await world.OutgoingAsync(draft.Id)).Recipients).Address);
    }

    /// <summary>AC1: the phone did not get the answer and sends the request again.</summary>
    [Fact]
    public async Task Pressing_twice_sends_once()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync();

        var answers = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => world.PressSendAsync(draft)));
        await world.RunAsync();
        var late = await world.PressSendAsync(draft);

        Assert.All(answers, answer => Assert.Equal(HttpStatusCode.OK, answer.StatusCode));
        Assert.Equal("sent", (await SendingWorld.ReadAsync<SendStateDto>(late)).SendState);
        Assert.Single(world.Senders.Sent);
    }

    /// <summary>Changed on the computer, and Send pressed on a phone that still shows what it was.</summary>
    [Fact]
    public async Task What_somebody_does_not_see_is_not_sent()
    {
        await using var world = await SendingWorld.StartAsync();
        var old = await world.WritesAsync(html: "<p>Old words</p>");
        var current = await world.WritesAsync(html: "<p>New words</p>", id: old.Id, version: old.Version);

        Assert.Equal("conflict", await (await world.PressSendAsync(old)).ProblemAsync());
        Assert.Equal("conflict", await (await world.PressSendAsync(current with { Version = current.Version + 1 })).ProblemAsync());
        await world.RunAsync();
        Assert.Empty(world.Senders.Sent);

        await world.SendsAsync(current);
        Assert.Single(world.Senders.Sent);
    }

    [Fact]
    public async Task It_can_be_taken_back_for_a_while()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync();

        var pressed = await SendingWorld.ReadAsync<SendStateDto>(await world.PressSendAsync(draft, undoSeconds: 10));
        Assert.Equal("scheduled", pressed.SendState);
        await world.LaterAsync(TimeSpan.FromSeconds(9));
        Assert.Empty(world.Senders.Sent);
        // Not while it waits.
        Assert.Equal("already-sent", await (await world.Sam.Client.PutAsJsonAsync($"/api/v1/mail/drafts/{draft.Id}", new { version = 1, subject = "Other" }, Cancel)).ProblemAsync());

        Assert.Equal("draft", (await SendingWorld.ReadAsync<SendStateDto>(await world.TakeBackAsync(draft))).SendState);
        await world.LaterAsync(TimeSpan.FromMinutes(5));
        Assert.Empty(world.Senders.Sent);
        // It can be changed and sent after all.
        var changed = await world.WritesAsync("Better plans", id: draft.Id, version: 1);
        await world.SendsAsync(changed);
        Assert.Equal("Better plans", Assert.Single(world.Senders.Sent).Body.GetProperty("subject").GetString());
        Assert.Equal("already-sent", await (await world.TakeBackAsync(draft)).ProblemAsync());
    }

    [Fact]
    public async Task It_goes_at_its_time()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync();
        var at = world.Factory.Time.GetUtcNow().AddHours(5).ToUnixTimeMilliseconds();

        var pressed = await SendingWorld.ReadAsync<SendStateDto>(await world.PressSendAsync(draft, at: at));
        Assert.Equal(("scheduled", at), (pressed.SendState, pressed.SendAt));
        await world.LaterAsync(TimeSpan.FromHours(4.9));
        Assert.Empty(world.Senders.Sent);
        await world.LaterAsync(TimeSpan.FromHours(0.2));

        Assert.Single(world.Senders.Sent);
        // The time on it is when it went, not when it was written.
        Assert.True((await world.Sam.MessageAsync(draft.Id)).Summary.SentAt >= at - 1000);
    }

    [Fact]
    public async Task One_that_waits_and_is_thrown_away_does_not_go()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync();
        await world.PressSendAsync(draft, undoSeconds: 30);

        await world.Sam.DoAsync(new { action = "trash", messageIds = new[] { draft.Id } });
        await world.LaterAsync(TimeSpan.FromMinutes(5));

        Assert.Empty(world.Senders.Sent);
        Assert.Equal("conflict", await (await world.PressSendAsync(draft)).ProblemAsync());
    }

    /// <summary>The worker runs by itself, without anybody calling it.</summary>
    [Fact]
    public async Task The_server_sends_by_itself()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync();
        await SendingWorld.ReadAsync<SendStateDto>(await world.PressSendAsync(draft));

        for (var i = 0; i < 200 && (await world.RowAsync(draft.Id)).SendState != "sent"; i++)
        {
            await Task.Delay(50, Cancel);
        }

        Assert.Equal("sent", (await world.RowAsync(draft.Id)).SendState);
    }

    [Fact]
    public async Task People_of_this_server_get_it_here()
    {
        await using var world = await SendingWorld.StartAsync();
        var kim = await MailPerson.JoinAsync(world.Mail, "kim@example.com");
        var draft = await world.SendsAsync(await world.WritesAsync(to: ["kim@example.com"], bcc: ["sam@example.com"]));

        Assert.Empty(world.Senders.Sent);
        var got = Assert.Single(await world.Mail.MessagesAsync(kim.Mailbox.Id));
        Assert.Equal(("inbox", "pass", false), (await world.Mail.FolderOfAsync(got), got.Dmarc, got.IsRead));
        // AC3: nobody but the sender sees who else got it.
        Assert.Empty(got.Recipients.Bcc);
        Assert.DoesNotContain("sam@example.com>, ", await kim.Client.GetStringAsync($"/api/v1/mail/messages/{got.Id}/raw", Cancel), StringComparison.Ordinal);
        Assert.Equal("sam@example.com", Assert.Single((await world.Sam.MessageAsync(draft.Id)).Bcc).Address);
        // One for themselves is in the inbox too, in the same conversation.
        Assert.Equal(1, (await world.Sam.FolderAsync("inbox")).Total);
        Assert.Single((await world.Sam.GetAsync<ThreadPageDto>("/threads")).Items);
        Assert.All((await world.Sam.MessageAsync(draft.Id)).Deliveries, d => Assert.Equal("delivered", d.State));
    }

    /// <summary>The To line everybody sees has to be right, so it goes one way for all.</summary>
    [Fact]
    public async Task With_anybody_elsewhere_all_of_it_goes_through_the_provider()
    {
        await using var world = await SendingWorld.StartAsync();
        var kim = await MailPerson.JoinAsync(world.Mail, "kim@example.com");
        await world.SendsAsync(await world.WritesAsync(to: ["kim@example.com", "lee@example.org"]));

        Assert.Equal(2, Assert.Single(world.Senders.Sent).Body.GetProperty("to").GetArrayLength());
        Assert.Empty(await world.Mail.MessagesAsync(kim.Mailbox.Id));
    }

    [Fact]
    public async Task A_full_mailbox_here_is_tried_again_and_then_given_up()
    {
        await using var world = await SendingWorld.StartAsync();
        var kim = await MailPerson.JoinAsync(world.Mail, "kim@example.com");
        var lee = await MailPerson.JoinAsync(world.Mail, "lee@example.com");
        Task QuotaAsync(Guid mailbox, long? bytes) => world.Factory.WithDbAsync(db =>
            db.Mailboxes.Where(m => m.Id == mailbox).ExecuteUpdateAsync(set => set.SetProperty(m => m.QuotaBytes, bytes), Cancel));
        await QuotaAsync(kim.Mailbox.Id, 1);
        await QuotaAsync(lee.Mailbox.Id, 1);

        var draft = await world.SendsAsync(await world.WritesAsync(to: ["kim@example.com", "lee@example.com", "sam@example.com"]));
        Assert.Equal(["waiting", "waiting", "delivered"], (await world.OutgoingAsync(draft.Id)).Recipients.Select(r => r.State));
        Assert.Equal("sent", await world.FolderOfAsync(draft.Id));

        await QuotaAsync(kim.Mailbox.Id, null);
        await world.LaterAsync(TimeSpan.FromMinutes(2));
        Assert.Single(await world.Mail.MessagesAsync(kim.Mailbox.Id));
        await world.LaterAsync(TimeSpan.FromDays(3));

        var message = await world.Sam.MessageAsync(draft.Id);
        Assert.Equal(["delivered", "bounced", "delivered"], message.Deliveries.Select(d => d.State));
        Assert.Equal("bounced", message.Summary.SendState);
        Assert.Contains("lee@example.com", message.Summary.SendProblem, StringComparison.Ordinal);
        Assert.Null((await world.OutgoingAsync(draft.Id)).DueAt);
        // Nobody got it twice.
        Assert.Single(await world.Mail.MessagesAsync(kim.Mailbox.Id));
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public async Task When_the_provider_is_busy_it_waits_as_long_as_it_is_told(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        world.Senders.Instead.Add(("/mail", () => Busy(600)));
        world.Senders.Instead.Add(("/emails", () => Busy(600)));
        world.Senders.Instead.Add(("/smtp/email", () => Busy(600)));

        var draft = await world.SendsAsync(await world.WritesAsync());
        var row = await world.RowAsync(draft.Id);
        Assert.Equal(("sending", "drafts"), (row.SendState, await world.FolderOfAsync(draft.Id)));
        Assert.Contains("had enough mail", row.SendProblem, StringComparison.Ordinal);
        await world.LaterAsync(TimeSpan.FromMinutes(9));
        Assert.Empty(world.Senders.Sent);
        await world.LaterAsync(TimeSpan.FromMinutes(2));

        Assert.Single(world.Senders.Sent);
        Assert.Null((await world.RowAsync(draft.Id)).SendProblem);
    }

    /// <summary>AC4.</summary>
    [Fact]
    public async Task One_that_is_refused_is_back_in_drafts_with_the_reason()
    {
        await using var world = await SendingWorld.StartAsync();
        var pdf = new byte[100];
        var draft = await world.WritesAsync();
        await world.Sam.Client.PostAsync($"/api/v1/mail/drafts/{draft.Id}/files?name=a.pdf&type=application/pdf", new ByteArrayContent(pdf), Cancel);
        world.Senders.Instead.Add(("POST /emails", () => FakeSenders.Json(HttpStatusCode.UnprocessableEntity, new { name = "validation_error", message = "Your key " + FakeSenders.ResendKey + " says no to .exe" })));

        await world.SendsAsync(draft);

        var row = await world.RowAsync(draft.Id);
        Assert.Equal(("failed", "drafts"), (row.SendState, await world.FolderOfAsync(draft.Id)));
        Assert.Contains("says no to .exe", row.SendProblem, StringComparison.Ordinal);
        // AC6.
        Assert.DoesNotContain(FakeSenders.ResendKey, row.SendProblem, StringComparison.Ordinal);
        await world.LaterAsync(TimeSpan.FromDays(1));
        Assert.Empty(world.Senders.Sent);

        // Still whole, and good to go again.
        Assert.Single((await world.Sam.GetAsync<DraftDto>($"/drafts/{draft.Id}")).Files);
        await world.SendsAsync(draft);
        Assert.Equal(1, Assert.Single(world.Senders.Sent).Body.GetProperty("attachments").GetArrayLength());
    }

    /// <summary>AC1: the answer is lost after the provider took the message.</summary>
    [Theory]
    [InlineData(ProviderKinds.Resend)]
    [InlineData(ProviderKinds.Brevo)]
    public async Task A_lost_answer_is_asked_for_again_and_nothing_goes_twice(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        world.Senders.LoseAnswers = 2;

        var draft = await world.SendsAsync(await world.WritesAsync());
        Assert.Equal("sending", (await world.RowAsync(draft.Id)).SendState);
        // It may be out, so it cannot be taken back.
        Assert.Equal("already-sent", await (await world.TakeBackAsync(draft)).ProblemAsync());
        await world.LaterAsync(TimeSpan.FromMinutes(2));
        await world.LaterAsync(TimeSpan.FromMinutes(5));

        Assert.Single(world.Senders.Sent);
        Assert.Equal("sent", (await world.RowAsync(draft.Id)).SendState);
    }

    /// <summary>SendGrid cannot tell a second try from a second message, so there is none.</summary>
    [Fact]
    public async Task Where_a_second_try_could_send_twice_the_person_decides()
    {
        await using var world = await SendingWorld.StartAsync(ProviderKinds.SendGrid);
        world.Senders.LoseAnswers = 1;

        var draft = await world.SendsAsync(await world.WritesAsync());
        // Told at once, and not only after some hours of waiting.
        Assert.Equal("failed", (await world.RowAsync(draft.Id)).SendState);
        await world.LaterAsync(TimeSpan.FromDays(1));

        Assert.Single(world.Senders.Sent);
        var row = await world.RowAsync(draft.Id);
        Assert.Equal(("failed", "drafts"), (row.SendState, await world.FolderOfAsync(draft.Id)));
        Assert.Contains("may have gone out", row.SendProblem, StringComparison.Ordinal);

        // SendGrid says it did go out, and that settles it.
        await world.HappenedAsync(ProviderKinds.SendGrid, (await world.OutgoingAsync(draft.Id)).SendId, "delivered", "kim@example.org");
        Assert.Equal(("sent", "sent"), ((await world.RowAsync(draft.Id)).SendState, await world.FolderOfAsync(draft.Id)));
        Assert.Equal("delivered", Assert.Single((await world.OutgoingAsync(draft.Id)).Recipients).State);
    }

    /// <summary>After that time the provider has forgotten the key, and would send it again.</summary>
    [Fact]
    public async Task It_is_not_asked_again_after_the_provider_forgot()
    {
        await using var world = await SendingWorld.StartAsync();
        world.Senders.LoseAnswers = 1;
        var draft = await world.SendsAsync(await world.WritesAsync());

        // The server was off for a day.
        await world.LaterAsync(TimeSpan.FromHours(24));

        Assert.Single(world.Senders.Sent);
        Assert.Contains("may have gone out", (await world.RowAsync(draft.Id)).SendProblem, StringComparison.Ordinal);
    }

    /// <summary>A "busy" after a lost answer says nothing about the try before it.</summary>
    [Fact]
    public async Task A_busy_provider_does_not_make_a_lost_answer_forgotten()
    {
        await using var world = await SendingWorld.StartAsync();
        world.Senders.LoseAnswers = 1;
        var draft = await world.SendsAsync(await world.WritesAsync());
        world.Senders.Instead.Add(("POST /emails", () => Busy(1)));
        await world.LaterAsync(TimeSpan.FromMinutes(1.5));

        Assert.Equal("already-sent", await (await world.TakeBackAsync(draft)).ProblemAsync());
        await world.LaterAsync(TimeSpan.FromHours(24));
        Assert.Single(world.Senders.Sent);
        Assert.Equal("failed", (await world.RowAsync(draft.Id)).SendState);
    }

    /// <summary>The file store goes away right after the provider took the message.</summary>
    [Theory]
    [MemberData(nameof(Providers))]
    public async Task What_the_provider_took_gets_into_sent_however_long_it_takes(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        var draft = await world.WritesAsync();
        var gate = new TaskCompletionSource();
        world.Senders.Hold = gate.Task;
        await SendingWorld.ReadAsync<SendStateDto>(await world.PressSendAsync(draft));
        var running = world.RunAsync();
        for (var i = 0; i < 200 && (await world.OutgoingAsync(draft.Id)).HandedAt is null; i++)
        {
            await Task.Delay(20, Cancel);
        }

        world.Mail.Store.Down = true;
        gate.SetResult();
        await running;
        Assert.Equal(("sending", "drafts"), ((await world.RowAsync(draft.Id)).SendState, await world.FolderOfAsync(draft.Id)));
        world.Mail.Store.Down = false;
        await world.LaterAsync(TimeSpan.FromDays(3));

        Assert.Single(world.Senders.Sent);
        Assert.Equal(("sent", "sent"), ((await world.RowAsync(draft.Id)).SendState, await world.FolderOfAsync(draft.Id)));
    }

    [Fact]
    public async Task A_key_that_was_taken_back_holds_mail_until_there_is_a_new_one()
    {
        await using var world = await SendingWorld.StartAsync();
        world.Senders.BadKeys.Add(FakeSenders.ResendKey);
        var draft = await world.SendsAsync(await world.WritesAsync());

        Assert.Equal("sending", (await world.RowAsync(draft.Id)).SendState);
        Assert.Contains("does not accept the key", (await world.ProvidersAsync())[0].Problem, StringComparison.Ordinal);
        Assert.Equal("draft", (await SendingWorld.ReadAsync<SendStateDto>(await world.TakeBackAsync(draft))).SendState);

        await world.SendsAsync(draft);
        world.Senders.BadKeys.Clear();
        await world.LaterAsync(TimeSpan.FromMinutes(2));
        Assert.Single(world.Senders.Sent);
        Assert.Null((await world.ProvidersAsync())[0].Problem);
    }

    [Fact]
    public async Task After_two_days_it_gives_up_and_says_so()
    {
        await using var world = await SendingWorld.StartAsync();
        world.Senders.BadKeys.Add(FakeSenders.ResendKey);
        var draft = await world.SendsAsync(await world.WritesAsync());
        for (var hour = 0; hour < 60; hour++)
        {
            await world.LaterAsync(TimeSpan.FromHours(1));
        }

        var row = await world.RowAsync(draft.Id);
        Assert.Equal("failed", row.SendState);
        Assert.Contains("two days", row.SendProblem, StringComparison.Ordinal);
        Assert.InRange(world.Senders.Requests.Count(r => r == "POST /emails"), 10, 30);
    }

    [Fact]
    public async Task Without_a_provider_it_says_so_at_once()
    {
        await using var world = await SendingWorld.StartAsync(provider: null);
        var draft = await world.WritesAsync();

        Assert.Equal("sending-not-set-up", await (await world.PressSendAsync(draft)).ProblemAsync());
        Assert.Equal("draft", (await world.RowAsync(draft.Id)).SendState);
        // Between people here it needs none.
        await world.SendsAsync(await world.WritesAsync(to: ["sam@example.com"]));
        Assert.Equal(1, (await world.Sam.FolderAsync("inbox")).Total);
    }

    [Theory]
    [InlineData("to", "not an address")]
    [InlineData("cc", "a@b")]
    [InlineData("bcc", "kim@example.org, boss@example.org")]
    [InlineData("to", "nobody@example.com")]
    public async Task An_address_that_can_not_be_right_is_said_before_it_goes(string field, string address)
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync(to: field == "to" ? [address] : null, cc: field == "cc" ? [address] : null, bcc: field == "bcc" ? [address] : null);

        var answer = await world.PressSendAsync(draft);

        Assert.Equal("validation-failed", await answer.ProblemAsync());
        Assert.Contains(address.ToLowerInvariant(), await answer.Content.ReadAsStringAsync(Cancel), StringComparison.Ordinal);
        Assert.Equal("draft", (await world.RowAsync(draft.Id)).SendState);
    }

    [Fact]
    public async Task There_are_limits()
    {
        await using var world = await SendingWorld.StartAsync();
        static string[] People(int count) => [.. Enumerable.Range(0, count).Select(i => $"p{i}@example.org")];

        Assert.Equal("validation-failed", await (await world.PressSendAsync(await world.WritesAsync(to: []))).ProblemAsync());
        Assert.Equal("validation-failed", await (await world.PressSendAsync(await world.WritesAsync(to: People(51)))).ProblemAsync());
        Assert.Equal("validation-failed", await (await world.PressSendAsync(await world.WritesAsync(), undoSeconds: 61)).ProblemAsync());
        Assert.Equal("validation-failed", await (await world.PressSendAsync(await world.WritesAsync(), at: long.MaxValue)).ProblemAsync());
        for (var i = 0; i < 10; i++)
        {
            await world.SendsAsync(await world.WritesAsync(to: People(50)));
        }

        Assert.Equal("rate-limited", await (await world.PressSendAsync(await world.WritesAsync())).ProblemAsync());
        await world.LaterAsync(TimeSpan.FromHours(25));
        Assert.Equal(HttpStatusCode.OK, (await world.PressSendAsync(await world.WritesAsync())).StatusCode);
    }

    /// <summary>AC2: the address was theirs when they wrote it.</summary>
    [Fact]
    public async Task An_address_taken_away_meanwhile_can_not_send()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.WritesAsync();
        await world.Factory.WithDbAsync(db => db.Addresses.ExecuteDeleteAsync(Cancel));

        Assert.Equal(HttpStatusCode.Forbidden, (await world.PressSendAsync(draft)).StatusCode);
    }

    [Fact]
    public async Task Nobody_sends_or_takes_back_the_mail_of_another()
    {
        await using var world = await SendingWorld.StartAsync();
        var kim = await MailPerson.JoinAsync(world.Mail, "kim@example.com");
        var draft = await world.WritesAsync();

        Assert.Equal(HttpStatusCode.NotFound, (await world.PressSendAsync(draft, who: kim)).StatusCode);
        await world.PressSendAsync(draft, undoSeconds: 10);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.PostAsync($"/api/v1/mail/drafts/{draft.Id}/cancel", null, Cancel)).StatusCode);
        // A message that came in is no draft.
        var got = await world.Sam.GetsAsync("in@x");
        Assert.Equal(HttpStatusCode.NotFound, (await world.Sam.Client.PostAsJsonAsync($"/api/v1/mail/drafts/{got.Id}/send", new { version = 0 }, Cancel)).StatusCode);
    }

    /// <summary>AC8, for a provider that says its id at once and one that says it in an event.</summary>
    [Theory]
    [InlineData(ProviderKinds.Brevo)]
    [InlineData(ProviderKinds.Resend)]
    public async Task An_answer_finds_its_conversation_when_the_provider_changed_the_id(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        var draft = await world.SendsAsync(await world.WritesAsync("Lunch?"));
        await world.HappenedAsync(provider, (await world.OutgoingAsync(draft.Id)).SendId, "delivered", "kim@example.org");
        var theirs = (await world.RowAsync(draft.Id)).OtherHeaderId!;
        Assert.NotNull(theirs);

        var answer = await world.Sam.GetsAsync("answer@x", subject: "Something else", headers: [$"In-Reply-To: <{theirs}>"]);
        Assert.Equal((await world.RowAsync(draft.Id)).ThreadId, answer.ThreadId);

        // And our answer to that names ids the other side has seen.
        var reply = await world.SendsAsync(await world.WritesAsync("Re: Something else", answersId: answer.Id));
        Assert.Equal(answer.ThreadId, (await world.RowAsync(reply.Id)).ThreadId);
        var headers = world.Senders.Sent[^1].Body.GetProperty("headers");
        Assert.Equal("<answer@x>", headers.GetProperty("In-Reply-To").GetString());
        Assert.Equal($"<{theirs}> <answer@x>", headers.GetProperty("References").GetString());
        Assert.True((await world.RowAsync(answer.Id)).IsAnswered);
    }

    [Theory]
    [MemberData(nameof(Providers))]
    public async Task What_became_of_it_is_shown_for_each_person(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        var draft = await world.SendsAsync(await world.WritesAsync(to: ["kim@example.org", "gone@example.org"]));
        var sendId = (await world.OutgoingAsync(draft.Id)).SendId;

        await world.HappenedAsync(provider, sendId, "delayed", "kim@example.org");
        await world.HappenedAsync(provider, sendId, "delivered", "Kim@Example.org");
        await world.HappenedAsync(provider, sendId, "bounced", "gone@example.org", "550 No such user\r\nhere");
        // Late and twice.
        await world.HappenedAsync(provider, sendId, "delayed", "kim@example.org");
        await world.HappenedAsync(provider, sendId, "delivered", "gone@example.org");

        var message = await world.Sam.MessageAsync(draft.Id);
        Assert.Equal([("kim@example.org", "delivered"), ("gone@example.org", "bounced")], message.Deliveries.Select(d => (d.Address, d.State)));
        Assert.Equal("550 No such user  here", message.Deliveries[1].Detail);
        Assert.Equal("bounced", message.Summary.SendState);
        Assert.Contains("gone@example.org did not get it", message.Summary.SendProblem, StringComparison.Ordinal);

        await world.HappenedAsync(provider, sendId, "complained", "kim@example.org");
        Assert.Equal("complained", (await world.Sam.MessageAsync(draft.Id)).Deliveries[0].State);
    }

    /// <summary>AC5.</summary>
    [Theory]
    [MemberData(nameof(Providers))]
    public async Task An_event_that_is_not_signed_changes_nothing(string provider)
    {
        await using var world = await SendingWorld.StartAsync(provider);
        var draft = await world.SendsAsync(await world.WritesAsync());
        var sendId = (await world.OutgoingAsync(draft.Id)).SendId;
        var url = new Uri(world.Senders.Hooks.Single().Url).PathAndQuery;
        var body = $$$"""{"type":"email.bounced","event":"hard_bounce","email":"kim@example.org","data":{"to":["kim@example.org"],"tags":{"runova_send":"{{{sendId:N}}}"}},"tags":["runova-send-{{{sendId:N}}}"]}""";

        var plain = new HttpRequestMessage(HttpMethod.Post, url) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        var changed = world.Senders.Event(provider, url, body, brevoSecret: "not-it");
        changed.Content = new StringContent(body + " ", Encoding.UTF8, "application/json");
        var elsewhere = world.Senders.Event(provider, $"/hooks/{Guid.NewGuid():N}", body);

        Assert.Equal("unauthorized", await (await world.Factory.App().SendAsync(plain, Cancel)).ProblemAsync());
        Assert.Equal("unauthorized", await (await world.Factory.App().SendAsync(changed, Cancel)).ProblemAsync());
        Assert.Equal("unauthorized", await (await world.Factory.App().SendAsync(elsewhere, Cancel)).ProblemAsync());
        Assert.Equal("sent", (await world.RowAsync(draft.Id)).SendState);
    }

    /// <summary>Each provider can only speak about what went out through it.</summary>
    [Fact]
    public async Task An_event_of_another_provider_changes_nothing()
    {
        await using var world = await SendingWorld.StartAsync();
        var draft = await world.SendsAsync(await world.WritesAsync());
        await world.ConnectedAsync(ProviderKinds.SendGrid);
        var sendId = (await world.OutgoingAsync(draft.Id)).SendId;

        await world.HappenedAsync(ProviderKinds.SendGrid, sendId, "bounced", "kim@example.org", "No such person");
        Assert.Equal("sent", (await world.RowAsync(draft.Id)).SendState);
        Assert.NotEqual("bounced", Assert.Single((await world.OutgoingAsync(draft.Id)).Recipients).State);

        await world.HappenedAsync(ProviderKinds.Resend, sendId, "bounced", "kim@example.org", "No such person");
        Assert.Equal("bounced", Assert.Single((await world.OutgoingAsync(draft.Id)).Recipients).State);
    }

    /// <summary>Anybody with an account at the provider can make it send odd things.</summary>
    [Theory]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("{\"type\":5,\"data\":[1]}")]
    [InlineData("{\"type\":\"email.bounced\",\"data\":{\"to\":\"x\",\"tags\":\"y\",\"bounce\":7}}")]
    [InlineData("{\"type\":\"email.delivered\",\"data\":{\"to\":[null],\"email_id\":\"'; DROP TABLE Outgoing; --\"}}")]
    public async Task An_odd_event_does_no_harm(string body)
    {
        await using var world = await SendingWorld.StartAsync();
        var url = new Uri(world.Senders.Hooks.Single().Url).PathAndQuery;

        Assert.Equal(HttpStatusCode.NoContent, (await world.Factory.App().SendAsync(world.Senders.Event("resend", url, body), Cancel)).StatusCode);
    }

    /// <summary>A provider can be faster with its events than with its answer.</summary>
    [Fact]
    public async Task An_event_that_overtakes_the_answer_is_not_lost()
    {
        await using var world = await SendingWorld.StartAsync();
        world.Senders.LoseAnswers = 1;
        var draft = await world.SendsAsync(await world.WritesAsync());

        await world.HappenedAsync(ProviderKinds.Resend, (await world.OutgoingAsync(draft.Id)).SendId, "bounced", "kim@example.org", "Full");
        await world.LaterAsync(TimeSpan.FromMinutes(2));

        Assert.Equal(("bounced", "sent"), ((await world.RowAsync(draft.Id)).SendState, await world.FolderOfAsync(draft.Id)));
    }

    /// <summary>A phone on a slow line uploads in chunks, and the in-memory server has no limits to run into.</summary>
    [Fact]
    public async Task Big_files_get_through_the_real_web_server()
    {
        await using var world = new MailWorld(MailFactory.OnRealPort());
        await world.PersonAsync("sam@example.com");
        using var client = new HttpClient { BaseAddress = world.Factory.RealAddress };
        var signedIn = await client.PostAsJsonAsync(
            "/api/v1/auth/tokens", new { email = "sam@example.com", password = MailFactory.Password, client = "android", deviceName = "Phone" }, Cancel);
        client.DefaultRequestHeaders.Authorization = new("Bearer", (await signedIn.Content.ReadFromJsonAsync<Runova.Mail.Accounts.TokensDto>(Cancel))!.AccessToken);
        var id = Guid.CreateVersion7();
        // Two megabytes of text, which is more than any other request may have.
        var saved = await client.PutAsJsonAsync($"/api/v1/mail/drafts/{id}", new { version = 0, subject = "Big", html = new string('x', 2 * 1024 * 1024) }, Cancel);
        Assert.True(saved.IsSuccessStatusCode, await saved.Content.ReadAsStringAsync(Cancel));

        async Task<HttpStatusCode> UploadAsync(int size)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/mail/drafts/{id}/files?name=big.bin") { Content = new ByteArrayContent(new byte[size]) };
            request.Headers.TransferEncodingChunked = true;
            return (await client.SendAsync(request, Cancel)).StatusCode;
        }

        Assert.Equal(HttpStatusCode.OK, await UploadAsync((int)Drafts.MaxFileBytes));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, await UploadAsync((int)Drafts.MaxFileBytes + 1));
    }

    [Fact]
    public async Task What_became_of_deleted_mail_is_forgotten()
    {
        await using var world = await SendingWorld.StartAsync();
        var gone = await world.SendsAsync(await world.WritesAsync());
        var kept = await world.SendsAsync(await world.WritesAsync());
        await world.Sam.DoAsync(new { action = "trash", messageIds = new[] { gone.Id } });
        await world.Sam.DoAsync(new { action = "delete", messageIds = new[] { gone.Id } });
        world.Factory.Time.Advance(TimeSpan.FromDays(3));

        await using (var scope = world.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<MailSweep>().RunAsync(Cancel);
        }

        Assert.Equal([kept.Id], await world.Factory.WithDbAsync(db => db.Outgoing.Select(o => o.Id).ToListAsync(Cancel)));
    }
}
