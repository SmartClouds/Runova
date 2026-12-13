using System.Security.Cryptography;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Storage;

/// <summary>
/// The server's mail files: sealed on the way into the object store and opened on the way out. The
/// names are random, so the store can not tell whose a file is or what it holds.
/// </summary>
internal sealed class MailFiles(IObjectStore store, IDbContextFactory<MailDbContext> contexts, IDataProtectionProvider protection) : IDisposable
{
    private const string Prefix = Backups.MailFileNames.Prefix;
    public const string KeyName = "objects.masterKey";

    private readonly IDataProtector _protector = protection.CreateProtector(FrozenIdentifiers.ObjectMasterKeyPurpose);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private ObjectCipher? _cipher;

    public void Dispose() => _gate.Dispose();

    /// <summary>What opens the files of the server this secret is from.</summary>
    /// <exception cref="CryptographicException">The keys are not those of that server.</exception>
    public static ObjectCipher Open(IDataProtectionProvider keys, ServerSecret secret) =>
        new(Convert.FromBase64String(keys.CreateProtector(FrozenIdentifiers.ObjectMasterKeyPurpose).Unprotect(secret.Value)));

    /// <summary>Stores a new file and gives back its name.</summary>
    /// <exception cref="ObjectStoreUnavailableException"></exception>
    public async Task<string> SaveAsync(byte[] content, CancellationToken cancellationToken)
    {
        var cipher = await CipherAsync(cancellationToken);
        var name = $"{Prefix}{DateTimeOffset.UtcNow:yyyyMM}/{Guid.NewGuid():N}";
        var sealedContent = cipher.Encrypt(name, new MemoryStream(content, writable: false));
        await store.PutAsync(name, sealedContent, ObjectCipher.EncryptedLength(content.Length), cancellationToken);
        return name;
    }

    /// <summary>A file's content, or null when it is gone. The caller disposes it.</summary>
    /// <exception cref="ObjectStoreUnavailableException"></exception>
    public async Task<Stream?> OpenAsync(string name, CancellationToken cancellationToken)
    {
        var cipher = await CipherAsync(cancellationToken);
        return await store.OpenAsync(name, cancellationToken) is { } stored ? cipher.Decrypt(name, stored) : null;
    }

    public Task DeleteAsync(IReadOnlyCollection<string> names, CancellationToken cancellationToken) => store.DeleteAsync(names, cancellationToken);

    public IAsyncEnumerable<StoredObject> ListAsync(CancellationToken cancellationToken) => store.ListAsync(Prefix, cancellationToken);

    /// <summary>The one key all others come from. Made the first time it is needed.</summary>
    private async Task<ObjectCipher> CipherAsync(CancellationToken cancellationToken)
    {
        if (_cipher is { } ready)
        {
            return ready;
        }

        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (_cipher is null)
            {
                await using var db = await contexts.CreateDbContextAsync(cancellationToken);
                await using var transaction = await db.BeginWriteAsync(cancellationToken);
                var secret = await db.Secrets.SingleOrDefaultAsync(s => s.Name == KeyName, cancellationToken);
                if (secret is null)
                {
                    secret = new ServerSecret
                    {
                        Name = KeyName,
                        Value = _protector.Protect(Convert.ToBase64String(RandomNumberGenerator.GetBytes(32))),
                    };
                    db.Secrets.Add(secret);
                    await db.SaveChangesAsync(cancellationToken);
                    await transaction.CommitAsync(cancellationToken);
                }

                _cipher = Open(protection, secret);
            }

            return _cipher;
        }
        finally
        {
            _gate.Release();
        }
    }
}
