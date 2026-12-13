using System.Text.Json;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Messages;
using Runova.Mail.Spam;

namespace Runova.Mail.Tests.Api;

public sealed class MapperTests
{
    private static readonly Person _kim = new("Kim", "kim@example.org");
    private static readonly Person _sam = new(null, "sam@example.com");

    private static MailMessage Row() => new()
    {
        Seq = 7,
        MailboxId = Guid.NewGuid(),
        FolderId = Guid.NewGuid(),
        ThreadId = Guid.NewGuid(),
        HeaderId = "a@x",
        FromName = "Kim",
        FromAddress = "kim@example.org",
        Recipients = new Recipients([_sam], [_kim], [new Person("Hidden", "h@x.example")], [_sam]),
        Subject = "Offer",
        Snippet = "Here",
        SentAt = 1,
        ReceivedAt = 2,
        Size = 3,
        IsRead = true,
        IsStarred = true,
        HasFiles = true,
        Attachments = [new ReadAttachment(0, "a.pdf", "application/pdf", 9, null, false)],
        SpamReasons = "words,noSender",
        Dmarc = "pass",
        RawObject = "mail/raw-name",
        BodyObject = "mail/body-name",
        ContentHash = [1, 2, 3],
    };

    [Fact]
    public void A_summary_has_what_a_list_shows()
    {
        var row = Row();
        var label = Guid.NewGuid();

        var summary = MailMapper.ToSummary(row, [label]);

        Assert.Equal((row.Id, row.ThreadId, row.FolderId, _kim, "Offer", "Here"), (summary.Id, summary.ThreadId, summary.FolderId, summary.From, summary.Subject, summary.Snippet));
        Assert.Equal((1L, 2L, 3L, true, true, true), (summary.SentAt!.Value, summary.ReceivedAt, summary.Size, summary.IsRead, summary.IsStarred, summary.HasAttachments));
        Assert.Equal(_sam, Assert.Single(summary.To));
        Assert.Equal(["words", "noSender"], summary.SpamReasons);
        Assert.Equal(label, Assert.Single(summary.LabelIds));
    }

    /// <summary>Where a message's files are is the server's own business.</summary>
    [Fact]
    public void An_opened_message_has_the_rest_and_not_where_its_files_are()
    {
        var row = Row();

        var message = MailMapper.ToDto(row, MailMapper.ToSummary(row, []), "text", "<p>html</p>", hasRemoteImages: true, [new DeliveryDto("kim@example.org", "delivered", null, 5)]);

        Assert.Equal(("a@x", "pass", "text", "<p>html</p>", true), (message.MessageId, message.SenderCheck, message.Text, message.Html, message.HasRemoteImages));
        Assert.Equal((_kim, "h@x.example", _sam), (Assert.Single(message.Cc), Assert.Single(message.Bcc).Address, Assert.Single(message.ReplyTo)));
        Assert.Equal("a.pdf", Assert.Single(message.Attachments).FileName);
        Assert.Equal("delivered", Assert.Single(message.Deliveries).State);
        var json = JsonSerializer.Serialize(message);
        Assert.DoesNotContain("raw-name", json, StringComparison.Ordinal);
        Assert.DoesNotContain("body-name", json, StringComparison.Ordinal);
    }

    [Fact]
    public void Folders_labels_senders_and_rules_are_copied_whole()
    {
        var folder = new MailFolder { Kind = "custom", Name = "Trips", ParentId = Guid.NewGuid(), Position = 8 };
        Assert.Equal(new FolderDto(folder.Id, "custom", "Trips", folder.ParentId, 8, 5, 2), MailMapper.ToDto(folder, 5, 2));

        var label = new MailLabel { Name = "Work", Color = "blue" };
        Assert.Equal(new LabelDto(label.Id, "Work", "blue"), MailMapper.ToDto(label));

        var sender = new SenderRule { Sender = "x.example", Allow = true };
        Assert.Equal(new SenderDto(sender.Id, "x.example", true), MailMapper.ToDto(sender));

        var rule = new MailRule { MailboxId = Guid.NewGuid(), Position = 4 };
        MailMapper.Apply(new RuleRequest(" Receipts ", " shop ", "  ", "receipt", true, folder.Id, label.Id, MarkRead: true, Star: true), rule);
        Assert.Equal(4, rule.Position);
        Assert.Equal(new RuleDto(rule.Id, "Receipts", "shop", null, "receipt", true, folder.Id, label.Id, true, true), MailMapper.ToDto(rule));
    }

    [Fact]
    public void A_delivered_message_becomes_a_row()
    {
        var read = new ReadMessage
        {
            From = _kim,
            To = [_sam],
            Subject = "Re: Offer",
            SentAt = DateTimeOffset.FromUnixTimeMilliseconds(1_000),
            MessageId = "a@x",
            Snippet = "Here",
            Attachments = [new ReadAttachment(0, "p.png", "image/png", 9, "p", true)],
            Checks = new SenderChecks("pass", "pass", "pass", "none"),
        };
        var (mailbox, thread, folder, previous) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());

        var row = MessageMapper.ToRow(
            new IncomingMessage(read, new SpamVerdict(false, 1.5, ["words"]), new StoredForm([1], 10, "raw", "body"), new Placement(folder, previous, true, true)),
            mailbox, thread, revision: 3, receivedAt: 4, movedAt: 5);

        Assert.Equal((mailbox, thread, folder, previous), (row.MailboxId, row.ThreadId, row.FolderId, row.PreviousFolderId!.Value));
        Assert.Equal(("a@x", "Kim", "kim@example.org", "Re: Offer", "offer", "Here", "pass"), (row.HeaderId, row.FromName, row.FromAddress, row.Subject, row.BaseSubject, row.Snippet, row.Dmarc));
        Assert.Equal((1_000L, 3L, 4L, 5L, 10L), (row.SentAt!.Value, row.Revision, row.ReceivedAt, row.MovedAt, row.Size));
        Assert.Equal((true, true, false, 1.5, "words", "raw", "body"), (row.IsRead, row.IsStarred, row.HasFiles, row.SpamScore, row.SpamReasons, row.RawObject, row.BodyObject));
        Assert.Equal(_sam, Assert.Single(row.Recipients.To));
        Assert.Null(row.LearnedAsSpam);
    }
}
