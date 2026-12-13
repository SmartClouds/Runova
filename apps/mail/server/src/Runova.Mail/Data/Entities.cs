using Microsoft.AspNetCore.Identity;

namespace Runova.Mail.Data;

/// <summary>
/// Somebody who signs in. The email address is the user name; the mail itself belongs to the
/// person's mailbox (E154).
/// </summary>
internal sealed class MailUser : IdentityUser<Guid>
{
    public MailUser() => Id = Guid.CreateVersion7();

    public string DisplayName { get; set; } = string.Empty;

    /// <summary>One of <see cref="Security.MailRoles.All"/>.</summary>
    public string Role { get; set; } = Security.MailRoles.User;

    public long CreatedAt { get; set; }

    /// <summary>Set while an admin has the account turned off.</summary>
    public long? DisabledAt { get; set; }

    /// <summary>The next sign-in may do nothing but choose a new password.</summary>
    public bool MustChangePassword { get; set; }

    /// <summary>The newest authenticator step accepted, so no code works twice.</summary>
    public long LastTotpStep { get; set; }
}

/// <summary>One signed-in browser or app. Every request reads it, so ending it works at once.</summary>
internal sealed class UserSession
{
    public Guid Id { get; set; } = Guid.CreateVersion7();

    public Guid UserId { get; set; }

    /// <summary>One of <see cref="Security.SessionClients.All"/>.</summary>
    public string Client { get; set; } = string.Empty;

    /// <summary>What the person sees in the list, such as "Pixel 11" or "Firefox on Windows".</summary>
    public string Name { get; set; } = string.Empty;

    public long CreatedAt { get; set; }

    public long LastSeenAt { get; set; }

    /// <summary>When it ends if it is not used before then.</summary>
    public long ExpiresAt { get; set; }

    /// <summary>How long one use keeps it alive, in milliseconds.</summary>
    public long IdleLifetime { get; set; }

    public long? RevokedAt { get; set; }

    /// <summary>Until when the password or a code counts as just entered.</summary>
    public long? StepUpUntil { get; set; }

    /// <summary>SHA-256 of the refresh token's secret. Null for a browser.</summary>
    public byte[]? RefreshHash { get; set; }

    /// <summary>The one before it, to tell a retry from a theft.</summary>
    public byte[]? PreviousRefreshHash { get; set; }

    public long? RefreshedAt { get; set; }
}

/// <summary>One link of the audit trail's hash chain.</summary>
internal sealed class AuditEvent
{
    public long Id { get; set; }

    public long At { get; set; }

    public Guid? ActorId { get; set; }

    public string Action { get; set; } = string.Empty;

    public string? Target { get; set; }

    /// <summary>JSON, already redacted.</summary>
    public string? Parameters { get; set; }

    public string Result { get; set; } = string.Empty;

    public string PrevHash { get; set; } = string.Empty;

    public string Hash { get; set; } = string.Empty;
}

/// <summary>Where the chain continues after old events were pruned. At most one row.</summary>
internal sealed class AuditAnchor
{
    public int Id { get; set; }

    public long LastPrunedId { get; set; }

    public string LastPrunedHash { get; set; } = string.Empty;
}
