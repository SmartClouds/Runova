using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Api;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Sending;

/// <summary>Writing a message: saving, files, answers, and two devices at once.</summary>
public sealed class DraftTests : IAsyncLifetime
{
    private static readonly byte[] _png = Convert.FromBase64String("iVBORw0KGgo=");

    private readonly MailWorld _world = new();
    private MailPerson _sam = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => _sam = await MailPerson.JoinAsync(_world);

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    private static object Draft(int version = 0, string subject = "Plans", string html = "<p>Hello Kim</p>", string? from = null, Guid? answersId = null, bool isForward = false) =>
        new { version, from, to = new[] { new { name = "Kim", address = "Kim@Example.org" } }, subject, html, answersId, isForward };

    private static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Cancel));
        return (await response.Content.ReadFromJsonAsync<T>(Cancel))!;
    }

    private Task<HttpResponseMessage> PutAsync(Guid id, object draft, MailPerson? who = null) =>
        (who ?? _sam).Client.PutAsJsonAsync($"/api/v1/mail/drafts/{id}", draft, Cancel);

    private async Task<DraftDto> SaveAsync(Guid id, object draft) => await ReadAsync<DraftDto>(await PutAsync(id, draft));

    private Task<HttpResponseMessage> UploadAsync(Guid id, byte[] content, string name = "notes.txt", string type = "text/plain", bool inline = false) =>
        _sam.Client.PostAsync(
            $"/api/v1/mail/drafts/{id}/files?name={Uri.EscapeDataString(name)}&type={Uri.EscapeDataString(type)}&inline={inline}", new ByteArrayContent(content), Cancel);

    [Fact]
    public async Task A_draft_is_saved_and_shown_like_any_message()
    {
        var id = Guid.CreateVersion7();

        var draft = await SaveAsync(id, Draft());

        Assert.Equal((id, 1, "draft", "sam@example.com", "sam"), (draft.Id, draft.Version, draft.SendState, draft.From.Address, draft.From.Name));
        Assert.Equal([new Person("Kim", "kim@example.org")], draft.To);
        Assert.Equal("<p>Hello Kim</p>", draft.Html);
        var folder = await _sam.FolderAsync("drafts");
        Assert.Equal((1, 0), (folder.Total, folder.Unread));
        Assert.Equal(["Plans"], await _sam.ListAsync($"?folder={folder.Id}"));
        Assert.Equal(["Plans"], await _sam.SearchAsync("hello"));
        var message = await _sam.MessageAsync(id);
        Assert.Equal(("draft", "Hello Kim"), (message.Summary.SendState, message.Summary.Snippet));
    }

    [Fact]
    public async Task Saving_again_changes_it_in_place()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());
        await _sam.GetsAsync("other@x", subject: "Between");
        await _sam.DoAsync(new { action = "star", messageIds = new[] { id } });

        var second = await SaveAsync(id, Draft(version: 1, subject: "Other plans", html: "<p>Bye</p>"));

        Assert.Equal(2, second.Version);
        // The newest again, still starred, and no trace of the first words.
        Assert.Equal(["Other plans", "Between"], await _sam.ListAsync());
        Assert.True((await _sam.MessageAsync(id)).Summary.IsStarred);
        Assert.Empty(await _sam.SearchAsync("hello"));
        Assert.Equal(["Other plans"], await _sam.SearchAsync("bye"));
        Assert.Equal(1, await _world.Factory.WithDbAsync(db => db.Drafts.CountAsync(Cancel)));
    }

    /// <summary>Each save stores its text anew, so what came before has to go, and the count has to be right.</summary>
    [Fact]
    public async Task Nothing_is_left_of_earlier_saves()
    {
        var id = Guid.CreateVersion7();
        for (var version = 0; version < 5; version++)
        {
            await SaveAsync(id, Draft(version, html: $"<p>{new string('x', 1000 * version)}</p>"));
        }

        Assert.Single(_world.Store.Names);
        var size = (await _world.MessagesAsync(_sam.Mailbox.Id)).Single().Size;
        Assert.Equal(size, (await _sam.MailboxAsync()).UsedBytes);

        Assert.Equal(HttpStatusCode.NoContent, (await _sam.Client.DeleteAsync($"/api/v1/mail/drafts/{id}", Cancel)).StatusCode);
        Assert.Equal((0, 0), (_world.Store.Names.Count, (await _sam.MailboxAsync()).UsedBytes));
        Assert.Equal(HttpStatusCode.NotFound, (await _sam.Client.GetAsync($"/api/v1/mail/drafts/{id}", Cancel)).StatusCode);
    }

    [Fact]
    public async Task A_save_over_a_newer_one_is_refused()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());
        await SaveAsync(id, Draft(version: 1, subject: "From the phone"));

        Assert.Equal("conflict", await (await PutAsync(id, Draft(version: 1, subject: "From the laptop"))).ProblemAsync());
        // Also one that thinks it is the first.
        Assert.Equal("conflict", await (await PutAsync(id, Draft(version: 0))).ProblemAsync());

        Assert.Equal(["From the phone"], await _sam.ListAsync());
        Assert.Single(_world.Store.Names);
    }

    [Fact]
    public async Task Two_saves_at_once_leave_one()
    {
        var id = Guid.CreateVersion7();

        var answers = await Task.WhenAll(Enumerable.Range(0, 6).Select(i => PutAsync(id, Draft(subject: $"Save {i}"))));

        Assert.Equal(1, answers.Count(a => a.IsSuccessStatusCode));
        Assert.All(answers.Where(a => !a.IsSuccessStatusCode), a => Assert.Equal(HttpStatusCode.Conflict, a.StatusCode));
        Assert.Single(await _world.MessagesAsync(_sam.Mailbox.Id));
        Assert.Single(_world.Store.Names);
    }

    /// <summary>AC2.</summary>
    [Theory]
    [InlineData("kim@example.com")]
    [InlineData("boss@elsewhere.example")]
    [InlineData("sam@example.com\r\nBcc: x@y.example")]
    [InlineData("sam+tag@example.com")]
    public async Task Nobody_writes_as_somebody_else(string from)
    {
        await _world.PersonAsync("kim@example.com");

        Assert.Equal(HttpStatusCode.Forbidden, (await PutAsync(Guid.CreateVersion7(), Draft(from: from))).StatusCode);
        Assert.Empty(await _world.MessagesAsync(_sam.Mailbox.Id));
    }

    [Fact]
    public async Task Nobody_reaches_the_draft_of_another()
    {
        var kim = await MailPerson.JoinAsync(_world, "kim@example.com");
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());
        await ReadAsync<DraftFileDto>(await UploadAsync(id, _png));
        var path = $"/api/v1/mail/drafts/{id}";

        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.GetAsync(path, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await PutAsync(id, Draft(), kim)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.DeleteAsync(path, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.PostAsync($"{path}/files?name=a", new ByteArrayContent(_png), Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.DeleteAsync($"{path}/files/0", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await kim.Client.GetAsync($"/api/v1/mail/messages/{id}/attachments/0", Cancel)).StatusCode);
        Assert.Equal("Plans", (await _sam.MessageAsync(id)).Summary.Subject);
    }

    [Fact]
    public async Task Files_are_added_read_and_taken_out()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());

        var notes = await ReadAsync<DraftFileDto>(await UploadAsync(id, Encoding.UTF8.GetBytes("Some notes"), "../../notes.txt"));
        var picture = await ReadAsync<DraftFileDto>(await UploadAsync(id, _png, "me.png", "image/png", inline: true));

        Assert.Equal((0, "notes.txt", 10L, false), (notes.Index, notes.FileName, notes.Size, notes.Inline));
        Assert.NotNull(picture.ContentId);
        Assert.Equal("Some notes", await _sam.Client.GetStringAsync($"/api/v1/mail/messages/{id}/attachments/0", Cancel));
        var shown = await _sam.Client.GetAsync($"/api/v1/mail/messages/{id}/attachments/1?inline=true", Cancel);
        Assert.Equal("image/png", shown.Content.Headers.ContentType!.MediaType);
        Assert.True((await _sam.MessageAsync(id)).Summary.HasAttachments);

        // Saving the text keeps them.
        Assert.Equal(2, (await SaveAsync(id, Draft(version: 1))).Files.Count);
        Assert.Equal(HttpStatusCode.NoContent, (await _sam.Client.DeleteAsync($"/api/v1/mail/drafts/{id}/files/0", Cancel)).StatusCode);

        var message = await _sam.MessageAsync(id);
        Assert.Equal("me.png", Assert.Single(message.Attachments).FileName);
        Assert.False(message.Summary.HasAttachments);
        Assert.Equal(2, _world.Store.Names.Count);
        Assert.Equal(message.Summary.Size, (await _sam.MailboxAsync()).UsedBytes);
        // The next one does not take the number of the one that is gone.
        Assert.Equal(2, (await ReadAsync<DraftFileDto>(await UploadAsync(id, _png))).Index);
    }

    [Fact]
    public async Task Too_many_megabytes_are_refused_and_leave_nothing()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());
        await ReadAsync<DraftFileDto>(await UploadAsync(id, new byte[12 * 1024 * 1024]));

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await UploadAsync(id, new byte[9 * 1024 * 1024])).StatusCode);
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await UploadAsync(id, new byte[21 * 1024 * 1024])).StatusCode);

        Assert.Single((await _sam.MessageAsync(id)).Attachments);
        Assert.Equal(2, _world.Store.Names.Count);
    }

    [Fact]
    public async Task A_full_mailbox_takes_no_more()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());
        await _world.Factory.WithDbAsync(db => db.Mailboxes.ExecuteUpdateAsync(set => set.SetProperty(m => m.QuotaBytes, 2_000), Cancel));

        Assert.Equal("mailbox-full", await (await UploadAsync(id, new byte[3_000])).ProblemAsync());
        Assert.Equal("mailbox-full", await (await PutAsync(id, Draft(version: 1, html: new string('x', 3_000)))).ProblemAsync());
        // Making it shorter always works.
        Assert.Equal(2, (await SaveAsync(id, Draft(version: 1, html: "x"))).Version);
        Assert.Single(_world.Store.Names);
    }

    [Fact]
    public async Task An_answer_is_in_its_conversation()
    {
        var question = await _sam.GetsAsync("question@x", subject: "Lunch?");
        var id = Guid.CreateVersion7();

        var draft = await SaveAsync(id, Draft(subject: "Re: Lunch?", answersId: question.Id));

        Assert.Equal((question.ThreadId, question.Id), (draft.ThreadId, draft.AnswersId));
        var thread = Assert.Single((await _sam.GetAsync<ThreadPageDto>("/threads")).Items);
        // What is still being written is not the news of the conversation.
        Assert.Equal(("Lunch?", true, 2), (thread.Subject, thread.SendState == "draft", thread.Count));
    }

    [Fact]
    public async Task An_answer_to_something_of_others_says_nothing_about_it()
    {
        var kim = await MailPerson.JoinAsync(_world, "kim@example.com");
        var secret = await kim.GetsAsync("secret@x");

        var draft = await SaveAsync(Guid.CreateVersion7(), Draft(answersId: secret.Id));

        Assert.Null(draft.AnswersId);
        Assert.NotEqual(secret.ThreadId, draft.ThreadId);
    }

    [Fact]
    public async Task Passing_a_message_on_takes_its_files_along()
    {
        var kim = await MailPerson.JoinAsync(_world, "kim@example.com");
        const string Parts = "--b\r\nContent-Type: text/plain\r\n\r\nSee this\r\n--b\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjc=\r\n--b--\r\n";
        var raw = Encoding.ASCII.GetBytes("From: lee@example.org\r\nTo: sam@example.com\r\nSubject: Paper\r\nMessage-ID: <paper@x>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n" + Parts);
        await _world.DeliverAsync(raw);
        var paper = (await _world.MessagesAsync(_sam.Mailbox.Id)).Single();
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft(answersId: paper.Id, isForward: true));

        var copied = await ReadAsync<DraftFileDto[]>(await _sam.Client.PostAsJsonAsync($"/api/v1/mail/drafts/{id}/files/copy", new { messageId = paper.Id }, Cancel));

        Assert.Equal(("a.pdf", "application/pdf"), (Assert.Single(copied).FileName, copied[0].ContentType));
        Assert.Equal("%PDF-1.7", await _sam.Client.GetStringAsync($"/api/v1/mail/messages/{id}/attachments/0", Cancel));
        // And nobody gets files out of somebody else's mail that way.
        var own = Guid.CreateVersion7();
        await PutAsync(own, Draft(), kim);
        var stolen = await kim.Client.PostAsJsonAsync($"/api/v1/mail/drafts/{own}/files/copy", new { messageId = paper.Id }, Cancel);
        Assert.Equal(HttpStatusCode.NotFound, stolen.StatusCode);
    }

    /// <summary>An answer shows the pictures of the letter it quotes, and has no use for its files.</summary>
    [Fact]
    public async Task An_answer_takes_only_the_pictures_along()
    {
        const string Parts = "--b\r\nContent-Type: text/html\r\n\r\n<p>See <img src=\"cid:p@x\"></p>\r\n--b\r\nContent-Type: image/png; name=p.png\r\nContent-ID: <p@x>\r\nContent-Disposition: inline; filename=p.png\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--b\r\nContent-Type: application/pdf; name=a.pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjc=\r\n--b--\r\n";
        await _world.DeliverAsync(Encoding.ASCII.GetBytes("From: lee@example.org\r\nTo: sam@example.com\r\nSubject: Paper\r\nMessage-ID: <paper@x>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=b\r\n\r\n" + Parts));
        var paper = (await _world.MessagesAsync(_sam.Mailbox.Id)).Single();
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft(answersId: paper.Id));

        var copied = await ReadAsync<DraftFileDto[]>(await _sam.Client.PostAsJsonAsync($"/api/v1/mail/drafts/{id}/files/copy", new { messageId = paper.Id, picturesOnly = true }, Cancel));

        Assert.Equal(("p.png", "p@x", true), (Assert.Single(copied).FileName, copied[0].ContentId, copied[0].Inline));
    }

    [Fact]
    public async Task Code_in_a_draft_does_not_come_back()
    {
        var draft = await SaveAsync(Guid.CreateVersion7(), Draft(html: "<p onclick=x()>Hi</p><script>x()</script><img src=\"https://example.org/a.png\">"));

        Assert.DoesNotContain("x()", draft.Html, StringComparison.Ordinal);
        Assert.Contains("https://example.org/a.png", draft.Html, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_draft_goes_to_the_trash_and_comes_back()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());

        await _sam.DoAsync(new { action = "trash", messageIds = new[] { id } });
        Assert.Equal((0, 1), ((await _sam.FolderAsync("drafts")).Total, (await _sam.FolderAsync("trash")).Total));
        await _sam.DoAsync(new { action = "restore", messageIds = new[] { id } });
        Assert.Equal(1, (await _sam.FolderAsync("drafts")).Total);

        await _sam.DoAsync(new { action = "trash", messageIds = new[] { id } });
        await _sam.DoAsync(new { action = "delete", messageIds = new[] { id } });
        Assert.Equal(0, await _world.Factory.WithDbAsync(db => db.Drafts.CountAsync(Cancel)));
    }

    /// <summary>The sweep deletes what no message points at, and a draft's files are pointed at from elsewhere.</summary>
    [Fact]
    public async Task The_daily_sweep_leaves_drafts_alone()
    {
        var id = Guid.CreateVersion7();
        await SaveAsync(id, Draft());
        await UploadAsync(id, _png);
        _world.Factory.Time.Advance(TimeSpan.FromDays(3));

        await using (var scope = _world.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<MailSweep>().RunAsync(Cancel);
        }

        Assert.Equal(2, _world.Store.Names.Count);
    }

    /// <summary>Somebody with an account must not be able to end the server either.</summary>
    [Fact]
    public async Task HTML_built_to_crash_the_server_is_saved_as_text()
    {
        var html = "<style>" + string.Concat(Enumerable.Repeat("@media all{", 40_000)) + "</style>Hello";
        var id = Guid.CreateVersion7();

        var draft = await SaveAsync(id, Draft(html: html));

        Assert.Equal("<pre>Hello</pre>", draft.Html);
        Assert.Equal("Hello", (await _sam.MessageAsync(id)).Text);
        // A signature may be 100,000 characters. That is only some 9,000 rules in rules, which a stack on
        // Linux sometimes holds, so the signature nests brackets: a character each, and more than twice
        // as deep as ends the reader there.
        var signature = "<style>@supports " + new string('(', 99_000) + "</style>Hello";
        var mine = (await _sam.GetAsync<IdentityDto[]>("/identities"))[0];
        var signed = await ReadAsync<IdentityDto>(await _sam.Client.PutAsJsonAsync(
            $"/api/v1/mail/identities/{mine.AddressId}", new { name = "Sam", signature, isDefault = true }, Cancel));
        Assert.Equal("<pre>Hello</pre>", signed.Signature);
    }

    [Fact]
    public async Task Names_and_signatures_belong_to_an_address()
    {
        await using (var scope = _world.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<AddressBook>().AddAddressAsync(EmailAddress.Parse("sales@example.com")!, [_sam.Mailbox.Id], Cancel);
        }

        var all = await _sam.GetAsync<IdentityDto[]>("/identities");
        Assert.Equal([("sam@example.com", "sam", true), ("sales@example.com", "sam", false)], all.Select(i => (i.Address, i.Name, i.IsDefault)));

        var saved = await ReadAsync<IdentityDto>(await _sam.Client.PutAsJsonAsync(
            $"/api/v1/mail/identities/{all[1].AddressId}", new { name = "Sales team", signature = "<b>Sales</b><script>x()</script>", isDefault = true }, Cancel));

        Assert.Equal(("Sales team", "<b>Sales</b>", true), (saved.Name, saved.Signature, saved.IsDefault));
        Assert.Equal(["sales@example.com", "sam@example.com"], (await _sam.GetAsync<IdentityDto[]>("/identities")).Select(i => i.Address));
        Assert.Equal(new Person("Sales team", "sales@example.com"), (await SaveAsync(Guid.CreateVersion7(), Draft())).From);
        Assert.Equal("sam@example.com", (await SaveAsync(Guid.CreateVersion7(), Draft(from: "SAM@example.com"))).From.Address);
    }

    [Fact]
    public async Task Nobody_signs_for_an_address_of_others()
    {
        var kim = await MailPerson.JoinAsync(_world, "kim@example.com");
        var theirs = (await kim.GetAsync<IdentityDto[]>("/identities"))[0];

        var response = await _sam.Client.PutAsJsonAsync($"/api/v1/mail/identities/{theirs.AddressId}", new { name = "Not Kim", signature = "", isDefault = true }, Cancel);

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Equal("kim", (await kim.GetAsync<IdentityDto[]>("/identities"))[0].Name);
    }

    /// <summary>AC7 of E154 holds for what people write too.</summary>
    [Fact]
    public async Task Words_are_only_ever_words()
    {
        const string Hostile = "'; DROP TABLE Messages; -- \" OR 1=1 %_";
        var id = Guid.CreateVersion7();

        var draft = await SaveAsync(id, Draft(subject: Hostile, html: WebUtility.HtmlEncode(Hostile)));
        await UploadAsync(id, _png, Hostile + ".png");

        Assert.Equal(Hostile, draft.Subject);
        Assert.Equal([Hostile], await _sam.ListAsync());
        Assert.Equal(Hostile, (await _sam.MessageAsync(id)).Summary.Snippet);
    }
}
