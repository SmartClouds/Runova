using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Delivery;

public sealed class DeliveryTests : IAsyncDisposable
{
    private readonly MailWorld _world = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    /// <summary>AC2.</summary>
    [Fact]
    public async Task A_message_lands_in_the_inbox_and_its_raw_form_is_kept_to_the_byte()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var raw = MailWorld.Message("a@x", subject: "Offer", text: "Here is the offer.\r\n\r\n.\r\nbye");

        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(raw));

        var message = Assert.Single(await _world.MessagesAsync(sam.Id));
        Assert.Equal("inbox", await _world.FolderOfAsync(message));
        Assert.Equal(("Offer", "kim@example.org", "a@x", raw.Length), (message.Subject, message.FromAddress, message.HeaderId, message.Size));
        Assert.StartsWith("Here is the offer.", message.Snippet, StringComparison.Ordinal);
        Assert.False(message.IsRead);
        Assert.Equal(_world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), message.ReceivedAt);

        var files = _world.Factory.Services.GetRequiredService<MailFiles>();
        await using var stored = (await files.OpenAsync(message.RawObject, Cancel))!;
        using var copy = new MemoryStream();
        await stored.CopyToAsync(copy, Cancel);
        Assert.Equal(raw, copy.ToArray());
    }

    /// <summary>
    /// One such letter used to end the server, and the sender's next tries ended it again (E168). It
    /// is kept, and the words that are in it can be read.
    /// </summary>
    [Fact]
    public async Task A_letter_built_to_crash_the_server_is_delivered_as_text()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var html = "<style>" + string.Concat(Enumerable.Repeat("@media all{", 100_000)) + "</style><p>Open me</p>";
        var raw = Encoding.UTF8.GetBytes($"From: kim@example.org\r\nSubject: Boom\r\nMessage-ID: <boom@x>\r\nContent-Type: text/html\r\n\r\n{html}");

        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(raw));
        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(MailWorld.Message("next@x", subject: "Next")));

        var messages = await _world.MessagesAsync(sam.Id);
        Assert.Equal([("Boom", "Open me"), ("Next", "Some words.")], messages.Select(m => (m.Subject, m.Snippet)));
        var files = _world.Factory.Services.GetRequiredService<MailFiles>();
        await using var stored = (await files.OpenAsync(messages[0].BodyObject, Cancel))!;
        var body = await System.Text.Json.JsonSerializer.DeserializeAsync<StoredBody>(stored, cancellationToken: Cancel);
        Assert.Equal(("Open me", null), (body!.Text, body.Html));
    }

    [Fact]
    public async Task Nothing_readable_reaches_the_object_store()
    {
        await _world.PersonAsync("sam@example.com");
        await _world.DeliverAsync(MailWorld.Message("a@x", text: "the password is swordfish"));

        Assert.NotEmpty(_world.Store.Names);
        Assert.All(_world.Store.Names, name =>
        {
            Assert.DoesNotContain("sam", name, StringComparison.Ordinal);
            Assert.True(_world.Store[name].AsSpan().IndexOf("swordfish"u8) < 0);
        });
    }

    [Theory]
    [InlineData("nobody@example.com")]
    [InlineData("sam@elsewhere.example")]
    [InlineData("not an address")]
    [InlineData("")]
    public async Task Mail_for_nobody_is_refused_for_good(string to)
    {
        await _world.PersonAsync("sam@example.com");

        Assert.Equal(DeliveryResult.NoSuchAddress, await _world.DeliverAsync(MailWorld.Message("a@x"), to));
        Assert.Empty(_world.Store.Names);
    }

    /// <summary>AC4: Cloudflare hands a message over again when it did not hear the answer.</summary>
    [Fact]
    public async Task The_same_message_again_is_there_once()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var raw = MailWorld.Message("a@x");

        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(raw));
        Assert.Equal(DeliveryResult.Duplicate, await _world.DeliverAsync(raw));
        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(MailWorld.Message("b@x")));

        Assert.Equal(2, (await _world.MessagesAsync(sam.Id)).Count);
    }

    /// <summary>All of them looked for a duplicate and found none before the first was written.</summary>
    [Fact]
    public async Task The_same_message_many_times_at_once_is_there_once()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var raw = MailWorld.Message("a@x");
        var go = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _world.Store.Hold = go.Task;

        var deliveries = Enumerable.Range(0, 8).Select(_ => Task.Run(() => _world.DeliverAsync(raw), Cancel)).ToList();
        while (_world.Store.Waiting < deliveries.Count)
        {
            await Task.Delay(10, Cancel);
        }

        go.SetResult();
        var results = await Task.WhenAll(deliveries);

        Assert.Equal(2, _world.Store.Names.Count);

        Assert.Single(results, DeliveryResult.Delivered);
        var message = Assert.Single(await _world.MessagesAsync(sam.Id));
        var mailbox = await _world.Factory.WithDbAsync(db => db.Mailboxes.SingleAsync(m => m.Id == sam.Id, Cancel));
        Assert.Equal(raw.Length, mailbox.UsedBytes);
        Assert.Equal(mailbox.Revision, message.Revision);
    }

    [Fact]
    public async Task A_group_gets_one_stored_file_and_a_message_each()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var kim = await _world.PersonAsync("kim@example.com");
        await using (var scope = _world.Factory.Services.CreateAsyncScope())
        {
            await scope.ServiceProvider.GetRequiredService<Mail.Mailboxes.AddressBook>()
                .AddAddressAsync(Security.EmailAddress.Parse("team@example.com")!, [sam.Id, kim.Id], Cancel);
        }

        await _world.DeliverAsync(MailWorld.Message("a@x", to: "team@example.com"), "team@example.com");

        var mine = Assert.Single(await _world.MessagesAsync(sam.Id));
        var theirs = Assert.Single(await _world.MessagesAsync(kim.Id));
        Assert.Equal(mine.RawObject, theirs.RawObject);
        Assert.NotEqual(mine.Id, theirs.Id);
        Assert.Equal(2, _world.Store.Names.Count);
    }

    /// <summary>The sender tries again later, so a store that is down or a full mailbox loses nothing.</summary>
    [Fact]
    public async Task When_the_store_is_down_nothing_is_half_written()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        _world.Store.Down = true;
        await Assert.ThrowsAsync<ObjectStoreUnavailableException>(() => _world.DeliverAsync(MailWorld.Message("a@x")));
        Assert.Empty(await _world.MessagesAsync(sam.Id));

        _world.Store.Down = false;
        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(MailWorld.Message("a@x")));
    }

    [Fact]
    public async Task A_full_mailbox_asks_the_sender_to_wait()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        await _world.Factory.WithDbAsync(db => db.Mailboxes.ExecuteUpdateAsync(set => set.SetProperty(m => m.QuotaBytes, 1_000), Cancel));

        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(MailWorld.Message("a@x")));
        Assert.Equal(DeliveryResult.Full, await _world.DeliverAsync(MailWorld.Message("b@x", text: new string('x', 900))));

        Assert.Single(await _world.MessagesAsync(sam.Id));
    }

    [Fact]
    public async Task A_message_past_the_limit_is_refused_without_reading_it_all()
    {
        await _world.PersonAsync("sam@example.com");
        var endless = new EndlessStream();
        await using var scope = _world.Factory.Services.CreateAsyncScope();

        var result = await scope.ServiceProvider.GetRequiredService<Deliverer>().DeliverAsync(endless, "sam@example.com", Cancel);

        Assert.Equal(DeliveryResult.TooLarge, result);
        Assert.InRange(endless.Given, Deliverer.MaxMessageBytes, Deliverer.MaxMessageBytes + 1_000_000);
        Assert.Empty(_world.Store.Names);
    }

    [Fact]
    public async Task Spam_goes_to_the_spam_folder_with_the_reason()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var forged = Encoding.UTF8.GetBytes("Authentication-Results: mx.cloudflare.net; spf=fail; dkim=fail; dmarc=fail (p=reject)\r\nFrom: boss@example.com\r\nTo: sam@example.com\r\nSubject: Pay this\r\n\r\nnow");

        await _world.DeliverAsync(forged);

        var message = Assert.Single(await _world.MessagesAsync(sam.Id));
        Assert.Equal("spam", await _world.FolderOfAsync(message));
        Assert.Equal("forgedSender", message.SpamReasons);
    }

    [Theory]
    [InlineData("kim@example.org", "spam")]
    [InlineData("example.org", "spam")]
    [InlineData("ample.org", "inbox")]
    [InlineData("k%m@example.org", "inbox")]
    [InlineData("_im@example.org", "inbox")]
    [InlineData("' OR '1'='1", "inbox")]
    public async Task A_blocked_sender_or_domain_is_matched_exactly(string blocked, string folder)
    {
        var sam = await _world.PersonAsync("sam@example.com");
        await _world.Factory.WithDbAsync(async db =>
        {
            db.SenderRules.Add(new SenderRule { MailboxId = sam.Id, Sender = blocked, Allow = false });
            return await db.SaveChangesAsync(Cancel);
        });

        await _world.DeliverAsync(MailWorld.Message("a@x"));

        Assert.Equal(folder, await _world.FolderOfAsync(Assert.Single(await _world.MessagesAsync(sam.Id))));
    }

    [Fact]
    public async Task A_rule_sorts_labels_and_marks_what_it_matches_and_nothing_else()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var folder = new MailFolder { MailboxId = sam.Id, Kind = "custom", Name = "Shop" };
        var label = new MailLabel { MailboxId = sam.Id, Name = "Receipts", Color = "green" };
        await _world.Factory.WithDbAsync(async db =>
        {
            db.AddRange(folder, label, new MailRule
            {
                MailboxId = sam.Id,
                Name = "Receipts",
                FromContains = "SHOP@",
                SubjectContains = "receipt",
                MoveToFolderId = folder.Id,
                AddLabelId = label.Id,
                MarkRead = true,
                Star = true,
            });
            return await db.SaveChangesAsync(Cancel);
        });

        await _world.DeliverAsync(MailWorld.Message("a@x", from: "shop@example.org", subject: "Your Receipt 12"));
        await _world.DeliverAsync(MailWorld.Message("b@x", from: "shop@example.org", subject: "News"));

        var messages = await _world.MessagesAsync(sam.Id);
        Assert.Equal((folder.Id, true, true), (messages[0].FolderId, messages[0].IsRead, messages[0].IsStarred));
        Assert.Equal("inbox", await _world.FolderOfAsync(messages[1]));
        Assert.False(messages[1].IsRead);
        Assert.Equal([messages[0].Seq], await _world.Factory.WithDbAsync(db => db.MessageLabels.Select(l => l.MessageSeq).ToListAsync(Cancel)));
    }

    /// <summary>A rule that could pull spam into a folder would be a way around the filter.</summary>
    [Fact]
    public async Task Rules_do_not_touch_spam()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        await _world.Factory.WithDbAsync(async db =>
        {
            var archive = await db.Folders.SingleAsync(f => f.MailboxId == sam.Id && f.Kind == "archive", Cancel);
            db.Add(new SenderRule { MailboxId = sam.Id, Sender = "example.org" });
            db.Add(new MailRule { MailboxId = sam.Id, Name = "All", FromContains = "@", MoveToFolderId = archive.Id });
            return await db.SaveChangesAsync(Cancel);
        });

        await _world.DeliverAsync(MailWorld.Message("a@x"));

        Assert.Equal("spam", await _world.FolderOfAsync(Assert.Single(await _world.MessagesAsync(sam.Id))));
    }

    /// <summary>AC8, with the messages that break parsers.</summary>
    [Theory]
    [InlineData("")]
    [InlineData("no headers at all")]
    [InlineData("From: \0\0\r\nSubject: =?x?\r\nContent-Type: multipart/mixed\r\n\r\n\0\0")]
    public async Task A_broken_message_is_still_delivered(string raw)
    {
        var sam = await _world.PersonAsync("sam@example.com");

        Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(Encoding.UTF8.GetBytes(raw)));

        Assert.Single(await _world.MessagesAsync(sam.Id));
    }

    private sealed class EndlessStream : Stream
    {
        public long Given { get; private set; }

        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position
        {
            get => throw new NotSupportedException();
            set => throw new NotSupportedException();
        }

        public override int Read(byte[] buffer, int offset, int count)
        {
            Given += count;
            buffer.AsSpan(offset, count).Fill((byte)'x');
            return count;
        }

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
