using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <summary>
/// A draft as a client wrote it. <c>Version</c> is the one it started from, and 0 for a new draft.
/// <c>From</c> is one of the person's own addresses, or null for their usual one. <c>AnswersId</c> is
/// the message it answers, or passes on when <c>IsForward</c> is set.
/// </summary>
internal sealed record DraftRequest(
    int Version,
    string? From,
    IReadOnlyList<Person>? To,
    IReadOnlyList<Person>? Cc,
    IReadOnlyList<Person>? Bcc,
    string? Subject,
    string? Html,
    Guid? AnswersId = null,
    bool IsForward = false);

/// <summary>A file of a draft. The text shows a picture as <c>cid:</c> and its <c>ContentId</c>.</summary>
internal sealed record DraftFileDto(int Index, string FileName, string ContentType, long Size, string? ContentId, bool Inline);

internal sealed record DraftDto(
    Guid Id,
    int Version,
    Guid ThreadId,
    Person From,
    IReadOnlyList<Person> To,
    IReadOnlyList<Person> Cc,
    IReadOnlyList<Person> Bcc,
    string Subject,
    string Html,
    Guid? AnswersId,
    bool IsForward,
    IReadOnlyList<DraftFileDto> Files,
    long SavedAt,
    string SendState,
    long? SendAt,
    string? SendProblem);

/// <summary>
/// Takes the attachments of a message along, to pass them on. With <c>PicturesOnly</c>, just the ones its
/// text shows, for an answer that quotes it.
/// </summary>
internal sealed record CopyFilesRequest(Guid MessageId, bool PicturesOnly = false);

/// <summary>
/// Sends a draft: at <c>At</c>, or after <c>UndoSeconds</c> (0 to 60) in which it can be taken back.
/// <c>Version</c> is the one the person saw, so nothing goes out that they did not read.
/// </summary>
internal sealed record SendRequest(int Version, long? At = null, int UndoSeconds = 0);

/// <summary>How far a message is after Send or after taking it back.</summary>
internal sealed record SendStateDto(Guid Id, string SendState, long? SendAt);

/// <summary>An address the person can write from. The signature is HTML.</summary>
internal sealed record IdentityDto(Guid AddressId, string Address, string Name, string Signature, bool IsDefault);

internal sealed record IdentityRequest(string? Name, string? Signature, bool IsDefault);

/// <summary>A message written here as its mailbox keeps it: a draft, or one that has gone out.</summary>
internal sealed record WrittenMessage(
    Guid Id, ReadMessage Message, string SendState, string RawObject, string BodyObject, long Size, string? OtherHeaderId = null);

[Mapper]
internal static partial class SendingMapper
{
    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.To), nameof(DraftDto.To))]
    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.Cc), nameof(DraftDto.Cc))]
    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.Bcc), nameof(DraftDto.Bcc))]
    [MapProperty(nameof(MailMessage.ReceivedAt), nameof(DraftDto.SavedAt))]
    [MapPropertyFromSource(nameof(DraftDto.From), Use = nameof(SenderOf))]
    [MapProperty(nameof(MailMessage.SendState), nameof(DraftDto.SendState), Use = nameof(StateOf))]
    public static partial DraftDto ToDto(
        MailMessage message, int version, Guid? answersId, bool isForward, string html, IReadOnlyList<DraftFileDto> files);

    /// <summary>The store's name of a file is nobody's business.</summary>
    [MapperIgnoreSource(nameof(DraftFile.Object))]
    public static partial DraftFileDto ToDto(DraftFile file);

    [MapperIgnoreSource(nameof(DraftFile.Object))]
    public static partial ReadAttachment ToAttachment(DraftFile file);

    public static partial IdentityDto ToDto(SendingAddress address);

    [MapNestedProperties(nameof(WrittenMessage.Message))]
    [MapProperty("Message.MessageId", nameof(MailMessage.HeaderId))]
    [MapProperty("Message.SentAt", nameof(MailMessage.SentAt), Use = nameof(Milliseconds))]
    [MapProperty("Message.From.Name", nameof(MailMessage.FromName))]
    [MapProperty("Message.From.Address", nameof(MailMessage.FromAddress))]
    [MapProperty("Message", nameof(MailMessage.Recipients), Use = nameof(RecipientsOf))]
    [MapProperty("Message.Subject", nameof(MailMessage.BaseSubject), Use = nameof(BaseSubjectOf))]
    [MapProperty("Message.Attachments", nameof(MailMessage.HasFiles), Use = nameof(AnyFiles))]
    [MapValue(nameof(MailMessage.IsRead), true)]
    [MapperIgnoreTarget(nameof(MailMessage.Seq))]
    [MapperIgnoreTarget(nameof(MailMessage.ContentHash))]
    [MapperIgnoreTarget(nameof(MailMessage.SpamScore))]
    [MapperIgnoreTarget(nameof(MailMessage.SpamReasons))]
    [MapperIgnoreTarget(nameof(MailMessage.Dmarc))]
    [MapperIgnoreTarget(nameof(MailMessage.LearnedAsSpam))]
    [MapperIgnoreTarget(nameof(MailMessage.PreviousFolderId))]
    [MapperIgnoreTarget(nameof(MailMessage.SendAt))]
    [MapperIgnoreTarget(nameof(MailMessage.SendProblem))]
    [MapperIgnoreTarget(nameof(MailMessage.IsAnswered))]
    public static partial MailMessage ToRow(
        WrittenMessage written, Guid mailboxId, Guid folderId, Guid threadId, long revision, bool isStarred, long receivedAt, long movedAt);

    private static long? Milliseconds(DateTimeOffset? at) => at?.ToUnixTimeMilliseconds();

    private static Person SenderOf(MailMessage message) => new(message.FromName, message.FromAddress);

    private static string StateOf(string? state) => state ?? SendStates.Sent;

    private static Recipients RecipientsOf(ReadMessage message) => new(message.To, message.Cc, message.Bcc, message.ReplyTo);

    private static string BaseSubjectOf(string subject) => Threads.BaseSubject(subject).Subject;

    private static bool AnyFiles(IReadOnlyList<ReadAttachment> attachments) => attachments.Any(file => !file.Inline);
}
