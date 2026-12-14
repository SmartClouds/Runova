namespace Runova.Mail.Messages;

/// <summary>Somebody on a message. The address is in lower case.</summary>
internal sealed record Person(string? Name, string Address);

/// <summary>One attachment, numbered in the order they stand in the message.</summary>
internal sealed record ReadAttachment(int Index, string FileName, string ContentType, long Size, string? ContentId, bool Inline);

/// <summary>What Cloudflare found when it checked who sent the message. Null where it did not say.</summary>
internal sealed record SenderChecks(string? Spf, string? Dkim, string? Dmarc, string? DmarcPolicy)
{
    public static readonly SenderChecks None = new(null, null, null, null);

    /// <summary>For a message between two people of this server.</summary>
    public static readonly SenderChecks OwnServer = new("pass", "pass", "pass", null);
}

/// <summary>A raw message, read. Nothing in it is trusted: every text came from whoever sent it.</summary>
internal sealed record ReadMessage
{
    /// <summary>An empty address when the message does not say.</summary>
    public required Person From { get; init; }

    public IReadOnlyList<Person> To { get; init; } = [];

    public IReadOnlyList<Person> Cc { get; init; } = [];

    public IReadOnlyList<Person> Bcc { get; init; } = [];

    public IReadOnlyList<Person> ReplyTo { get; init; } = [];

    public string Subject { get; init; } = string.Empty;

    public DateTimeOffset? SentAt { get; init; }

    /// <summary>Without the angle brackets, like every other id here.</summary>
    public string? MessageId { get; init; }

    public string? InReplyTo { get; init; }

    public IReadOnlyList<string> References { get; init; } = [];

    /// <summary>The plain text, or what the HTML says when there is none. <see cref="MessageReader.With"/> adds that.</summary>
    public string? Text { get; init; }

    /// <summary>The HTML as it came. Never shown before it is cleaned.</summary>
    public string? Html { get; init; }

    /// <summary>A link in the HTML says one place and leads to another.</summary>
    public bool HasMisleadingLink { get; init; }

    public string Snippet { get; init; } = string.Empty;

    public IReadOnlyList<ReadAttachment> Attachments { get; init; } = [];

    public SenderChecks Checks { get; init; } = SenderChecks.None;
}

/// <summary>An attachment and its bytes.</summary>
internal sealed record OpenedAttachment(ReadAttachment Attachment, Stream Content) : IDisposable
{
    public void Dispose() => Content.Dispose();
}
