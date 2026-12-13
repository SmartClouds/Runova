using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;
using Runova.Mail.Messages;
using Runova.Mail.Spam;

namespace Runova.Mail.Delivery;

/// <summary>The raw message as it was stored.</summary>
internal sealed record StoredForm(byte[] ContentHash, long Size, string RawObject, string BodyObject);

/// <summary>Where a message goes and what is already done to it, decided before it is stored.</summary>
internal sealed record Placement(Guid FolderId, Guid? PreviousFolderId, bool IsRead, bool IsStarred);

/// <summary>Everything known about a message on its way into one mailbox.</summary>
internal sealed record IncomingMessage(ReadMessage Message, SpamVerdict Verdict, StoredForm Stored, Placement Placement);

[Mapper]
internal static partial class MessageMapper
{
    /// <summary>A message as a new row. Its thread and revision come from the transaction that stores it.</summary>
    [MapNestedProperties(nameof(IncomingMessage.Message))]
    [MapNestedProperties(nameof(IncomingMessage.Stored))]
    [MapNestedProperties(nameof(IncomingMessage.Placement))]
    [MapProperty("Message.MessageId", nameof(MailMessage.HeaderId))]
    [MapProperty("Message.From.Name", nameof(MailMessage.FromName))]
    [MapProperty("Message.From.Address", nameof(MailMessage.FromAddress))]
    [MapProperty("Message.Checks.Dmarc", nameof(MailMessage.Dmarc))]
    [MapProperty("Message.SentAt", nameof(MailMessage.SentAt), Use = nameof(Milliseconds))]
    [MapProperty("Message", nameof(MailMessage.Recipients), Use = nameof(RecipientsOf))]
    [MapProperty("Message.Subject", nameof(MailMessage.BaseSubject), Use = nameof(BaseSubjectOf))]
    [MapProperty("Message.Attachments", nameof(MailMessage.HasFiles), Use = nameof(AnyFiles))]
    [MapProperty("Verdict.Score", nameof(MailMessage.SpamScore))]
    [MapProperty("Verdict.Reasons", nameof(MailMessage.SpamReasons), Use = nameof(Joined))]
    [MapperIgnoreTarget(nameof(MailMessage.Seq))]
    [MapperIgnoreTarget(nameof(MailMessage.Id))]
    [MapperIgnoreTarget(nameof(MailMessage.LearnedAsSpam))]
    [MapperIgnoreTarget(nameof(MailMessage.SendState))]
    [MapperIgnoreTarget(nameof(MailMessage.SendAt))]
    [MapperIgnoreTarget(nameof(MailMessage.SendProblem))]
    [MapperIgnoreTarget(nameof(MailMessage.IsAnswered))]
    [MapperIgnoreTarget(nameof(MailMessage.OtherHeaderId))]
    public static partial MailMessage ToRow(
        IncomingMessage incoming, Guid mailboxId, Guid threadId, long revision, long receivedAt, long movedAt);

    private static Recipients RecipientsOf(ReadMessage message) => new(message.To, message.Cc, message.Bcc, message.ReplyTo);

    private static string BaseSubjectOf(string subject) => Threads.BaseSubject(subject).Subject;

    private static bool AnyFiles(IReadOnlyList<ReadAttachment> attachments) => attachments.Any(file => !file.Inline);

    private static long? Milliseconds(DateTimeOffset? at) => at?.ToUnixTimeMilliseconds();

    private static string Joined(IReadOnlyList<string> reasons) => string.Join(',', reasons);
}
