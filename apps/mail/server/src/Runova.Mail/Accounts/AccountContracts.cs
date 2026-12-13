using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;

namespace Runova.Mail.Accounts;

/// <summary>Signs a browser in. The answer sets the session cookie.</summary>
internal sealed record SignInRequest(string? Email, string? Password, string? Code, string? RecoveryCode, bool Remember = false);

/// <summary>Signs an app in. <c>Client</c> is <c>android</c>, <c>ios</c> or <c>desktop</c>.</summary>
internal sealed record TokenRequest(string? Email, string? Password, string? Code, string? RecoveryCode, string? Client, string? DeviceName);

internal sealed record RefreshRequest(string? RefreshToken);

internal sealed record StepUpRequest(string? Password, string? Code, string? RecoveryCode);

internal sealed record UpdateAccountRequest(string? DisplayName);

internal sealed record ChangePasswordRequest(string? CurrentPassword, string? NewPassword);

internal sealed record ConfirmTwoFactorRequest(string? Code);

/// <summary>The person signed in, as they see themselves.</summary>
internal sealed record AccountDto(
    Guid Id, string Email, string DisplayName, string Role, bool MustChangePassword, bool TwoFactorEnabled, long CreatedAt);

internal sealed record TokensDto(string AccessToken, long ExpiresAt, string RefreshToken, AccountDto Account);

internal sealed record SessionDto(Guid Id, string Client, string Name, long CreatedAt, long LastSeenAt, bool Current);

/// <summary>The key to type and the address a QR code holds. Shown once, until it is confirmed.</summary>
internal sealed record TwoFactorSetupDto(string Key, string Uri);

/// <summary>Each works once, in place of a code. Shown only here.</summary>
internal sealed record RecoveryCodesDto(IReadOnlyList<string> RecoveryCodes);

[Mapper]
internal static partial class AccountMapper
{
    /// <summary>Never the password hash, the security stamp or the last code's step.</summary>
    public static partial AccountDto ToDto(MailUser user);

    /// <summary>Never the refresh token's hashes.</summary>
    public static partial SessionDto ToDto(UserSession session, bool current);

    /// <summary>A person about to be stored. Built from loose values, so there is nothing to map.</summary>
    public static MailUser NewUser(string email, string displayName, string role, long now) => new()
    {
        UserName = email,
        Email = email,
        EmailConfirmed = true,
        DisplayName = displayName,
        Role = role,
        CreatedAt = now,
    };
}
