using Runova.Mail.Messages;

namespace Runova.Mail.Data;

/// <summary>Everybody a message names besides its sender.</summary>
internal sealed record Recipients(IReadOnlyList<Person> To, IReadOnlyList<Person> Cc, IReadOnlyList<Person> Bcc, IReadOnlyList<Person> ReplyTo)
{
    public static readonly Recipients None = new([], [], [], []);
}

/// <summary>
/// A message in somebody's mailbox: what a list shows and what the person did with it. The message
/// itself is in the object store.
/// </summary>
internal sealed class MailMessage
{
    /// <summary>The order messages were stored in, and their row in the search index.</summary>
    public long Seq { get; set; }

    /// <summary>What clients call it.</summary>
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid MailboxId { get; set; }

    public Guid FolderId { get; set; }

    public Guid ThreadId { get; set; }

    public long Revision { get; set; }

    /// <summary>The Message-ID without its brackets, or null when it had none.</summary>
    public string? HeaderId { get; set; }

    /// <summary>SHA-256 of the raw message, to know a second copy by.</summary>
    public byte[] ContentHash { get; set; } = [];

    public string? FromName { get; set; }

    public string FromAddress { get; set; } = string.Empty;

    public Recipients Recipients { get; set; } = Recipients.None;

    public string Subject { get; set; } = string.Empty;

    /// <summary>The subject in lower case without "Re:" and the like, to find a thread by.</summary>
    public string BaseSubject { get; set; } = string.Empty;

    public string Snippet { get; set; } = string.Empty;

    /// <summary>When the sender says it was written. Lists go by <see cref="ReceivedAt"/>, which nobody can make up.</summary>
    public long? SentAt { get; set; }

    public long ReceivedAt { get; set; }

    /// <summary>The raw message's size in bytes.</summary>
    public long Size { get; set; }

    public bool IsRead { get; set; }

    public bool IsStarred { get; set; }

    public IReadOnlyList<ReadAttachment> Attachments { get; set; } = [];

    /// <summary>Whether any of them is more than a picture inside the text, for lists and searches to ask.</summary>
    public bool HasFiles { get; set; }

    public double SpamScore { get; set; }

    /// <summary>Names from <see cref="Spam.SpamReasons"/>, with commas between them.</summary>
    public string SpamReasons { get; set; } = string.Empty;

    public string? Dmarc { get; set; }

    /// <summary>What its words were learned as: null for nothing yet.</summary>
    public bool? LearnedAsSpam { get; set; }

    /// <summary>Where it was before it went to spam or trash, so it can go back.</summary>
    public Guid? PreviousFolderId { get; set; }

    /// <summary>When it came into its folder. Spam and trash are emptied by this.</summary>
    public long MovedAt { get; set; }

    /// <summary>One of <see cref="SendStates"/>, or null for a message that came in.</summary>
    public string? SendState { get; set; }

    /// <summary>When a scheduled message goes.</summary>
    public long? SendAt { get; set; }

    /// <summary>Why it did not go out, or is not out yet, in words.</summary>
    public string? SendProblem { get; set; }

    /// <summary>The person answered it from here.</summary>
    public bool IsAnswered { get; set; }

    /// <summary>The Message-ID a provider put in place of ours, so an answer to it is found too.</summary>
    public string? OtherHeaderId { get; set; }

    /// <summary>Empty for a draft, which has no raw form yet.</summary>
    public string RawObject { get; set; } = string.Empty;

    public string BodyObject { get; set; } = string.Empty;
}

/// <summary>An id a message answers or refers to, so a thread is found from either end.</summary>
internal sealed class MessageReference
{
    public long MessageSeq { get; set; }

    public Guid MailboxId { get; set; }

    public string HeaderId { get; set; } = string.Empty;
}

internal sealed class MessageLabel
{
    public long MessageSeq { get; set; }

    public Guid LabelId { get; set; }
}

/// <summary>Something a client may still have that is gone: a message, a folder or a label.</summary>
internal sealed class MailDeletion
{
    public Guid MailboxId { get; set; }

    public Guid ItemId { get; set; }

    public long Revision { get; set; }

    public long At { get; set; }
}

/// <summary>A sender, or a whole domain, a person always or never wants to hear from.</summary>
internal sealed class SenderRule
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid MailboxId { get; set; }

    /// <summary>An address or a domain in lower case.</summary>
    public string Sender { get; set; } = string.Empty;

    public bool Allow { get; set; }
}

/// <summary>What to do with mail that matches. Every condition that is set has to match.</summary>
internal sealed class MailRule
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid MailboxId { get; set; }

    public string Name { get; set; } = string.Empty;

    public int Position { get; set; }

    public string? FromContains { get; set; }

    public string? ToContains { get; set; }

    public string? SubjectContains { get; set; }

    public bool? HasAttachment { get; set; }

    public Guid? MoveToFolderId { get; set; }

    public Guid? AddLabelId { get; set; }

    public bool MarkRead { get; set; }

    public bool Star { get; set; }
}

/// <summary>How often a word was in mail a person marked as spam, and in mail they did not.</summary>
internal sealed class SpamWord
{
    public Guid MailboxId { get; set; }

    public long Word { get; set; }

    public int Spam { get; set; }

    public int Ham { get; set; }
}

/// <summary>A secret the server made for itself, sealed with its Data Protection keys.</summary>
internal sealed class ServerSecret
{
    public string Name { get; set; } = string.Empty;

    public string Value { get; set; } = string.Empty;
}
