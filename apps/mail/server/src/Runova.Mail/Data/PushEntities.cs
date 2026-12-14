using Runova.Mail.Security;

namespace Runova.Mail.Data;

/// <summary>
/// This server as runovahq.com knows it (E159), which wakes the phones of the people here. There is
/// one row, and none until an owner connected it. The secret is a <see cref="ServerSecret"/>.
/// </summary>
internal sealed class PushServer
{
    public const int OnlyId = 1;

    public int Id { get; set; } = OnlyId;

    /// <summary>The id runovahq.com gave the server. A phone names it when it subscribes there.</summary>
    public Guid ServerId { get; set; }

    public long ConnectedAt { get; set; }

    public long? SentAt { get; set; }

    /// <summary>Why nothing is sent until somebody connects the server again.</summary>
    public string? Problem { get; set; }
}

/// <summary>A signed-in phone that hears of new mail, and what it has not been told yet. It goes with its session.</summary>
internal sealed class PushSubscription
{
    public Guid SessionId { get; set; }

    /// <summary>The random id runovahq.com gave the phone. All this server says there about it.</summary>
    public Guid SubscriptionId { get; set; }

    public long CreatedAt { get; set; }

    /// <summary>The newest message it was not told about. Null when it knows everything.</summary>
    public Guid? MessageId { get; set; }

    public long? WaitingSince { get; set; }

    /// <summary>Goes up with every message, so one that arrives during a request is not taken for told.</summary>
    public long Turn { get; set; }
}
