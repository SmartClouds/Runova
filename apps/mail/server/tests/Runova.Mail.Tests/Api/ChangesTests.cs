using System.Net;
using System.Net.Http.Json;
using System.Threading.Channels;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Api;
using Runova.Mail.Mailboxes;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Api;

public sealed class ChangesTests : IAsyncDisposable
{
    private readonly MailWorld _world = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    /// <summary>A client's own copy of a mailbox, kept up by nothing but the change feed.</summary>
    private sealed class Copy(MailPerson person, int pageSize)
    {
        private string _since = "0";

        public Dictionary<Guid, MessageSummaryDto> Messages { get; } = [];

        public Dictionary<Guid, (string Kind, string Name)> Folders { get; } = [];

        public Dictionary<Guid, string> Labels { get; } = [];

        public async Task CatchUpAsync()
        {
            ChangesDto changes;
            do
            {
                changes = await person.GetAsync<ChangesDto>($"/changes?since={_since}&limit={pageSize}");
                foreach (var folder in changes.Folders)
                {
                    Folders[folder.Id] = (folder.Kind, folder.Name);
                }

                foreach (var label in changes.Labels)
                {
                    Labels[label.Id] = label.Name;
                }

                foreach (var message in changes.Messages)
                {
                    Messages[message.Id] = message;
                }

                foreach (var id in changes.Deleted)
                {
                    Messages.Remove(id);
                    Folders.Remove(id);
                    Labels.Remove(id);
                }

                _since = changes.Next;
            }
            while (changes.More);
        }
    }

    /// <summary>AC6, over random steps. The seed is in the test's name, so a failure can be run again.</summary>
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    public async Task A_copy_kept_up_by_changes_is_the_mailbox(int seed)
    {
#pragma warning disable CA5394 // Random steps for a test, chosen by the seed on purpose.
        var random = new Random(seed);
        var sam = await MailPerson.JoinAsync(_world);
        var copy = new Copy(sam, pageSize: 4);
        var folders = new List<Guid>();
        var labels = new List<Guid>();
        for (var step = 0; step < 120; step++)
        {
            var mail = await _world.MessagesAsync(sam.Mailbox.Id);
            var some = mail.OrderBy(_ => random.Next()).Take(3).Select(m => m.Id).ToArray();
            switch (random.Next(some.Length == 0 ? 1 : 12))
            {
                case 0 or 1 or 2:
                    await sam.GetsAsync($"m{step}@x", $"Message {step}", headers: step % 3 == 0 ? [$"In-Reply-To: <m{step - 2}@x>"] : []);
                    break;
                case 3:
                    var folder = await sam.Client.PostAsJsonAsync("/api/v1/mail/folders", new { name = $"Folder {step}" }, Cancel);
                    folders.Add((await folder.Content.ReadFromJsonAsync<FolderDto>(Cancel))!.Id);
                    break;
                case 4:
                    var label = await sam.Client.PostAsJsonAsync("/api/v1/mail/labels", new { name = $"Label {step}", color = "blue" }, Cancel);
                    labels.Add((await label.Content.ReadFromJsonAsync<LabelDto>(Cancel))!.Id);
                    break;
                case 5 when folders.Count > 0:
                    await sam.DoAsync(new { action = "move", messageIds = some, folderId = folders[random.Next(folders.Count)] });
                    break;
                case 6 when labels.Count > 0:
                    await sam.DoAsync(new { action = "label", messageIds = some, labelId = labels[random.Next(labels.Count)] });
                    break;
                case 7 when folders.Count > 0:
                    await sam.Client.DeleteAsync($"/api/v1/mail/folders/{folders[0]}", Cancel);
                    folders.RemoveAt(0);
                    break;
                case 8 when labels.Count > 0:
                    await sam.Client.DeleteAsync($"/api/v1/mail/labels/{labels[0]}", Cancel);
                    labels.RemoveAt(0);
                    break;
                case 9:
                    await sam.DoAsync(new { action = "trash", messageIds = some });
                    break;
                case 10:
                    await sam.DoAsync(new { action = "delete", messageIds = some });
                    break;
                default:
                    await sam.DoAsync(new { action = new[] { "read", "star", "archive", "restore", "unread" }[random.Next(5)], messageIds = some });
                    break;
            }

            if (random.Next(4) == 0)
            {
                await copy.CatchUpAsync();
            }
        }
#pragma warning restore CA5394

        await copy.CatchUpAsync();
        var whole = new Copy(sam, pageSize: 500);
        await whole.CatchUpAsync();

        Assert.Equal(await _world.Factory.WithDbAsync(db => db.Messages.CountAsync(Cancel)), whole.Messages.Count);
        Assert.Equivalent(whole.Messages.OrderBy(m => m.Key), copy.Messages.OrderBy(m => m.Key), strict: true);
        Assert.Equal(whole.Folders.OrderBy(f => f.Key), copy.Folders.OrderBy(f => f.Key));
        Assert.Equal(whole.Labels.OrderBy(l => l.Key), copy.Labels.OrderBy(l => l.Key));
    }

