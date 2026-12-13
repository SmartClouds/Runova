using Runova.Mail.Cloudflare;

namespace Runova.Mail.Data;

/// <summary>A domain this server takes mail for.</summary>
internal sealed class MailDomain
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    /// <summary>In lower case, with punycode labels.</summary>
    public string Name { get; set; } = string.Empty;

    public long CreatedAt { get; set; }

    /// <summary>Who gets mail for an address nobody has, or null to refuse it.</summary>
    public Guid? CatchAllMailboxId { get; set; }

    /// <summary>The domain at Cloudflare, or null when nothing was set up there.</summary>
    public string? ZoneId { get; set; }

    public string? AccountId { get; set; }

    /// <summary>One of <see cref="ReceivingStates"/>.</summary>
    public string Receiving { get; set; } = ReceivingStates.NotSetUp;

    /// <summary>What an admin should know or do about it.</summary>
    public string? ReceivingProblem { get; set; }

    public long? ReceivingCheckedAt { get; set; }

    public DomainBefore? Before { get; set; }

    /// <summary>One of <see cref="Sending.DomainSendingStates"/>.</summary>
    public string Sending { get; set; } = Runova.Mail.Sending.DomainSendingStates.NotSetUp;

    public string? SendingProblem { get; set; }

    public long? SendingCheckedAt { get; set; }

    /// <summary>The provider that sends for it. It stays with the one it was set up at.</summary>
    public Guid? ProviderId { get; set; }

    /// <summary>What the provider calls the domain.</summary>
    public string? ProviderDomainId { get; set; }

    /// <summary>It was not there before, so it goes when the domain goes.</summary>
    public bool ProviderDomainIsOurs { get; set; }

    /// <summary>What was changed in its DNS for the provider, to change back.</summary>
    public IReadOnlyList<SendingChange> SendingRecords { get; set; } = [];
}

/// <summary>An address at a domain. It can deliver to several mailboxes, and then it works as a group.</summary>
internal sealed class MailAddress
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid DomainId { get; set; }

    public string LocalPart { get; set; } = string.Empty;

    public long CreatedAt { get; set; }

    public List<AddressTarget> Targets { get; set; } = [];
}

/// <summary>One message for one person, and what became of it. Never what it says.</summary>
internal sealed class MailLogLine
{
    public long Id { get; set; }

    public long At { get; set; }

    /// <summary>One of <see cref="Admin.MailDirections"/>.</summary>
    public string Direction { get; set; } = string.Empty;

    public string From { get; set; } = string.Empty;

    public string FromDomain { get; set; } = string.Empty;

    public string To { get; set; } = string.Empty;

    public string ToDomain { get; set; } = string.Empty;

    public long Size { get; set; }

    public string Result { get; set; } = string.Empty;

    /// <summary>Why, in the words of whoever did not take it.</summary>
    public string? Detail { get; set; }

    /// <summary>The <see cref="OutgoingMail.SendId"/> of one that goes, to find its lines again.</summary>
    public Guid? SendId { get; set; }
}

/// <summary>A domain somebody with the role <see cref="Security.MailRoles.DomainAdmin"/> runs.</summary>
internal sealed class DomainManager
{
    public Guid UserId { get; set; }

    public Guid DomainId { get; set; }
}

internal sealed class AddressTarget
{
    public Guid AddressId { get; set; }

    public Guid MailboxId { get; set; }
}

/// <summary>One person's mail.</summary>
internal sealed class Mailbox
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid UserId { get; set; }

    /// <summary>Goes up by one with every change, and stamps what the change touched.</summary>
    public long Revision { get; set; }

    /// <summary>What was deleted before this revision is no longer known. A client behind it reads everything again.</summary>
    public long ForgottenBefore { get; set; }

    /// <summary>The raw sizes of all its messages.</summary>
    public long UsedBytes { get; set; }

    /// <summary>Null for the server's default.</summary>
    public long? QuotaBytes { get; set; }

    /// <summary>How many messages the person marked as spam, and how many as not.</summary>
    public int LearnedSpam { get; set; }

    public int LearnedHam { get; set; }
}

internal sealed class MailFolder
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid MailboxId { get; set; }

    /// <summary>One of <see cref="Mailboxes.FolderKinds"/>.</summary>
    public string Kind { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    /// <summary>Only a person's own folder can be inside another one, and only one level deep.</summary>
    public Guid? ParentId { get; set; }

    public int Position { get; set; }

    public long Revision { get; set; }
}

internal sealed class MailLabel
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid MailboxId { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>One of the colors the clients know.</summary>
    public string Color { get; set; } = string.Empty;

    public long Revision { get; set; }
}
