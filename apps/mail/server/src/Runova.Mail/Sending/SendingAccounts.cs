using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Sending;

/// <summary>The server's accounts at sending services: their keys, and the hooks they report to.</summary>
internal sealed class SendingAccounts(
    MailDbContext db, ServerSecrets secrets, CloudflareGate gate, IHttpClientFactory clients, IConfiguration configuration, TimeProvider time)
{
    public const string HttpName = "providers";
    public const string HookPath = "/hooks";

    /// <summary>Another address for the providers' APIs. Only tests of the whole server set it.</summary>
    public const string ApiKey = "Mail:ProviderApi";

    /// <summary>Who sends for a domain, or null when nobody does.</summary>
    /// <param name="mustBeReady">Also null while the provider has not confirmed the domain.</param>
    public async Task<(MailProvider Account, IMailProvider Provider)?> ForAsync(string domain, bool mustBeReady, CancellationToken cancellationToken)
    {
        var account = await db.Domains.AsNoTracking()
            .Where(d => d.Name == domain && (!mustBeReady || d.Sending == DomainSendingStates.Ready))
            .Join(db.Providers.AsNoTracking(), d => d.ProviderId, p => p.Id, (_, p) => p)
            .SingleOrDefaultAsync(cancellationToken);
        return account is not null && await OpenAsync(account, cancellationToken) is { } provider ? (account, provider) : null;
    }

    public async Task<IMailProvider?> OpenAsync(MailProvider account, CancellationToken cancellationToken) =>
        await secrets.ReadAsync(KeyOf(account.Id), cancellationToken) is { } key ? Make(account.Kind, key) : null;

    /// <summary>
    /// Keeps a key that works. A second one for the same service takes the place of the first, and its
    /// domains are set up again, as it may be for another account.
    /// </summary>
    public async Task<Outcome<MailProvider>> ConnectAsync(string? kind, string? key, CancellationToken cancellationToken)
    {
        if (!ProviderKinds.All.Contains(kind))
        {
            return Problems.Invalid("kind", "Choose Resend, SendGrid or Brevo.");
        }

        var trimmed = key?.Trim();
        if (!ProviderHttp.LooksLikeKey(trimmed))
        {
            return Problems.Invalid("key", "That is not an API key.");
        }

        try
        {
            await Make(kind!, trimmed!).CheckAsync(cancellationToken);
        }
        catch (ProviderException error) when (error.Fault is ProviderFault.BadKey or ProviderFault.Refused)
        {
            return Problems.Invalid("key", error.Message);
        }

        using var place = await gate.EnterAsync(cancellationToken);
        var account = await db.Providers.SingleOrDefaultAsync(p => p.Kind == kind, cancellationToken);
        if (account is null)
        {
            account = new MailProvider { Kind = kind!, CreatedAt = time.GetUtcNow().ToUnixTimeMilliseconds(), IsDefault = !await db.Providers.AnyAsync(cancellationToken) };
            db.Providers.Add(account);
        }

        // First the key: a row without one could not do anything.
        await secrets.WriteAsync(KeyOf(account.Id), trimmed!, cancellationToken);
        (account.Problem, account.HookUrl, account.HookProblem) = (null, null, null);
        await db.SaveChangesAsync(cancellationToken);
        await db.Domains.Where(d => d.ZoneId != null && (d.ProviderId == account.Id || (account.IsDefault && d.ProviderId == null)))
            .ExecuteUpdateAsync(
                set => set.SetProperty(d => d.ProviderId, account.Id).SetProperty(d => d.Sending, DomainSendingStates.SettingUp).SetProperty(d => d.SendingProblem, (string?)null),
                cancellationToken);
        await EnsureHookAsync(account, await UrlAsync(cancellationToken), cancellationToken);
        return account;
    }

    public async Task<bool> MakeDefaultAsync(Guid id, CancellationToken cancellationToken)
    {
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (!await db.Providers.AnyAsync(p => p.Id == id, cancellationToken))
        {
            return false;
        }

        await db.Providers.ExecuteUpdateAsync(set => set.SetProperty(p => p.IsDefault, p => p.Id == id), cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    /// <summary>Forgets an account and takes the server's hook out of it. Its domains have to be free of it already.</summary>
    public async Task ForgetAsync(MailProvider account, CancellationToken cancellationToken)
    {
        if (account.HookId is { } hook && await OpenAsync(account, cancellationToken) is { } provider)
        {
            await BestEffortAsync(() => provider.RemoveHookAsync(hook, cancellationToken));
        }

        await db.Providers.Where(p => p.Id == account.Id).ExecuteDeleteAsync(cancellationToken);
        await secrets.ForgetAsync(KeyOf(account.Id), cancellationToken);
        await secrets.ForgetAsync(HookSecretOf(account.Id), cancellationToken);
        if (account.IsDefault && await db.Providers.OrderBy(p => p.CreatedAt).FirstOrDefaultAsync(cancellationToken) is { } next)
        {
            next.IsDefault = true;
            await db.SaveChangesAsync(cancellationToken);
        }
    }

    /// <summary>Points the hooks at the server's address, after that changed or where it did not work before.</summary>
    /// <param name="everything">Also tries again what a provider said no to.</param>
    public async Task EnsureHooksAsync(bool everything, CancellationToken cancellationToken)
    {
        var url = await UrlAsync(cancellationToken);
        if (url is null || !(await db.Providers.AsNoTracking().ToListAsync(cancellationToken)).Any(account => Needs(account, url, everything)))
        {
            return;
        }

        using var place = await gate.EnterAsync(cancellationToken);
        foreach (var account in (await db.Providers.ToListAsync(cancellationToken)).Where(account => Needs(account, url, everything)))
        {
            await EnsureHookAsync(account, url, cancellationToken);
        }
    }

    /// <summary>The events in a request to an account's hook, or null when the provider did not send it.</summary>
    public async Task<IReadOnlyList<ProviderEvent>?> ReadEventsAsync(Guid id, IHeaderDictionary headers, byte[] body, CancellationToken cancellationToken) =>
        await db.Providers.AsNoTracking().SingleOrDefaultAsync(p => p.Id == id, cancellationToken) is { } account
        && await secrets.ReadAsync(HookSecretOf(id), cancellationToken) is { } secret
        && await OpenAsync(account, cancellationToken) is { } provider
            ? provider.ReadEvents(headers, body, secret)
            : null;

    /// <summary>Remembers that a key does not work any more, and forgets it when something worked.</summary>
    public async Task NoteAsync(Guid id, ProviderException? error, CancellationToken cancellationToken)
    {
        if (error is null or { Fault: ProviderFault.BadKey })
        {
            var problem = error?.Message;
            await db.Providers.Where(p => p.Id == id && p.Problem != problem).ExecuteUpdateAsync(set => set.SetProperty(p => p.Problem, problem), cancellationToken);
        }
    }

    private static string KeyOf(Guid id) => $"provider.{id:N}.key";

    private static string HookSecretOf(Guid id) => $"provider.{id:N}.hook";

    private static string HookOf(string url, MailProvider account) => $"{url}{HookPath}/{account.Id:N}";

    private static bool Needs(MailProvider account, string url, bool everything) =>
        account.HookUrl != HookOf(url, account) && (everything || account.HookProblem is null);

    private static async Task BestEffortAsync(Func<Task> call)
    {
        try
        {
            await call();
        }
        catch (ProviderException)
        {
            // It stays at the provider, pointing at something that does not listen to it any more.
        }
    }

    private async Task<string?> UrlAsync(CancellationToken cancellationToken) =>
        (await db.CloudflareSetups.AsNoTracking().SingleOrDefaultAsync(cancellationToken))?.Url();

    /// <summary>Mail goes out without a hook too. Only nobody hears then what became of it.</summary>
    private async Task EnsureHookAsync(MailProvider account, string? url, CancellationToken cancellationToken)
    {
        if (url is null || await OpenAsync(account, cancellationToken) is not { } provider)
        {
            return;
        }

        try
        {
            if (account.HookId is { } old)
            {
                await BestEffortAsync(() => provider.RemoveHookAsync(old, cancellationToken));
                account.HookId = null;
                await db.SaveChangesAsync(cancellationToken);
            }

            var wanted = HookOf(url, account);
            var hook = await provider.AddHookAsync(new Uri(wanted), Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(32)), cancellationToken);
            await secrets.WriteAsync(HookSecretOf(account.Id), hook.Secret, cancellationToken);
            (account.HookId, account.HookUrl, account.HookProblem) = (hook.Id, wanted, null);
        }
        catch (ProviderException error)
        {
            account.HookProblem = error.Message;
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    private IMailProvider Make(string kind, string key)
    {
        var http = clients.CreateClient(HttpName);
        var api = configuration[ApiKey] is { Length: > 0 } other ? new Uri(new Uri(other), kind + "/") : null;
        return kind switch
        {
            ProviderKinds.Resend => new Resend(http, key, api),
            ProviderKinds.SendGrid => new SendGrid(http, key, api),
            ProviderKinds.Brevo => new Brevo(http, key, api),
            _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, "There is no such provider."),
        };
    }
}
