using Microsoft.AspNetCore.Identity;
using Runova.Mail.Data;

namespace Runova.Mail.Security;

internal enum SignInState
{
    Ok,

    /// <summary>A wrong password or code, an address nobody has, or a disabled account. Never which.</summary>
    Refused,
    CodeNeeded,
    Blocked,
}

internal sealed record SignInResult(SignInState State, MailUser? User = null, DateTimeOffset? BlockedUntil = null);

/// <summary>Checks who somebody is, for signing in and for stepping up.</summary>
internal sealed class SignIn(UserManager<MailUser> users, IPasswordHasher<MailUser> hasher, SignInThrottle throttle)
{
    private static readonly MailUser _nobody = new();
    private static string? _nobodysHash;

    public async Task<SignInResult> CheckAsync(string? address, string? password, string? code, string? recoveryCode, string? caller)
    {
        var email = EmailAddress.Parse(address)?.ToString();
        if (email is null || password is not { Length: > 0 and <= MailIdentity.MaxPasswordLength })
        {
            return new SignInResult(SignInState.Refused);
        }

        if (throttle.BlockedUntil(email, caller) is { } until)
        {
            return new SignInResult(SignInState.Blocked, BlockedUntil: until);
        }

        var user = await users.FindByEmailAsync(email);
        if (user is null)
        {
            // The same work as for a real account, so the time it takes says nothing either.
            _nobodysHash ??= hasher.HashPassword(_nobody, "nobody has this password");
            hasher.VerifyHashedPassword(_nobody, _nobodysHash, password);
        }

        if (user is null || !await users.CheckPasswordAsync(user, password) || user.DisabledAt is not null)
        {
            throttle.Failed(email, caller);
            return new SignInResult(SignInState.Refused);
        }

        if (user.TwoFactorEnabled)
        {
            if (string.IsNullOrWhiteSpace(code) && string.IsNullOrWhiteSpace(recoveryCode))
            {
                return new SignInResult(SignInState.CodeNeeded);
            }

            if (!await CheckSecondFactorAsync(user, code, recoveryCode))
            {
                throttle.Failed(email, caller);
                return new SignInResult(SignInState.Refused);
            }
        }

        throttle.Succeeded(email, caller);
        return new SignInResult(SignInState.Ok, user);
    }

    private async Task<bool> CheckSecondFactorAsync(MailUser user, string? code, string? recoveryCode) =>
        string.IsNullOrWhiteSpace(code)
            ? (await users.RedeemTwoFactorRecoveryCodeAsync(user, recoveryCode!.Trim())).Succeeded
            : await users.VerifyTwoFactorTokenAsync(user, TokenOptions.DefaultAuthenticatorProvider, code.Replace(" ", string.Empty, StringComparison.Ordinal));
}
