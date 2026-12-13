using System.Text.Json;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Messages;
using Runova.Mail.Sending;

namespace Runova.Mail.Tests.Sending;

public sealed class SendingMapperTests
{
    private static readonly Person _kim = new("Kim", "kim@example.org");
    private static readonly DraftFile _file = new(3, "a.png", "image/png", 9, "cid@x", true, "mail/secret-name");

    private static ReadMessage Written() => new()
    {
        From = new Person("Sam", "sam@example.com"),
        To = [_kim],
        Cc = [new Person(null, "lee@example.org")],
        Bcc = [new Person(null, "boss@example.org")],
        Subject = "Re: Offer",
        Text = "Hello",
        Snippet = "Hello",
        Attachments = [SendingMapper.ToAttachment(_file), SendingMapper.ToAttachment(_file with { Index = 4, Inline = false })],
    };

    [Fact]
    public void A_draft_becomes_a_row_that_is_read_and_marked()
    {
        var content = new WrittenMessage(Guid.CreateVersion7(), Written(), "draft", string.Empty, "mail/body", 77);
        var (mailbox, folder, thread) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());

        var row = SendingMapper.ToRow(content, mailbox, folder, thread, revision: 5, isStarred: true, receivedAt: 10, movedAt: 11);

        Assert.Equal((content.Id, mailbox, folder, thread, 5L), (row.Id, row.MailboxId, row.FolderId, row.ThreadId, row.Revision));
        Assert.Equal(("Sam", "sam@example.com", "Re: Offer", "Hello"), (row.FromName, row.FromAddress, row.Subject, row.Snippet));
        Assert.Equal((true, true, true, "draft", 77L, 10L, 11L), (row.IsRead, row.IsStarred, row.HasFiles, row.SendState, row.Size, row.ReceivedAt, row.MovedAt));
        Assert.Equal(("mail/body", string.Empty), (row.BodyObject, row.RawObject));
        Assert.Equal("boss@example.org", Assert.Single(row.Recipients.Bcc).Address);
        Assert.Equal(2, row.Attachments.Count);
    }

    [Fact]
    public void A_draft_is_shown_without_where_its_files_are()
    {
        var row = SendingMapper.ToRow(
            new WrittenMessage(Guid.CreateVersion7(), Written(), "draft", string.Empty, "mail/body", 77), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), 5, false, 10, 11);
        (row.SendState, row.SendAt, row.SendProblem) = ("failed", 99, "No such person.");
        var answers = Guid.NewGuid();

        var draft = SendingMapper.ToDto(row, 4, answers, true, "<p>Hello</p>", [SendingMapper.ToDto(_file)]);

        Assert.Equal((row.Id, 4, row.ThreadId, answers, true), (draft.Id, draft.Version, draft.ThreadId, draft.AnswersId!.Value, draft.IsForward));
        Assert.Equal((new Person("Sam", "sam@example.com"), _kim), (draft.From, Assert.Single(draft.To)));
        Assert.Equal(("lee@example.org", "boss@example.org"), (Assert.Single(draft.Cc).Address, Assert.Single(draft.Bcc).Address));
        Assert.Equal(("failed", 99L, "No such person.", 10L), (draft.SendState, draft.SendAt!.Value, draft.SendProblem, draft.SavedAt));
        var file = Assert.Single(draft.Files);
        Assert.Equal((3, "a.png", "image/png", 9L, "cid@x", true), (file.Index, file.FileName, file.ContentType, file.Size, file.ContentId, file.Inline));
        Assert.DoesNotContain("secret-name", JsonSerializer.Serialize(draft), StringComparison.Ordinal);
    }

    [Fact]
    public void A_sent_message_becomes_a_row_with_its_ids()
    {
        var sent = Written() with { MessageId = "ours@example.com", SentAt = DateTimeOffset.FromUnixTimeMilliseconds(5_000) };

        var row = SendingMapper.ToRow(
            new WrittenMessage(Guid.CreateVersion7(), sent, "sent", "mail/raw", "mail/body", 77, "theirs@x"), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), 5, false, 10, 11);

        Assert.Equal(("ours@example.com", "theirs@x", 5_000L, "sent", "mail/raw"), (row.HeaderId, row.OtherHeaderId, row.SentAt!.Value, row.SendState, row.RawObject));
    }

    [Fact]
    public void A_provider_is_shown_without_its_hook()
    {
        var account = new MailProvider { Kind = "resend", IsDefault = true, CreatedAt = 4, HookId = "hook-id", HookUrl = "https://m.example/hooks/1", Problem = "Bad", HookProblem = "No" };

        var shown = ProviderMapper.ToDto(account);

        Assert.Equal(new ProviderDto(account.Id, "resend", true, 4, "Bad", "No"), shown);
        Assert.DoesNotContain("hook-id", JsonSerializer.Serialize(shown), StringComparison.Ordinal);
    }

    [Fact]
    public void Addresses_and_deliveries_are_copied_whole()
    {
        var address = new SendingAddress(Guid.NewGuid(), "sam@example.com", "Sam", "<b>S</b>", true);

        Assert.Equal(new IdentityDto(address.AddressId, "sam@example.com", "Sam", "<b>S</b>", true), SendingMapper.ToDto(address));
        Assert.Equal(new DeliveryDto("a@b.example", "bounced", "Full", 4), MailMapper.ToDto(new RecipientState("a@b.example", "bounced", "Full", 4)));
    }
}
