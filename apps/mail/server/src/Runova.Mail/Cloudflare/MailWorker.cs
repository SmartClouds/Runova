using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Cloudflare;

/// <summary>
/// The Worker that passes mail on, uploaded once for each Cloudflare account. Its source is
/// <c>apps/mail/worker/worker.mjs</c>, carried in this program as it is.
/// </summary>
internal sealed class MailWorker(MailDbContext db, IngestSecret secret)
{
    private static readonly Lazy<string> _script = new(() =>
    {
        using var reader = new StreamReader(typeof(MailWorker).Assembly.GetManifestResourceStream("Runova.Mail.worker.mjs")!);
        return reader.ReadToEnd();
    });

    /// <summary>Sends it up unless the account has this very one, and gives back its name.</summary>
    public async Task<string> EnsureAsync(CloudflareClient client, string account, CloudflareSetup setup, string url, CancellationToken cancellationToken)
    {
        var name = setup.NameAtCloudflare();
        var shared = await secret.ReadOrMakeAsync(cancellationToken);
        var fingerprint = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes($"{_script.Value}\n{url}\n{shared}")));
        var copy = await db.CloudflareWorkers.SingleOrDefaultAsync(w => w.AccountId == account, cancellationToken);
        if (copy?.Fingerprint == fingerprint && await client.WorkerBindingsAsync(account, name, cancellationToken) is not null)
        {
            return name;
        }

        await client.PutWorkerAsync(
            account, name, _script.Value,
            [new WorkerBinding("plain_text", "MAIL_URL", url), new WorkerBinding("secret_text", "MAIL_SECRET", shared)],
            cancellationToken);
        if (copy is null)
        {
            copy = new CloudflareWorkerCopy { AccountId = account };
            db.CloudflareWorkers.Add(copy);
        }

        copy.Fingerprint = fingerprint;
        await db.SaveChangesAsync(cancellationToken);
        return name;
    }

    /// <summary>In every account that has it. After a new address, and after an update brought another Worker.</summary>
    public async Task EnsureAllAsync(CloudflareClient client, CloudflareSetup setup, string url, CancellationToken cancellationToken)
    {
        foreach (var account in await db.CloudflareWorkers.Select(w => w.AccountId).ToListAsync(cancellationToken))
        {
            await EnsureAsync(client, account, setup, url, cancellationToken);
        }
    }

    /// <summary>Takes it out of an account no domain needs it in any more.</summary>
    public async Task RemoveAsync(CloudflareClient client, string account, CloudflareSetup setup, CancellationToken cancellationToken)
    {
        await client.RemoveWorkerAsync(account, setup.NameAtCloudflare(), cancellationToken);
        await db.CloudflareWorkers.Where(w => w.AccountId == account).ExecuteDeleteAsync(cancellationToken);
    }
}
