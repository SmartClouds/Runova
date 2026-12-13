using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Api;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Api;

public sealed class ReadingTests : IAsyncDisposable
{
    private readonly MailWorld _world = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    [Fact]
    public async Task The_mailbox_lists_its_folders_with_what_is_unread()
    {
        var sam = await MailPerson.JoinAsync(_world);
        await sam.GetsAsync("a@x");
        await sam.DoAsync("read", await sam.GetsAsync("b@x"));

        var mailbox = await sam.MailboxAsync();

        Assert.Equal(["inbox", "drafts", "sent", "archive", "spam", "trash"], mailbox.Folders.Select(f => f.Kind));
        Assert.Equal((2, 1), (mailbox.Folders[0].Total, mailbox.Folders[0].Unread));
        Assert.True(mailbox.UsedBytes > 0);
        Assert.True(mailbox.QuotaBytes > mailbox.UsedBytes);
    }

    [Fact]
    public async Task Somebody_without_a_mailbox_is_told_so()
    {
        var (client, _) = await _world.Factory.SignedInAsync("admin@example.com", Security.MailRoles.Owner);

        Assert.Equal("not-found", await (await client.GetAsync("/api/v1/mail", Cancel)).ProblemAsync());
    }

    [Fact]
    public async Task A_folder_lists_conversations_newest_first_with_what_they_hold()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var first = await sam.GetsAsync("a@x", "Lunch");
        await sam.GetsAsync("b@x", "News");
        await sam.DoAsync("star", first);
        await sam.GetsAsync("c@x", "Re: Lunch", from: "lee@example.org", headers: "In-Reply-To: <a@x>");

        var page = await sam.GetAsync<ThreadPageDto>($"/threads?folder={first.FolderId}");

