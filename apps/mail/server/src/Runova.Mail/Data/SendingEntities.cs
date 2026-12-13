using Runova.Mail.Cloudflare;

namespace Runova.Mail.Data;

/// <summary>How far a message somebody writes here has come. A message that came in has none of these.</summary>
internal static class SendStates
{
    public const string Draft = "draft";

    /// <summary>Goes out at its time. The seconds in which Send can be undone are this too.</summary>
    public const string Scheduled = "scheduled";

    /// <summary>On its way, or waiting for another try.</summary>
    public const string Sending = "sending";
    public const string Sent = "sent";

    /// <summary>It did not go out, or nobody can say. It is in Drafts with the reason.</summary>
    public const string Failed = "failed";

    /// <summary>It went out, and somebody it was for did not get it.</summary>
    public const string Bounced = "bounced";
}

/// <summary>What became of a message for one person.</summary>
internal static class RecipientStates
{
    public const string Waiting = "waiting";
    public const string Sent = "sent";
    public const string Delayed = "delayed";
    public const string Delivered = "delivered";
    public const string Bounced = "bounced";

    /// <summary>It arrived, and they called it spam.</summary>
    public const string Complained = "complained";
}

/// <summary>A file a draft has. Its <paramref name="Index"/> is the attachment's number in the message.</summary>
internal sealed record DraftFile(int Index, string FileName, string ContentType, long Size, string? ContentId, bool Inline, string Object);

/// <summary>What a draft has that other messages do not. The rest is in its <see cref="MailMessage"/>.</summary>
internal sealed class MailDraft
{
    /// <summary>The message's <see cref="MailMessage.Id"/>, which the client made.</summary>
    public Guid Id { get; set; }

    public Guid MailboxId { get; set; }

    /// <summary>Goes up with every save, so two devices can not write over each other unseen.</summary>
    public int Version { get; set; }

    /// <summary>The message it answers or passes on, if that is still there.</summary>
    public Guid? AnswersId { get; set; }

    public bool IsForward { get; set; }

    public IReadOnlyList<DraftFile> Files { get; set; } = [];
}

internal sealed record RecipientState(string Address, string State, string? Detail, long At);

/// <summary>A message on its way out, and afterwards what is known about it.</summary>
internal sealed class OutgoingMail
{
    /// <summary>The message's <see cref="MailMessage.Id"/>.</summary>
    public Guid Id { get; set; }

    public Guid MailboxId { get; set; }

    /// <summary>
    /// This press of Send. A provider gets it as the key that makes a second try harmless, and names it
    /// in its events, so one about an earlier press is not taken for this one.
    /// </summary>
    public Guid SendId { get; set; }

    /// <summary>The draft's version that was sent, to know the same press when it comes twice.</summary>
    public int Version { get; set; }

    /// <summary>When Send was pressed.</summary>
    public long CreatedAt { get; set; }

    /// <summary>When it should go, and then when it is tried next. Null once nothing is left to do.</summary>
    public long? DueAt { get; set; }

    /// <summary>When the first try was, to know when to give up.</summary>
    public long? FirstTriedAt { get; set; }

    public int Tries { get; set; }

    /// <summary>
    /// When a provider was handed the message and did not say what became of it. While it is set the
    /// message may be out already.
    /// </summary>
    public long? HandedAt { get; set; }

    /// <summary>Our Message-ID, the same over every try.</summary>
    public string HeaderId { get; set; } = string.Empty;

    /// <summary>Who sent it, or null when it stayed on this server.</summary>
    public Guid? ProviderId { get; set; }

    /// <summary>What the provider calls it. Once it is known, the message is out.</summary>
    public string? ProviderMessageId { get; set; }

    public IReadOnlyList<RecipientState> Recipients { get; set; } = [];
}

/// <summary>
/// One thing done to a zone so that a provider can send for it, to undo later. Found again by what it
/// says and not by an id, so a try that stopped halfway is undone too.
/// </summary>
internal sealed record SendingChange(string Kind, CloudflareRecord Record)
{
    public const string Added = "added";

    /// <summary>Something else was there, and a person agreed to let it go.</summary>
    public const string Replaced = "replaced";

    /// <summary>Terms put into an SPF record that was there.</summary>
    public const string Spf = "spf";
}

/// <summary>The name and signature somebody uses with one of their addresses.</summary>
internal sealed class SenderIdentity
{
    public Guid MailboxId { get; set; }

    public Guid AddressId { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>HTML, cleaned before it is stored.</summary>
    public string Signature { get; set; } = string.Empty;

    /// <summary>The one a new message starts with.</summary>
    public bool IsDefault { get; set; }
}

/// <summary>An account at a sending service. Its key is in the server's secrets.</summary>
internal sealed class MailProvider
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    /// <summary>One of <see cref="Sending.ProviderKinds.All"/>.</summary>
    public string Kind { get; set; } = string.Empty;

    /// <summary>The one domains use that have none of their own.</summary>
    public bool IsDefault { get; set; }

    public long CreatedAt { get; set; }

    /// <summary>What the provider calls the hook it sends its events to, and where that points.</summary>
    public string? HookId { get; set; }

    public string? HookUrl { get; set; }

    /// <summary>Why nobody hears what became of a message.</summary>
    public string? HookProblem { get; set; }

    /// <summary>Why it does not send, such as a key that was taken back.</summary>
    public string? Problem { get; set; }
}
