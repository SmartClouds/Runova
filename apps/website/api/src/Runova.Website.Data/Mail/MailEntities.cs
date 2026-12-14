namespace Runova.Website.Data.Mail;

/// <summary>
/// Somebody's own mail server (E159), which may ask for their phones to be woken. A row starts with
/// a key that works once; the server trades it for its secret. Only hashes of both are kept.
/// </summary>
public class MailServer
{
    public long Id { get; set; }

    public long UserId { get; set; }

    public string Name { get; set; } = "";

    /// <summary>What the server calls itself to its phones, and names in its secret. Not a secret itself.</summary>
    public Guid PublicId { get; set; }

    public byte[]? KeyHash { get; set; }

    public DateTimeOffset? KeyExpiresAt { get; set; }

    /// <summary>Null until the server has traded its key.</summary>
    public byte[]? SecretHash { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset? RegisteredAt { get; set; }

    public DateTimeOffset? LastEventAt { get; set; }
}

/// <summary>
/// One mailbox on one phone that wants to hear of new mail. The server knows it by <c>PublicId</c>
/// alone, and nothing here says which address it is.
/// </summary>
public class MailSubscription
{
    public long Id { get; set; }

    public long MailServerId { get; set; }

    /// <summary>The mail app's sign-in, which takes its subscriptions with it when it ends.</summary>
    public long SessionId { get; set; }

    public Guid PublicId { get; set; }

    /// <summary>An opaque name the phone chose for the mailbox, sent back with every push.</summary>
    public string AccountTag { get; set; } = "";

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset? PushedAt { get; set; }
}

/// <summary>A push that has not gone out yet, one for each subscription however much mail arrived.</summary>
public class MailPush
{
    public long SubscriptionId { get; set; }

    /// <summary>The server's own opaque id of the newest message.</summary>
    public string MessageId { get; set; } = "";

    /// <summary>Goes up with every event, so one that arrives during the push is not lost.</summary>
    public long Events { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset DueAt { get; set; }

    public int Tries { get; set; }
}