        Assert.Equal(["Re: Lunch", "News"], page.Items.Select(t => t.Subject));
        var lunch = page.Items[0];
        Assert.Equal((2, 2, true, false), (lunch.Count, lunch.Unread, lunch.IsStarred, lunch.HasAttachments));
        Assert.Equal(["kim@example.org", "lee@example.org"], lunch.People.Select(p => p.Address));
        Assert.Null(page.Next);
    }

    [Fact]
    public async Task Pages_follow_each_other_without_a_gap_while_new_mail_comes_in()
    {
        var sam = await MailPerson.JoinAsync(_world);
        for (var i = 0; i < 7; i++)
        {
            await sam.GetsAsync($"m{i}@x", $"Message {i}");
        }

        var seen = new List<string>();
        string? next = null;
        do
        {
            var page = await sam.GetAsync<ThreadPageDto>("/threads?limit=3" + (next is null ? string.Empty : $"&cursor={next}"));
            seen.AddRange(page.Items.Select(t => t.Subject));
            next = page.Next;
            await sam.GetsAsync($"new{seen.Count}@x", $"New {seen.Count}");
        }
        while (next is not null);

        Assert.Equal(Enumerable.Range(0, 7).Reverse().Select(i => $"Message {i}"), seen);
    }

    [Fact]
    public async Task Lists_can_show_only_unread_starred_or_labelled()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var read = await sam.GetsAsync("a@x", "Read");
        var starred = await sam.GetsAsync("b@x", "Starred");
        await sam.GetsAsync("c@x", "Plain");
        var label = (await (await sam.Client.PostAsJsonAsync("/api/v1/mail/labels", new { name = "Work", color = "blue" }, Cancel)).Content.ReadFromJsonAsync<LabelDto>(Cancel))!;
        await sam.DoAsync("read", read);
        await sam.DoAsync("star", starred);
        await sam.DoAsync(new { action = "label", messageIds = new[] { read.Id }, labelId = label.Id });

        Assert.Equal(["Plain", "Starred"], await sam.ListAsync("?view=unread"));
        Assert.Equal(["Starred"], await sam.ListAsync("?view=starred"));
        Assert.Equal(["Read"], await sam.ListAsync($"?label={label.Id}"));
        Assert.Equal("validation-failed", await (await sam.Client.GetAsync("/api/v1/mail/threads?view=sideways", Cancel)).ProblemAsync());
        Assert.Equal("validation-failed", await (await sam.Client.GetAsync("/api/v1/mail/threads?cursor=nonsense", Cancel)).ProblemAsync());
    }

    [Fact]
    public async Task All_mail_leaves_out_spam_and_trash()
    {
        var sam = await MailPerson.JoinAsync(_world);
        await sam.DoAsync("trash", await sam.GetsAsync("a@x", "Thrown away"));
        await sam.DoAsync("spam", await sam.GetsAsync("b@x", "Junk"));
        await sam.DoAsync("archive", await sam.GetsAsync("c@x", "Kept"));

        Assert.Equal(["Kept"], await sam.ListAsync());
        Assert.Equal(["Thrown away"], await sam.ListAsync($"?folder={(await sam.FolderAsync("trash")).Id}"));
    }

    [Fact]
    public async Task A_message_is_opened_clean_and_whole()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var raw = Encoding.UTF8.GetBytes("""
            From: Kim <kim@example.org>
            To: sam@example.com
            Cc: lee@example.org
            Subject: Offer
            Message-ID: <offer@x>
            Content-Type: multipart/mixed; boundary=x

            --x
            Content-Type: text/html; charset=utf-8

            <p onclick="alert(1)">Hi</p><script>alert(1)</script><img src="https://a.example/open.gif">
            --x
            Content-Type: application/pdf; name="päper.pdf"
            Content-Disposition: attachment; filename*=utf-8''p%C3%A4per.pdf
            Content-Transfer-Encoding: base64

            JVBERi0xLjc=
            --x--
            """.ReplaceLineEndings("\r\n"));
        await _world.DeliverAsync(raw);
        var id = (await _world.MessagesAsync(sam.Mailbox.Id))[0].Id;

        var message = await sam.MessageAsync(id);

        Assert.Equal("Hi", message.Text);
        Assert.DoesNotContain("script", message.Html, StringComparison.Ordinal);
        Assert.DoesNotContain("onclick", message.Html, StringComparison.Ordinal);
        Assert.DoesNotContain("a.example", message.Html, StringComparison.Ordinal);
        Assert.True(message.HasRemoteImages);
        Assert.Equal(["lee@example.org"], message.Cc.Select(p => p.Address));
        Assert.Contains("a.example", (await sam.GetAsync<MessageDto>($"/messages/{id}?images=true")).Html, StringComparison.Ordinal);

        var file = Assert.Single(message.Attachments);
        var download = await sam.Client.GetAsync($"/api/v1/mail/messages/{id}/attachments/{file.Index}", Cancel);
        Assert.Equal("%PDF-1.7", await download.Content.ReadAsStringAsync(Cancel));
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition!.DispositionType);
        Assert.Equal("päper.pdf", download.Content.Headers.ContentDisposition.FileNameStar);
        Assert.Equal(HttpStatusCode.NotFound, (await sam.Client.GetAsync($"/api/v1/mail/messages/{id}/attachments/9", Cancel)).StatusCode);

        var original = await sam.Client.GetAsync($"/api/v1/mail/messages/{id}/raw", Cancel);
        Assert.Equal(raw, await original.Content.ReadAsByteArrayAsync(Cancel));
    }

    /// <summary>
    /// An HTML attachment opened in the browser would run as the mail server's own page, with the
    /// person's cookie. So nothing a sender made is ever served as something a browser runs.
    /// </summary>
    [Theory]
    [InlineData("text/html")]
    [InlineData("image/svg+xml")]
    [InlineData("application/xhtml+xml")]
    [InlineData("text/javascript")]
    public async Task What_a_sender_made_never_runs_on_the_servers_address(string type)
    {
        var sam = await MailPerson.JoinAsync(_world);
        await _world.DeliverAsync(Encoding.UTF8.GetBytes($"From: a@x.example\r\nContent-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: {type}\r\nContent-Disposition: attachment; filename=x\r\n\r\n<script>alert(1)</script>\r\n--x--\r\n"));
        var id = (await _world.MessagesAsync(sam.Mailbox.Id))[0].Id;

        foreach (var path in new[] { "attachments/0", "attachments/0?inline=true", "raw" })
        {
            var response = await sam.Client.GetAsync($"/api/v1/mail/messages/{id}/{path}", Cancel);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            Assert.NotEqual(type, response.Content.Headers.ContentType?.MediaType);
            Assert.Equal("attachment", response.Content.Headers.ContentDisposition?.DispositionType);
            Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
            Assert.Contains("sandbox", response.Headers.GetValues("Content-Security-Policy").Single(), StringComparison.Ordinal);
        }
    }

    [Fact]
    public async Task A_picture_can_be_shown_in_place()
    {
        var sam = await MailPerson.JoinAsync(_world);
        await _world.DeliverAsync("From: a@x.example\r\nContent-Type: multipart/related; boundary=x\r\n\r\n--x\r\nContent-Type: text/html\r\n\r\n<img src=\"cid:p\">\r\n--x\r\nContent-Type: image/png\r\nContent-ID: <p>\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--x--\r\n"u8.ToArray());
        var message = await sam.MessageAsync((await _world.MessagesAsync(sam.Mailbox.Id))[0].Id);

        var response = await sam.Client.GetAsync($"/api/v1/mail/messages/{message.Summary.Id}/attachments/0?inline=true", Cancel);

        Assert.Equal("p", Assert.Single(message.Attachments).ContentId);
        Assert.False(message.Summary.HasAttachments);
        Assert.Equal("image/png", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal("inline", response.Content.Headers.ContentDisposition?.DispositionType);
    }

    [Fact]
    public async Task When_the_files_are_away_the_list_still_works_and_opening_says_why()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");
        _world.Store.Down = true;

        Assert.Equal(["Hello"], await sam.ListAsync());
        Assert.Equal("unavailable", await (await sam.Client.GetAsync($"/api/v1/mail/messages/{message.Id}", Cancel)).ProblemAsync());
    }

    /// <summary>
    /// AC3. Every route that takes an id is asked for somebody else's, so a new one can not forget to
    /// check whose it is: it is either in this list or the test fails.
    /// </summary>
    [Fact]
    public async Task Nobody_reaches_into_another_mailbox_through_any_route()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var kim = await MailPerson.JoinAsync(_world, "kim@example.com");
        var message = await sam.GetsAsync("a@x");
        var label = (await (await sam.Client.PostAsJsonAsync("/api/v1/mail/labels", new { name = "Mine", color = "blue" }, Cancel)).Content.ReadFromJsonAsync<LabelDto>(Cancel))!;
        var folder = (await (await sam.Client.PostAsJsonAsync("/api/v1/mail/folders", new { name = "Mine" }, Cancel)).Content.ReadFromJsonAsync<FolderDto>(Cancel))!;
        var rule = (await (await sam.Client.PostAsJsonAsync("/api/v1/mail/rules", new { name = "Mine", fromContains = "x", star = true }, Cancel)).Content.ReadFromJsonAsync<RuleDto>(Cancel))!;
        var sender = (await (await sam.Client.PostAsJsonAsync("/api/v1/mail/senders", new { sender = "x.example", allow = true }, Cancel)).Content.ReadFromJsonAsync<SenderDto>(Cancel))!;
        var identity = Assert.Single((await sam.Client.GetFromJsonAsync<List<IdentityDto>>("/api/v1/mail/identities", Cancel))!);
        var draftId = Guid.CreateVersion7();
        var draft = new { version = 0, from = "sam@example.com", to = new[] { new { address = "sam@example.com" } }, subject = "Secret", html = "x" };
        Assert.Equal(HttpStatusCode.OK, (await sam.Client.PutAsJsonAsync($"/api/v1/mail/drafts/{draftId}", draft, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await sam.Client.PostAsync($"/api/v1/mail/drafts/{draftId}/files?name=a.txt", new ByteArrayContent([1]), Cancel)).StatusCode);
        var before = await sam.MailboxAsync();

        var tried = new Dictionary<string, (HttpMethod Method, string Path, object? Body)>
        {
            ["GET threads/{id:guid}"] = (HttpMethod.Get, $"threads/{message.ThreadId}", null),
            ["GET messages/{id:guid}"] = (HttpMethod.Get, $"messages/{message.Id}", null),
            ["GET messages/{id:guid}/raw"] = (HttpMethod.Get, $"messages/{message.Id}/raw", null),
            ["GET messages/{id:guid}/attachments/{index:int}"] = (HttpMethod.Get, $"messages/{message.Id}/attachments/0", null),
            ["PATCH folders/{id:guid}"] = (HttpMethod.Patch, $"folders/{folder.Id}", new { name = "Yours" }),
            ["DELETE folders/{id:guid}"] = (HttpMethod.Delete, $"folders/{folder.Id}", null),
            ["POST folders/{id:guid}/empty"] = (HttpMethod.Post, $"folders/{before.Folders.Single(f => f.Kind == "trash").Id}/empty", null),
            ["PATCH labels/{id:guid}"] = (HttpMethod.Patch, $"labels/{label.Id}", new { name = "Yours", color = "red" }),
            ["DELETE labels/{id:guid}"] = (HttpMethod.Delete, $"labels/{label.Id}", null),
            ["PUT rules/{id:guid}"] = (HttpMethod.Put, $"rules/{rule.Id}", new { name = "Yours", fromContains = "y", star = true }),
            ["DELETE rules/{id:guid}"] = (HttpMethod.Delete, $"rules/{rule.Id}", null),
            ["DELETE senders/{id:guid}"] = (HttpMethod.Delete, $"senders/{sender.Id}", null),
            ["PUT identities/{addressId:guid}"] = (HttpMethod.Put, $"identities/{identity.AddressId}", new { name = "Yours", signature = "x" }),
            ["GET drafts/{id:guid}"] = (HttpMethod.Get, $"drafts/{draftId}", null),
            ["DELETE drafts/{id:guid}"] = (HttpMethod.Delete, $"drafts/{draftId}", null),
            ["POST drafts/{id:guid}/files"] = (HttpMethod.Post, $"drafts/{draftId}/files?name=b.txt", new { }),
            ["POST drafts/{id:guid}/files/copy"] = (HttpMethod.Post, $"drafts/{draftId}/files/copy", new { messageId = message.Id }),
            ["DELETE drafts/{id:guid}/files/{index:int}"] = (HttpMethod.Delete, $"drafts/{draftId}/files/0", null),
            ["POST drafts/{id:guid}/send"] = (HttpMethod.Post, $"drafts/{draftId}/send", new { version = 1 }),
            ["POST drafts/{id:guid}/cancel"] = (HttpMethod.Post, $"drafts/{draftId}/cancel", null),
        };
        var routes = _world.Factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(r => r.RoutePattern.RawText!.StartsWith("/api/v1/mail/", StringComparison.Ordinal) && r.RoutePattern.RawText.Contains('{', StringComparison.Ordinal))
            .Select(r => $"{r.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Single()} {r.RoutePattern.RawText!["/api/v1/mail/".Length..]}");
        // Saving to an id that is free makes a draft, so that one is tried by itself below.
        Assert.Equal(tried.Keys.Append("PUT drafts/{id:guid}").Order(StringComparer.Ordinal), routes.Order(StringComparer.Ordinal));

        foreach (var (route, (method, path, body)) in tried)
        {
            using var request = new HttpRequestMessage(method, "/api/v1/mail/" + path) { Content = body is null ? null : JsonContent.Create(body) };
            var response = await kim.Client.SendAsync(request, Cancel);
            Assert.True(response.StatusCode == HttpStatusCode.NotFound, $"{route} answered {response.StatusCode}");
        }

        Assert.False((await kim.Client.PutAsJsonAsync($"/api/v1/mail/drafts/{draftId}", draft with { from = "kim@example.com" }, Cancel)).IsSuccessStatusCode);
        Assert.False((await kim.Client.PutAsJsonAsync($"/api/v1/mail/drafts/{draftId}", draft with { version = 1, from = "kim@example.com" }, Cancel)).IsSuccessStatusCode);

        // Every action there is, on somebody else's messages. The status counts as much as the number:
        // an error would read as nothing changed too.
        var trash = (await kim.FolderAsync("trash")).Id;
        var ownLabel = (await (await kim.Client.PostAsJsonAsync("/api/v1/mail/labels", new { name = "Own", color = "blue" }, Cancel)).Content.ReadFromJsonAsync<LabelDto>(Cancel))!.Id;
        foreach (var action in new[] { "read", "unread", "star", "unstar", "archive", "move", "trash", "spam", "notSpam", "restore", "delete", "label", "unlabel" })
        {
            foreach (var body in new object[]
            {
                new { action, messageIds = new[] { message.Id }, folderId = trash, labelId = ownLabel },
                new { action, threadIds = new[] { message.ThreadId }, folderId = trash, labelId = ownLabel },
            })
            {
                var response = await kim.TryAsync(body);
                Assert.True(response.StatusCode == HttpStatusCode.OK, $"{action} answered {response.StatusCode}");
                Assert.Equal(0, (await response.Content.ReadFromJsonAsync<ActionResultDto>(Cancel))!.Changed);
            }
        }

        var own = await kim.GetsAsync("b@x");
        Assert.Equal("not-found", await (await kim.TryAsync(new { action = "move", messageIds = new[] { own.Id }, folderId = folder.Id })).ProblemAsync());
        Assert.Equal("not-found", await (await kim.TryAsync(new { action = "label", messageIds = new[] { own.Id }, labelId = label.Id })).ProblemAsync());
        Assert.Equal("not-found", await (await kim.Client.PostAsJsonAsync("/api/v1/mail/folders", new { name = "In", parentId = folder.Id }, Cancel)).ProblemAsync());
        Assert.Equal("not-found", await (await kim.Client.PostAsJsonAsync("/api/v1/mail/rules", new { name = "R", fromContains = "x", moveToFolderId = folder.Id }, Cancel)).ProblemAsync());
        Assert.Empty(await kim.ListAsync($"?folder={message.FolderId}"));
        Assert.Empty(await kim.ListAsync($"?label={label.Id}"));
        Assert.Equal(["Hello"], await kim.SearchAsync("words"));

        Assert.Equivalent(before, await sam.MailboxAsync());
        Assert.Equal(message, (await sam.MessageAsync(message.Id)).Summary with { LabelIds = message.LabelIds, To = message.To, SpamReasons = message.SpamReasons });
    }
}