    /// <summary>A late message can show that two conversations are one, which changes mail that came long before.</summary>
    [Fact]
    public async Task Conversations_that_become_one_are_told()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var copy = new Copy(sam, pageSize: 10);
        await sam.GetsAsync("a@x", "Towels");
        await sam.GetsAsync("b@x", "Beach");
        await copy.CatchUpAsync();
        Assert.Equal(2, copy.Messages.Values.Select(m => m.ThreadId).Distinct().Count());

        await sam.GetsAsync("c@x", "Both", headers: ["References: <a@x> <b@x>"]);
        await copy.CatchUpAsync();

        Assert.Equal(3, copy.Messages.Count);
        Assert.Single(copy.Messages.Values.Select(m => m.ThreadId).Distinct());
    }

    /// <summary>A phone that is new here has something to show after the first page, however much mail there is.</summary>
    [Fact]
    public async Task The_first_pass_goes_from_new_to_old()
    {
        var sam = await MailPerson.JoinAsync(_world);
        for (var i = 0; i < 5; i++)
        {
            await sam.GetsAsync($"m{i}@x", $"Message {i}");
        }

        var first = await sam.GetAsync<ChangesDto>("/changes?since=0&limit=2");
        Assert.Equal(["Message 4", "Message 3"], first.Messages.Select(m => m.Subject));
        Assert.NotEmpty(first.Folders);

        // What happens in between comes after it, with the next pass, and what goes is told at once.
        await sam.GetsAsync("late@x", "Late");
        await sam.DoAsync("trash", first.Messages[0]);
        await sam.DoAsync("delete", first.Messages[0]);
        var second = await sam.GetAsync<ChangesDto>($"/changes?since={first.Next}&limit=2");
        Assert.Equal(["Message 2", "Message 1"], second.Messages.Select(m => m.Subject));
        Assert.Equal([first.Messages[0].Id], second.Deleted);
        var third = await sam.GetAsync<ChangesDto>($"/changes?since={second.Next}&limit=2");
        Assert.Equal(["Message 0"], third.Messages.Select(m => m.Subject));
        Assert.False(third.More);
        var after = await sam.GetAsync<ChangesDto>($"/changes?since={third.Next}&limit=2");
        Assert.Equal(["Late"], after.Messages.Select(m => m.Subject));
        Assert.Equal([first.Messages[0].Id], after.Deleted);
    }

    /// <summary>Deletions are only remembered for a while, also for a phone that was put away in the middle of its first pass.</summary>
    [Fact]
    public async Task A_first_pass_left_lying_for_long_starts_over()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");
        await sam.GetsAsync("b@x");
        var next = (await sam.GetAsync<ChangesDto>("/changes?since=0&limit=1")).Next;
        await sam.DoAsync("trash", message);
        await sam.DoAsync("delete", message);
        _world.Factory.Time.Advance(MailSweep.KeepDeletions + TimeSpan.FromDays(1));
        await SweepAsync();
        var client = _world.Factory.App((await _world.Factory.SignInAsync("sam@example.com")).AccessToken);

        Assert.Equal("resync-required", await (await client.GetAsync($"/api/v1/mail/changes?since={next}", Cancel)).ProblemAsync());
    }

    /// <summary>One action can touch more messages than a page holds, all with one revision.</summary>
    [Fact]
    public async Task A_change_bigger_than_a_page_is_given_out_whole()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var messages = new List<MessageSummaryDto>();
        for (var i = 0; i < 9; i++)
        {
            messages.Add(await sam.GetsAsync($"m{i}@x", $"Message {i}"));
        }

        var copy = new Copy(sam, pageSize: 2);
        await copy.CatchUpAsync();
        await sam.DoAsync("star", [.. messages]);
        await copy.CatchUpAsync();

        Assert.Equal(9, copy.Messages.Values.Count(m => m.IsStarred));
    }

    [Theory]
    [InlineData("-1")]
    [InlineData("x")]
    [InlineData("1.2")]
    [InlineData("1.2.3.4.5")]
    [InlineData("99999999999999999999")]
    public async Task A_made_up_place_in_the_feed_is_refused(string since)
    {
        var sam = await MailPerson.JoinAsync(_world);

        Assert.Equal("validation-failed", await (await sam.Client.GetAsync($"/api/v1/mail/changes?since={since}", Cancel)).ProblemAsync());
    }

    private async Task SweepAsync()
    {
        await using var scope = _world.Factory.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<MailSweep>().RunAsync(Cancel);
    }

    [Fact]
    public async Task A_client_from_long_ago_or_from_another_server_starts_over()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x");
        var since = (await sam.GetAsync<ChangesDto>("/changes?since=0")).Next;
        await sam.DoAsync("trash", message);
        await sam.DoAsync("delete", message);
        _world.Factory.Time.Advance(MailSweep.KeepDeletions + TimeSpan.FromDays(1));
        await SweepAsync();
        var client = _world.Factory.App((await _world.Factory.SignInAsync("sam@example.com")).AccessToken);

        Assert.Equal("resync-required", await (await client.GetAsync($"/api/v1/mail/changes?since={since}", Cancel)).ProblemAsync());
        // After a restored backup the server may be behind its clients.
        Assert.Equal("resync-required", await (await client.GetAsync("/api/v1/mail/changes?since=999999", Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/mail/changes?since=0", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Spam_and_trash_are_gone_after_a_month_and_other_mail_stays()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        async Task DeliverAsync(string id, string kind)
        {
            await _world.DeliverAsync(MailWorld.Message(id));
            var now = _world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds();
            await _world.Factory.WithDbAsync(async db =>
            {
                var folder = await db.Folders.SingleAsync(f => f.Kind == kind, Cancel);
                return await db.Messages.Where(m => m.HeaderId == id)
                    .ExecuteUpdateAsync(set => set.SetProperty(m => m.FolderId, folder.Id).SetProperty(m => m.MovedAt, now), Cancel);
            });
        }

        await DeliverAsync("old-trash@x", "trash");
        await DeliverAsync("old-spam@x", "spam");
        await DeliverAsync("old-archive@x", "archive");
        _world.Factory.Time.Advance(TimeSpan.FromDays(20));
        await DeliverAsync("new-trash@x", "trash");
        _world.Factory.Time.Advance(TimeSpan.FromDays(11));

        await SweepAsync();

        Assert.Equal(["old-archive@x", "new-trash@x"], (await _world.MessagesAsync(sam.Id)).Select(m => m.HeaderId));
    }

    [Fact]
    public async Task Files_nobody_points_at_are_deleted_once_a_day_old_and_no_others()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        await _world.DeliverAsync(MailWorld.Message("kept@x"));
        await _world.DeliverAsync(MailWorld.Message("gone@x"));
        await _world.Factory.WithDbAsync(db => db.Messages.Where(m => m.HeaderId == "gone@x").ExecuteDeleteAsync(Cancel));
        _world.Store["mail/202612/orphan"] = [1];
        _world.Store["something/else"] = [1];

        await SweepAsync();
        Assert.Equal(6, _world.Store.Names.Count);

        _world.Factory.Time.Advance(TimeSpan.FromDays(2));
        await SweepAsync();

        var left = Assert.Single(await _world.MessagesAsync(sam.Id));
        string[] expected = [left.RawObject, left.BodyObject, "something/else"];
        Assert.Equal(expected.Order(StringComparer.Ordinal), _world.Store.Names.Order(StringComparer.Ordinal));
    }

    /// <summary>The store answering with nothing must not look like mail nobody needs, or the other way round.</summary>
    [Fact]
    public async Task A_sweep_while_the_store_is_away_changes_nothing()
    {
        await _world.PersonAsync("sam@example.com");
        await _world.DeliverAsync(MailWorld.Message("a@x"));
        _world.Factory.Time.Advance(TimeSpan.FromDays(2));
        _world.Store.Down = true;

        await Assert.ThrowsAsync<ObjectStoreUnavailableException>(SweepAsync);

        Assert.Equal(2, _world.Store.Names.Count);
    }

    private HubConnection Connect(string? token) => new HubConnectionBuilder()
        .WithUrl(MailFactory.Origin + "/hubs/mail", options =>
        {
            options.Transports = HttpTransportType.LongPolling;
            options.HttpMessageHandlerFactory = _ => _world.Factory.Server.CreateHandler();
            options.AccessTokenProvider = () => Task.FromResult(token);
        })
        .Build();

    [Fact]
    public async Task An_open_client_hears_about_new_mail_and_changes_and_only_its_own()
    {
        // SignalR closes a connection whose sign-in ran out, and goes by the real clock for that.
        _world.Factory.Time.SetUtcNow(DateTimeOffset.UtcNow.AddHours(1));
        var sam = await MailPerson.JoinAsync(_world);
        var kim = await MailPerson.JoinAsync(_world, "kim@example.com");
        await using var hub = Connect((await _world.Factory.SignInAsync("sam@example.com")).AccessToken);
        var heard = Channel.CreateUnbounded<long>();
        hub.On<long>("MailChanged", revision => heard.Writer.TryWrite(revision));
        await hub.StartAsync(Cancel);

        await kim.GetsAsync("k@x");
        var message = await sam.GetsAsync("a@x");
        Assert.Equal((await sam.MailboxAsync()).Revision, await heard.Reader.ReadAsync(Cancel).AsTask().WaitAsync(TimeSpan.FromSeconds(10), Cancel));

        await sam.DoAsync("star", message);
        Assert.Equal((await sam.MailboxAsync()).Revision, await heard.Reader.ReadAsync(Cancel).AsTask().WaitAsync(TimeSpan.FromSeconds(10), Cancel));
        Assert.Equal(0, heard.Reader.Count);
    }

    [Fact]
    public async Task Nobody_listens_without_signing_in()
    {
        await using var hub = Connect("rma1.nonsense");

        var refused = await Assert.ThrowsAsync<HttpRequestException>(() => hub.StartAsync(Cancel));

        Assert.Equal(HttpStatusCode.Unauthorized, refused.StatusCode);
    }
}
