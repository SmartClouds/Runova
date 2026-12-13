using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Security;

/// <summary>
/// The secrets the server itself needs, such as its Cloudflare token. They are sealed in the database
/// under their own names, so one can not be passed off as another, and no route gives them back.
/// </summary>
internal sealed class ServerSecrets(IDbContextFactory<MailDbContext> contexts, IDataProtectionProvider protection)
{
    /// <summary>A secret of the server these keys are from.</summary>
    /// <exception cref="CryptographicException">It was sealed by another server, or under another name.</exception>
    public static string Open(IDataProtectionProvider keys, ServerSecret secret) =>
        keys.CreateProtector(FrozenIdentifiers.ServerSecretPurpose, secret.Name).Unprotect(secret.Value);

    /// <exception cref="CryptographicException">What is stored was sealed by another server, or under another name.</exception>
    public async Task<string?> ReadAsync(string name, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await FindAsync(db, name, cancellationToken) is { } stored ? ProtectorOf(name).Unprotect(stored.Value) : null;
    }

    public async Task WriteAsync(string name, string value, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (await FindAsync(db, name, cancellationToken) is not { } stored)
        {
            stored = new ServerSecret { Name = name };
            db.Secrets.Add(stored);
        }

        stored.Value = ProtectorOf(name).Protect(value);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    /// <summary>The secret, or a new random one that is kept from now on. Many callers at once get the same.</summary>
    public async Task<string> ReadOrMakeAsync(string name, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (await FindAsync(db, name, cancellationToken) is { } stored)
        {
            return ProtectorOf(name).Unprotect(stored.Value);
        }

        var made = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32));
        db.Secrets.Add(new ServerSecret { Name = name, Value = ProtectorOf(name).Protect(made) });
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return made;
    }

    public async Task ForgetAsync(string name, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await db.Secrets.Where(s => s.Name == name).ExecuteDeleteAsync(cancellationToken);
    }

    private static Task<ServerSecret?> FindAsync(MailDbContext db, string name, CancellationToken cancellationToken) =>
        db.Secrets.SingleOrDefaultAsync(s => s.Name == name, cancellationToken);

    private IDataProtector ProtectorOf(string name) => protection.CreateProtector(FrozenIdentifiers.ServerSecretPurpose, name);
}
