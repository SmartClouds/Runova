using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Security;

/// <summary>
/// Identity's store, except that the authenticator key is sealed and the recovery codes are kept as
/// hashes. Identity keeps both in plain text by default.
/// </summary>
internal sealed class ProtectedUserStore(
    MailDbContext context,
    IDataProtectionProvider protection,
    IdentityErrorDescriber? describer = null)
    : UserOnlyStore<MailUser, MailDbContext, Guid>(context, describer)
{
    private const string Provider = "[RunovaMail]";
    private const string AuthenticatorKeyName = "AuthenticatorKey";
    private const string RecoveryCodesName = "RecoveryCodes";

    private readonly IDataProtector _protector = protection.CreateProtector(FrozenIdentifiers.SecondFactorPurpose);

    public override Task SetAuthenticatorKeyAsync(MailUser user, string key, CancellationToken cancellationToken) =>
        SetTokenAsync(user, Provider, AuthenticatorKeyName, _protector.Protect(key), cancellationToken);

    public override async Task<string?> GetAuthenticatorKeyAsync(MailUser user, CancellationToken cancellationToken) =>
        await GetTokenAsync(user, Provider, AuthenticatorKeyName, cancellationToken) is { } stored
            ? _protector.Unprotect(stored)
            : null;

    public override Task ReplaceCodesAsync(MailUser user, IEnumerable<string> recoveryCodes, CancellationToken cancellationToken) =>
        SaveAsync(user, recoveryCodes.Select(Hash), cancellationToken);

    public override async Task<bool> RedeemCodeAsync(MailUser user, string code, CancellationToken cancellationToken)
    {
        var hashes = await ReadAsync(user, cancellationToken);
        var offered = Encoding.ASCII.GetBytes(Hash(code));
        var match = hashes.FirstOrDefault(candidate =>
            CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(candidate), offered));
        if (match is null)
        {
            return false;
        }

        await SaveAsync(user, hashes.Where(candidate => candidate != match), cancellationToken);
        return true;
    }

    public override async Task<int> CountCodesAsync(MailUser user, CancellationToken cancellationToken) =>
        (await ReadAsync(user, cancellationToken)).Length;

    // Identity's codes are random with about 45 bits, and one try costs a whole sign-in.
    private static string Hash(string code) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(code.Trim().ToUpperInvariant())));

    private Task SaveAsync(MailUser user, IEnumerable<string> hashes, CancellationToken cancellationToken) =>
        SetTokenAsync(user, Provider, RecoveryCodesName, string.Join(';', hashes), cancellationToken);

    private async Task<string[]> ReadAsync(MailUser user, CancellationToken cancellationToken) =>
        (await GetTokenAsync(user, Provider, RecoveryCodesName, cancellationToken))?.Split(';', StringSplitOptions.RemoveEmptyEntries) ?? [];
}
