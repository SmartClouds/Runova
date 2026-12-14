using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Api;
using Runova.Mail.Spam;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Api;

public sealed class ChangingTests : IAsyncDisposable
{
    private readonly MailWorld _world = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    private static async Task<T> MadeAsync<T>(MailPerson person, string what, object body)
    {
        var response = await person.Client.PostAsJsonAsync("/api/v1/mail/" + what, body, Cancel);
        Assert.True(response.StatusCode == HttpStatusCode.Created, await response.Content.ReadAsStringAsync(Cancel));
        return (await response.Content.ReadFromJsonAsync<T>(Cancel))!;
    }

    private static async Task<string> WhereAsync(MailPerson person, MessageSummaryDto message)
    {
        var now = (await person.MessageAsync(message.Id)).Summary;
        return (await person.MailboxAsync()).Folders.Single(f => f.Id == now.FolderId).Name;
    }

    [Fact]
    public async Task Flags_go_on_and_off()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");

        await sam.DoAsync("read", message);
        await sam.DoAsync("star", message);
        var on = (await sam.MessageAsync(message.Id)).Summary;
        await sam.DoAsync("unread", message);
        await sam.DoAsync("unstar", message);
        var off = (await sam.MessageAsync(message.Id)).Summary;

        Assert.Equal((true, true, false, false), (on.IsRead, on.IsStarred, off.IsRead, off.IsStarred));
    }

    [Fact]
    public async Task An_action_on_a_conversation_reaches_every_message_in_it()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var first = await sam.GetsAsync("a@x");
        var second = await sam.GetsAsync("b@x", "Re: Hello", headers: "In-Reply-To: <a@x>");

        await sam.DoAsync(new { action = "archive", threadIds = new[] { first.ThreadId } });

        Assert.Equal("archive", await WhereAsync(sam, first));
        Assert.Equal("archive", await WhereAsync(sam, second));
    }

    /// <summary>Archiving a conversation must not pull the part somebody threw away back out.</summary>
    [Fact]
    public async Task An_action_on_a_conversation_leaves_its_trash_alone()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var gone = await sam.GetsAsync("a@x");
        await sam.DoAsync("trash", gone);
        await sam.GetsAsync("b@x", "Re: Hello", headers: "In-Reply-To: <a@x>");

        await sam.DoAsync(new { action = "archive", threadIds = new[] { gone.ThreadId } });

        Assert.Equal("trash", await WhereAsync(sam, gone));
    }

    /// <summary>One that is sorted already stays there when the inbox is cleared, and undo has to know what moved.</summary>
    [Fact]
    public async Task An_action_in_a_folder_moves_only_what_is_there_and_names_it()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var trips = await MadeAsync<FolderDto>(sam, "folders", new { name = "Trips" });
        var sorted = await sam.GetsAsync("a@x");
        await sam.DoAsync(new { action = "move", messageIds = new[] { sorted.Id }, folderId = trips.Id });
        var fresh = await sam.GetsAsync("b@x", "Re: Hello", headers: "In-Reply-To: <a@x>");

        var response = await sam.TryAsync(new { action = "archive", threadIds = new[] { fresh.ThreadId }, inFolderId = fresh.FolderId });

        var result = (await response.Content.ReadFromJsonAsync<ActionResultDto>(Cancel))!;
        Assert.Equal(1, result.Changed);
        Assert.Equal([new ChangedMessageDto(fresh.Id, fresh.FolderId)], result.Messages);
        Assert.Equal(("Trips", "archive"), (await WhereAsync(sam, sorted), await WhereAsync(sam, fresh)));
    }

    /// <summary>Somebody who looks into the trash can take a conversation from there to any folder.</summary>
    [Fact]
    public async Task A_conversation_moves_out_of_the_trash_when_it_is_meant_there()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var trips = await MadeAsync<FolderDto>(sam, "folders", new { name = "Trips" });
        var kept = await sam.GetsAsync("a@x");
        var gone = await sam.GetsAsync("b@x", "Re: Hello", headers: "In-Reply-To: <a@x>");
        await sam.DoAsync("trash", gone);
        var trash = (await sam.FolderAsync("trash")).Id;

        await sam.DoAsync(new { action = "move", threadIds = new[] { gone.ThreadId }, folderId = trips.Id });
        Assert.Equal(("Trips", "trash"), (await WhereAsync(sam, kept), await WhereAsync(sam, gone)));
        await sam.DoAsync(new { action = "move", threadIds = new[] { gone.ThreadId }, folderId = trips.Id, inFolderId = trash });
        Assert.Equal("Trips", await WhereAsync(sam, gone));
    }

    [Fact]
    public async Task Trash_and_back_returns_a_message_to_where_it_was()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var folder = await MadeAsync<FolderDto>(sam, "folders", new { name = "Trips" });
        var message = await sam.GetsAsync("a@x");
        await sam.DoAsync(new { action = "move", messageIds = new[] { message.Id }, folderId = folder.Id });

        await sam.DoAsync("trash", message);
        Assert.Equal("trash", await WhereAsync(sam, message));
        await sam.DoAsync("trash", message);
        await sam.DoAsync("restore", message);
        Assert.Equal("Trips", await WhereAsync(sam, message));

        await sam.DoAsync("trash", message);
        Assert.Equal(HttpStatusCode.NoContent, (await sam.Client.DeleteAsync($"/api/v1/mail/folders/{folder.Id}", Cancel)).StatusCode);
        await sam.DoAsync("restore", message);
        Assert.Equal("inbox", await WhereAsync(sam, message));
    }

    [Fact]
    public async Task Only_what_is_in_trash_or_spam_can_be_deleted_for_good()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var kept = await sam.GetsAsync("a@x");
        var gone = await sam.GetsAsync("b@x");
        await sam.DoAsync("trash", gone);

        await sam.DoAsync("delete", kept, gone);

        Assert.Equal(HttpStatusCode.OK, (await sam.Client.GetAsync($"/api/v1/mail/messages/{kept.Id}", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await sam.Client.GetAsync($"/api/v1/mail/messages/{gone.Id}", Cancel)).StatusCode);
        Assert.Equal(kept.Size, (await sam.MailboxAsync()).UsedBytes);
        Assert.Empty(await sam.SearchAsync("in:trash"));
    }

    [Fact]
    public async Task Trash_can_be_emptied_and_the_inbox_can_not()
    {
        var sam = await MailPerson.JoinAsync(_world);
        await sam.DoAsync("trash", await sam.GetsAsync("a@x"), await sam.GetsAsync("b@x"));
        await sam.GetsAsync("c@x");

        Assert.Equal(HttpStatusCode.OK, (await sam.Client.PostAsync($"/api/v1/mail/folders/{(await sam.FolderAsync("trash")).Id}/empty", null, Cancel)).StatusCode);
        Assert.Equal("conflict", await (await sam.Client.PostAsync($"/api/v1/mail/folders/{(await sam.FolderAsync("inbox")).Id}/empty", null, Cancel)).ProblemAsync());

        Assert.Equal((0, 1), ((await sam.FolderAsync("trash")).Total, (await sam.FolderAsync("inbox")).Total));
    }

    [Theory]
    [InlineData("fly")]
    [InlineData(null)]
    [InlineData("move")]
    [InlineData("label")]
    public async Task An_action_that_makes_no_sense_is_refused(string? action)
    {
        var sam = await MailPerson.JoinAsync(_world);

        Assert.Equal("validation-failed", await (await sam.TryAsync(new { action, messageIds = new[] { Guid.NewGuid() } })).ProblemAsync());
    }

    [Fact]
    public async Task An_action_needs_messages_and_not_too_many()
    {
        var sam = await MailPerson.JoinAsync(_world);

        Assert.Equal("validation-failed", await (await sam.TryAsync(new { action = "read" })).ProblemAsync());
        Assert.Equal("validation-failed", await (await sam.TryAsync(new { action = "read", messageIds = Enumerable.Range(0, 1_001).Select(_ => Guid.NewGuid()) })).ProblemAsync());
    }

    [Fact]
    public async Task Mail_can_not_be_moved_into_drafts_or_sent()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");

        foreach (var kind in new[] { "drafts", "sent" })
        {
            Assert.Equal("conflict", await (await sam.TryAsync(new { action = "move", messageIds = new[] { message.Id }, folderId = (await sam.FolderAsync(kind)).Id })).ProblemAsync());
        }
    }

    [Fact]
    public async Task Labels_go_on_off_and_away()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");
        var label = await MadeAsync<LabelDto>(sam, "labels", new { name = " Work ", color = "blue" });
        Assert.Equal("Work", label.Name);

        await sam.DoAsync(new { action = "label", messageIds = new[] { message.Id }, labelId = label.Id });
        await sam.DoAsync(new { action = "label", messageIds = new[] { message.Id }, labelId = label.Id });
        Assert.Equal(label.Id, Assert.Single((await sam.MessageAsync(message.Id)).Summary.LabelIds));

        await sam.DoAsync(new { action = "unlabel", messageIds = new[] { message.Id }, labelId = label.Id });
        Assert.Empty((await sam.MessageAsync(message.Id)).Summary.LabelIds);

        await sam.DoAsync(new { action = "label", messageIds = new[] { message.Id }, labelId = label.Id });
        Assert.Equal(HttpStatusCode.NoContent, (await sam.Client.DeleteAsync($"/api/v1/mail/labels/{label.Id}", Cancel)).StatusCode);
        Assert.Empty((await sam.MessageAsync(message.Id)).Summary.LabelIds);
        Assert.Empty((await sam.MailboxAsync()).Labels);
    }

    [Theory]
    [InlineData("labels", "{\"name\":\"\",\"color\":\"blue\"}", "validation-failed")]
    [InlineData("labels", "{\"name\":\"x\",\"color\":\"javascript:1\"}", "validation-failed")]
    [InlineData("labels", "{\"name\":\"taken\",\"color\":\"blue\"}", "conflict")]
    [InlineData("folders", "{\"name\":\"  \"}", "validation-failed")]
    [InlineData("folders", "{\"name\":\"TAKEN\"}", "conflict")]
    [InlineData("folders", "{\"name\":\"Inbox\"}", "conflict")]
    [InlineData("senders", "{\"sender\":\"not a sender\"}", "validation-failed")]
    [InlineData("rules", "{\"name\":\"x\",\"star\":true}", "validation-failed")]
    [InlineData("rules", "{\"name\":\"x\",\"fromContains\":\"a\"}", "validation-failed")]
    public async Task Bad_names_and_values_are_refused(string what, string json, string problem)
    {
        var sam = await MailPerson.JoinAsync(_world);
        await MadeAsync<LabelDto>(sam, "labels", new { name = "Taken", color = "blue" });
        await MadeAsync<FolderDto>(sam, "folders", new { name = "Taken" });

        var response = await sam.Client.PostAsync("/api/v1/mail/" + what, new StringContent(json, System.Text.Encoding.UTF8, "application/json"), Cancel);

        Assert.Equal(problem, await response.ProblemAsync());
    }

    [Fact]
    public async Task Folders_go_one_level_deep_and_the_built_in_ones_stay()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var trips = await MadeAsync<FolderDto>(sam, "folders", new { name = "Trips" });
        var rome = await MadeAsync<FolderDto>(sam, "folders", new { name = "Rome", parentId = trips.Id });
        var inbox = await sam.FolderAsync("inbox");

        Assert.Equal("conflict", await (await sam.Client.PostAsJsonAsync("/api/v1/mail/folders", new { name = "Hotel", parentId = rome.Id }, Cancel)).ProblemAsync());
        Assert.Equal("conflict", await (await sam.Client.PostAsJsonAsync("/api/v1/mail/folders", new { name = "In", parentId = inbox.Id }, Cancel)).ProblemAsync());
        Assert.Equal("conflict", await (await sam.Client.DeleteAsync($"/api/v1/mail/folders/{inbox.Id}", Cancel)).ProblemAsync());
        Assert.Equal("conflict", await (await sam.Client.PatchAsJsonAsync($"/api/v1/mail/folders/{inbox.Id}", new { name = "Mine" }, Cancel)).ProblemAsync());

        var renamed = await sam.Client.PatchAsJsonAsync($"/api/v1/mail/folders/{rome.Id}", new { name = "Roma" }, Cancel);
        Assert.Equal("Roma", (await renamed.Content.ReadFromJsonAsync<FolderDto>(Cancel))!.Name);
    }

    /// <summary>Deleting a folder is easy to do by mistake, so its mail lands where it can be got back.</summary>
    [Fact]
    public async Task A_deleted_folder_puts_its_mail_in_the_trash()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var trips = await MadeAsync<FolderDto>(sam, "folders", new { name = "Trips" });
        var rome = await MadeAsync<FolderDto>(sam, "folders", new { name = "Rome", parentId = trips.Id });
        var message = await sam.GetsAsync("a@x");
        await sam.DoAsync(new { action = "move", messageIds = new[] { message.Id }, folderId = rome.Id });

        Assert.Equal(HttpStatusCode.NoContent, (await sam.Client.DeleteAsync($"/api/v1/mail/folders/{trips.Id}", Cancel)).StatusCode);

        Assert.Equal("trash", await WhereAsync(sam, message));
        Assert.DoesNotContain((await sam.MailboxAsync()).Folders, f => f.Kind == "custom");
    }

    private Task<(int Spam, int Ham, int Words)> LearnedAsync() => _world.Factory.WithDbAsync(async db =>
    {
        var mailbox = await db.Mailboxes.SingleAsync(Cancel);
        return (mailbox.LearnedSpam, mailbox.LearnedHam, await db.SpamWords.CountAsync(w => w.Spam > 0, Cancel));
    });

    [Fact]
    public async Task Marking_spam_teaches_the_filter_and_taking_it_back_unteaches_it()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x", "Cheap pills", text: "casino bonus");

        await sam.DoAsync("spam", message);
        await sam.DoAsync("spam", message);
        Assert.Equal((1, 0, 4), await LearnedAsync());
        Assert.Equal("spam", await WhereAsync(sam, message));

        await sam.DoAsync("notSpam", message);
        Assert.Equal((0, 1, 0), await LearnedAsync());
        Assert.Equal("inbox", await WhereAsync(sam, message));
    }

    [Fact]
    public async Task After_enough_marks_the_next_one_like_it_goes_to_spam_by_itself()
    {
        var sam = await MailPerson.JoinAsync(_world);
        for (var i = 0; i < SpamFilter.MinTrained; i++)
        {
            await sam.DoAsync("spam", await sam.GetsAsync($"s{i}@x", $"Offer {i}", text: "cheap pills casino bonus winner lottery"));
            var good = await sam.GetsAsync($"h{i}@x", $"Plan {i}", text: "project meeting agenda tomorrow office report");
            await sam.DoAsync("spam", good);
            await sam.DoAsync("notSpam", good);
        }

        Assert.Equal("spam", await WhereAsync(sam, await sam.GetsAsync("next@x", "For you", text: "casino bonus: cheap pills for every lottery winner")));
        Assert.Equal("inbox", await WhereAsync(sam, await sam.GetsAsync("work@x", "Agenda", text: "the report for the project meeting tomorrow")));
    }

    [Fact]
    public async Task Marking_spam_works_while_the_files_are_away()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");
        _world.Store.Down = true;

        await sam.DoAsync("spam", message);

        _world.Store.Down = false;
        Assert.Equal("spam", await WhereAsync(sam, message));
        Assert.Equal((0, 0, 0), await LearnedAsync());
    }

    [Fact]
    public async Task A_blocked_sender_stays_out_until_taken_off_the_list()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var rule = await MadeAsync<SenderDto>(sam, "senders", new { sender = "Kim@Example.org", allow = false });
        Assert.Equal("kim@example.org", rule.Sender);
        Assert.Equal("spam", await WhereAsync(sam, await sam.GetsAsync("a@x")));

        // Saying the opposite about the same sender changes the one there is.
        await MadeAsync<SenderDto>(sam, "senders", new { sender = "kim@example.org", allow = true });
        var only = Assert.Single(await sam.GetAsync<List<SenderDto>>("/senders"));
        Assert.True(only.Allow);
        Assert.Equal("inbox", await WhereAsync(sam, await sam.GetsAsync("b@x")));

        Assert.Equal(HttpStatusCode.NoContent, (await sam.Client.DeleteAsync($"/api/v1/mail/senders/{only.Id}", Cancel)).StatusCode);
        Assert.Empty(await sam.GetAsync<List<SenderDto>>("/senders"));
    }

    [Fact]
    public async Task A_rule_can_be_made_changed_and_removed()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var rule = await MadeAsync<RuleDto>(sam, "rules", new { name = "Star Kim", fromContains = "kim", star = true });
        Assert.True((await sam.GetsAsync("a@x")).IsStarred);

        var changed = await sam.Client.PutAsJsonAsync($"/api/v1/mail/rules/{rule.Id}", new { name = "Read Kim", fromContains = "kim", markRead = true }, Cancel);
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        var second = await sam.GetsAsync("b@x");
        Assert.Equal((false, true), (second.IsStarred, second.IsRead));

        Assert.Equal(HttpStatusCode.NoContent, (await sam.Client.DeleteAsync($"/api/v1/mail/rules/{rule.Id}", Cancel)).StatusCode);
        Assert.Empty(await sam.GetAsync<List<RuleDto>>("/rules"));
        Assert.False((await sam.GetsAsync("c@x")).IsRead);
    }
}
