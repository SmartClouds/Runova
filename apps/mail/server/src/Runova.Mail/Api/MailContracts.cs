using System.Diagnostics.CodeAnalysis;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Api;

/// <summary>A folder. <c>Kind</c> is <c>custom</c> for one the person made; clients name the others themselves.</summary>
internal sealed record FolderDto(Guid Id, string Kind, string Name, Guid? ParentId, int Position, int Total, int Unread);

internal sealed record LabelDto(Guid Id, string Name, string Color);

internal sealed record MailboxDto(
    long Revision, long UsedBytes, long QuotaBytes, IReadOnlyList<FolderDto> Folders, IReadOnlyList<LabelDto> Labels);

/// <summary>
/// A message as a list shows it. <c>SendState</c> is null for one that came in, and <c>draft</c>,
/// <c>scheduled</c>, <c>sending</c>, <c>sent</c>, <c>failed</c> or <c>bounced</c> for one written here.
/// </summary>
internal sealed record MessageSummaryDto(
    Guid Id,
    Guid ThreadId,
    Guid FolderId,
    Person From,
    IReadOnlyList<Person> To,
    string Subject,
    string Snippet,
    long? SentAt,
    long ReceivedAt,
    long Size,
    bool IsRead,
    bool IsStarred,
    bool HasAttachments,
    IReadOnlyList<string> SpamReasons,
    bool IsAnswered,
    string? SendState,
    long? SendAt,
    string? SendProblem,
    IReadOnlyList<Guid> LabelIds);

/// <summary>What became of a sent message for one person.</summary>
internal sealed record DeliveryDto(string Address, string State, string? Detail, long At);

/// <summary>
/// An opened message. The HTML is cleaned. <c>HasRemoteImages</c> says pictures from the internet were
/// left out, and asking again with <c>images=true</c> brings them back.
/// </summary>
internal sealed record MessageDto(
    MessageSummaryDto Summary,
    string? MessageId,
    IReadOnlyList<Person> Cc,
    IReadOnlyList<Person> Bcc,
    IReadOnlyList<Person> ReplyTo,
    string? SenderCheck,
    string? Text,
    string? Html,
    bool HasRemoteImages,
    IReadOnlyList<ReadAttachment> Attachments,
    IReadOnlyList<DeliveryDto> Deliveries);

/// <summary>
/// A conversation as a list shows it, by its newest message. A draft only counts as that when there is
/// nothing else. <c>SendState</c> is how far something written here is that has not gone out, such as
/// <c>draft</c>, <c>scheduled</c> or <c>failed</c>, and null when nothing waits. <c>To</c> is who the newest
/// one went to.
/// </summary>
internal sealed record ThreadDto(
    Guid Id,
    string Subject,
    string Snippet,
    IReadOnlyList<Person> People,
    IReadOnlyList<Person> To,
    int Count,
    int Unread,
    long ReceivedAt,
    bool IsStarred,
    bool HasAttachments,
    string? SendState,
    IReadOnlyList<Guid> LabelIds);

/// <summary><c>Next</c> is the cursor of the next page, or null on the last one.</summary>
internal sealed record ThreadPageDto(IReadOnlyList<ThreadDto> Items, string? Next);

/// <summary>
/// What changed. Put everything in <c>Folders</c>, <c>Labels</c> and <c>Messages</c> over what there is,
/// take out what <c>Deleted</c> names, and ask again with <c>Next</c> while there is <c>More</c>.
/// </summary>
internal sealed record ChangesDto(
    string Next,
    bool More,
    IReadOnlyList<FolderDto> Folders,
    IReadOnlyList<LabelDto> Labels,
    IReadOnlyList<MessageSummaryDto> Messages,
    IReadOnlyList<Guid> Deleted);

/// <summary>
/// Does one thing to messages, or to every message of conversations. <c>Action</c> is <c>read</c>,
/// <c>unread</c>, <c>star</c>, <c>unstar</c>, <c>archive</c>, <c>move</c> (with <c>FolderId</c>), <c>trash</c>,
/// <c>spam</c>, <c>notSpam</c>, <c>restore</c>, <c>delete</c>, <c>label</c> or <c>unlabel</c> (with <c>LabelId</c>).
/// With <c>InFolderId</c>, only the messages of a conversation that are in that folder are meant. Without it,
/// archive and move leave the ones in Sent there.
/// </summary>
internal sealed record ActionRequest(
    string? Action, IReadOnlyList<Guid>? MessageIds, IReadOnlyList<Guid>? ThreadIds, Guid? FolderId, Guid? LabelId, Guid? InFolderId = null);

/// <summary>Where a message was before an action.</summary>
internal sealed record ChangedMessageDto(Guid Id, Guid FolderId);

/// <summary>Which messages are not as they were, so that it can be undone for exactly those.</summary>
internal sealed record ActionResultDto(int Changed, IReadOnlyList<ChangedMessageDto> Messages);

internal sealed record FolderRequest(string? Name, Guid? ParentId);

internal sealed record RenameFolderRequest(string? Name);

internal sealed record LabelRequest(string? Name, string? Color);

internal sealed record SenderRequest(string? Sender, bool Allow);

internal sealed record SenderDto(Guid Id, string Sender, bool Allow);

internal sealed record RuleRequest(
    string? Name,
    string? FromContains,
    string? ToContains,
    string? SubjectContains,
    bool? HasAttachment,
    Guid? MoveToFolderId,
    Guid? AddLabelId,
    bool MarkRead = false,
    bool Star = false);

internal sealed record RuleDto(
    Guid Id,
    string Name,
    string? FromContains,
    string? ToContains,
    string? SubjectContains,
    bool? HasAttachment,
    Guid? MoveToFolderId,
    Guid? AddLabelId,
    bool MarkRead,
    bool Star);

[Mapper]
internal static partial class MailMapper
{
    public static partial FolderDto ToDto(MailFolder folder, int total, int unread);

    public static partial LabelDto ToDto(MailLabel label);

    public static partial SenderDto ToDto(SenderRule rule);

    public static partial RuleDto ToDto(MailRule rule);

    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.To), nameof(MessageSummaryDto.To))]
    [MapPropertyFromSource(nameof(MessageSummaryDto.From), Use = nameof(SenderOf))]
    [MapProperty(nameof(MailMessage.HasFiles), nameof(MessageSummaryDto.HasAttachments))]
    [MapProperty(nameof(MailMessage.SpamReasons), nameof(MessageSummaryDto.SpamReasons), Use = nameof(Split))]
    public static partial MessageSummaryDto ToSummary(MailMessage message, IReadOnlyList<Guid> labelIds);

    [MapProperty(nameof(MailMessage.HeaderId), nameof(MessageDto.MessageId))]
    [MapProperty(nameof(MailMessage.Dmarc), nameof(MessageDto.SenderCheck))]
    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.Cc), nameof(MessageDto.Cc))]
    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.Bcc), nameof(MessageDto.Bcc))]
    [MapProperty(nameof(MailMessage.Recipients) + "." + nameof(Recipients.ReplyTo), nameof(MessageDto.ReplyTo))]
    public static partial MessageDto ToDto(
        MailMessage message, MessageSummaryDto summary, string? text, string? html, bool hasRemoteImages, IReadOnlyList<DeliveryDto> deliveries);

    public static partial DeliveryDto ToDto(RecipientState recipient);

    /// <summary>Puts a request over a rule, a new one or one there is.</summary>
    [MapperIgnoreTarget(nameof(MailRule.Id))]
    [MapperIgnoreTarget(nameof(MailRule.MailboxId))]
    [MapperIgnoreTarget(nameof(MailRule.Position))]
    [MapProperty(nameof(RuleRequest.Name), nameof(MailRule.Name), Use = nameof(Trimmed))]
    [MapProperty(nameof(RuleRequest.FromContains), nameof(MailRule.FromContains), Use = nameof(TrimmedOrNull))]
    [MapProperty(nameof(RuleRequest.ToContains), nameof(MailRule.ToContains), Use = nameof(TrimmedOrNull))]
    [MapProperty(nameof(RuleRequest.SubjectContains), nameof(MailRule.SubjectContains), Use = nameof(TrimmedOrNull))]
    public static partial void Apply(RuleRequest request, [MappingTarget] MailRule rule);

    private static Person SenderOf(MailMessage message) => new(message.FromName, message.FromAddress);

    [SuppressMessage("Performance", "CA1859", Justification = "Mapperly wants the target's own type.")]
    private static IReadOnlyList<string> Split(string reasons) => reasons.Split(',', StringSplitOptions.RemoveEmptyEntries);

    private static string Trimmed(string? text) => text?.Trim() ?? string.Empty;

    private static string? TrimmedOrNull(string? text) => string.IsNullOrWhiteSpace(text) ? null : text.Trim();
}
