using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Sending;

namespace Runova.Mail.Cloudflare;

/// <summary>Something that works today and would stop. <paramref name="Details"/> say what it is, for a person to read.</summary>
internal sealed record Conflict(string Kind, IReadOnlyList<string> Details)
{
    /// <summary>Mail for the domain goes to another service.</summary>
    public const string Mx = "mx";

    /// <summary>Email Routing's catch-all sends mail somewhere else.</summary>
    public const string CatchAll = "catchAll";

    /// <summary>Single addresses have rules of their own, and those win over the catch-all.</summary>
    public const string Rules = "rules";

    /// <summary>Something else answers under the name.</summary>
    public const string Record = "record";

    /// <summary>The same, for a name the sending provider needs.</summary>
    public const string SendingRecord = "sendingRecord";

    public static ProblemHttpResult Ask(string detail, params Conflict[] conflicts) =>
        Problems.Of(Problems.InUse, detail, new Dictionary<string, object?> { ["conflicts"] = conflicts });
}

/// <summary>Where a domain is on its way to getting mail here.</summary>
internal static class ReceivingStates
{
    /// <summary>In the database only. Nothing was done at Cloudflare.</summary>
    public const string NotSetUp = "notSetUp";
    public const string WaitingForNameservers = "waitingForNameservers";
    public const string SettingUp = "settingUp";
    public const string Ready = "ready";

    /// <summary>It worked, or was about to, and somebody has to decide something.</summary>
    public const string Broken = "broken";
}

/// <summary>
/// Domains whose mail comes here: Email Routing on, its records in place, and the catch-all on the
/// Worker. What was there before is written down first and comes back when the domain goes.
/// </summary>
internal sealed class MailDomains(
    MailDbContext db, CloudflareAccess access, CloudflareGate gate, MailWorker worker, AddressBook addresses, DomainSending sending, SendingAccounts accounts, TimeProvider time)
{
    private const string CloudflareMx = ".mx.cloudflare.net";
    private const string CloudflareSpf = "include:_spf.mx.cloudflare.net";

    /// <summary>What a zone does with mail right now.</summary>
    private sealed record Found(
        CloudflareRouting Routing, bool HasRoutingMx, IReadOnlyList<CloudflareRecord> ForeignMx, IReadOnlyList<CloudflareRecord> Spf, RoutingRule CatchAll, IReadOnlyList<RoutingRule> ForeignRules, string Worker)
    {
        public bool CatchAllIsOurs => CatchAll.Worker == Worker;

        public List<Conflict> Conflicts()
        {
            var conflicts = new List<Conflict>();
            if (ForeignMx.Count > 0)
            {
                conflicts.Add(new Conflict(Conflict.Mx, [.. ForeignMx.Select(r => r.Content)]));
            }

            if (!CatchAllIsOurs && CatchAll.DoesSomething)
            {
                conflicts.Add(new Conflict(Conflict.CatchAll, [CatchAll.Summary]));
            }

            if (ForeignRules.Count > 0)
            {
                conflicts.Add(new Conflict(Conflict.Rules, [.. ForeignRules.Select(r => $"{string.Join(", ", r.Addresses)}: {r.Summary}")]));
            }

            return conflicts;
        }
    }

    /// <summary>Adds a domain, or finishes or repairs one that is here already.</summary>
    /// <param name="yes">What may be replaced, by the kinds the last answer named.</param>
    public async Task<Outcome<MailDomain>> AddAsync(string? wanted, IReadOnlyCollection<string> yes, CancellationToken cancellationToken)
    {
        if (EmailAddress.NormalizeDomain(wanted) is not { } name)
        {
            return Problems.Invalid("name", "Enter a domain such as example.com.");
        }

        using var place = await gate.EnterAsync(cancellationToken);
        var client = await access.OpenAsync(cancellationToken);
        var setup = await db.CloudflareSetupAsync(cancellationToken);
        if (setup.Hostname is null)
        {
            return Problems.Of(Problems.AddressRequired, "Give the mail server its own address first, such as mail.example.com.");
        }

        if (await client.ZoneAsync(name, cancellationToken) is not { } zone)
        {
            return Problems.Invalid("name", $"{name} is not in your Cloudflare account, or the token cannot see it. Add it at Cloudflare first.");
        }

        var found = await LookAsync(client, zone, setup, cancellationToken);
        var open = found.Conflicts().Where(conflict => !yes.Contains(conflict.Kind)).ToArray();
        if (open.Length > 0)
        {
            return Conflict.Ask($"{name} already gets mail somewhere else.", open);
        }

        var domain = await db.Domains.SingleOrDefaultAsync(d => d.Name == name, cancellationToken)
            ?? await addresses.AddDomainAsync(name, cancellationToken);
        await addresses.GiveSignInAddressesAsync(domain, cancellationToken);
        (domain.ZoneId, domain.AccountId) = (zone.Id, zone.Account.Id);
        domain.Before = Remember(domain.Before, found);
        await ApplyAsync(client, domain, zone, setup, found, cancellationToken);
        if (domain.Sending is not DomainSendingStates.Ready)
        {
            // When something is in its way the domain says so, and receiving works without it.
            await sending.ApplyAsync(client, domain, yes, cancellationToken);
        }

        return domain;
    }

    /// <summary>Sets up sending for a domain that is here, or moves it to another provider.</summary>
    /// <returns>Null when the server does not have the domain.</returns>
    public async Task<Outcome<MailDomain>?> SetSendingAsync(Guid id, Guid? providerId, IReadOnlyCollection<string> yes, CancellationToken cancellationToken)
    {
        using var place = await gate.EnterAsync(cancellationToken);
        if (await db.Domains.SingleOrDefaultAsync(d => d.Id == id && d.ZoneId != null, cancellationToken) is not { } domain)
        {
            return null;
        }

        if (providerId is { } wanted && !await db.Providers.AnyAsync(p => p.Id == wanted, cancellationToken))
        {
            return (Outcome<MailDomain>)Problems.Invalid("providerId", "The server has no such sending account.");
        }

        if (!await db.Providers.AnyAsync(cancellationToken))
        {
            return (Outcome<MailDomain>)Problems.Of(Problems.SendingNotSetUp, "Connect Resend, SendGrid or Brevo first.");
        }

        var client = await access.OpenAsync(cancellationToken);
        if (providerId is { } other && domain.ProviderId is not null && domain.ProviderId != other
            && await sending.MoveAsync(client, domain, other, yes, cancellationToken) is { } before)
        {
            return before;
        }

        domain.ProviderId = providerId ?? domain.ProviderId;
        return await sending.ApplyAsync(client, domain, yes, cancellationToken) is { } question ? question : domain;
    }

    /// <summary>Takes a provider out, after putting back what was changed for it in every domain.</summary>
    /// <param name="onlyHere">Leaves the domains' records as they are, for when Cloudflare cannot be reached.</param>
    public async Task<string?> RemoveProviderAsync(Guid id, bool onlyHere, CancellationToken cancellationToken)
    {
        using var place = await gate.EnterAsync(cancellationToken);
        if (await db.Providers.AsNoTracking().SingleOrDefaultAsync(p => p.Id == id, cancellationToken) is not { } account)
        {
            return null;
        }

        var domains = await db.Domains.Where(d => d.ProviderId == id).ToListAsync(cancellationToken);
        if (domains.Count > 0 && !onlyHere)
        {
            var client = await access.OpenAsync(cancellationToken);
            foreach (var domain in domains)
            {
                await sending.UndoAsync(client, domain, cancellationToken);
            }
        }

        foreach (var domain in domains)
        {
            (domain.ProviderId, domain.ProviderDomainId, domain.ProviderDomainIsOurs) = (null, null, false);
            (domain.Sending, domain.SendingProblem) = (DomainSendingStates.NotSetUp, null);
        }

        await db.SaveChangesAsync(cancellationToken);
        await accounts.ForgetAsync(account, cancellationToken);
        return account.Kind;
    }

    /// <summary>Nothing of anybody else is in the way, so adding the domain again needs no question.</summary>
    public async Task<bool> IsFreeAsync(string name, CancellationToken cancellationToken)
    {
        var client = await access.OpenAsync(cancellationToken);
        return await client.ZoneAsync(name, cancellationToken) is { IsActive: true } zone
            && (await LookAsync(client, zone, await db.CloudflareSetupAsync(cancellationToken), cancellationToken)).Conflicts().Count == 0;
    }

    /// <param name="onlyHere">Leaves Cloudflare as it is, for when it cannot be reached or the token is gone.</param>
    /// <returns>The domain's name, or null when there was none.</returns>
    public async Task<string?> RemoveAsync(Guid id, bool onlyHere, CancellationToken cancellationToken)
    {
        using var place = await gate.EnterAsync(cancellationToken);
        if (await db.Domains.SingleOrDefaultAsync(d => d.Id == id, cancellationToken) is not { } domain)
        {
            return null;
        }

        if (!onlyHere && domain is { ZoneId: { } zone, AccountId: { } account })
        {
            var client = await access.OpenAsync(cancellationToken);
            var setup = await db.CloudflareSetupAsync(cancellationToken);
            try
            {
                await sending.UndoAsync(client, domain, cancellationToken);
                await UndoAsync(client, domain, zone, setup, cancellationToken);
                if (!await db.Domains.AnyAsync(d => d.Id != id && d.AccountId == account, cancellationToken))
                {
                    await worker.RemoveAsync(client, account, setup, cancellationToken);
                }
            }
            catch (CloudflareException error) when (error.Fault is CloudflareFault.NotFound)
            {
                // The account does not have the domain any more, so there is nothing to put back.
            }
        }

        db.Domains.Remove(domain);
        await db.SaveChangesAsync(cancellationToken);
        return domain.Name;
    }

    /// <summary>
    /// Finishes a domain that is on its way, and looks whether one that worked still does. It never
    /// replaces something nobody agreed to.
    /// </summary>
    public async Task CheckAsync(Guid id, CancellationToken cancellationToken)
    {
        using var place = await gate.EnterAsync(cancellationToken);
        if (await db.Domains.SingleOrDefaultAsync(d => d.Id == id && d.ZoneId != null, cancellationToken) is not { } domain)
        {
            return;
        }

        var client = await access.OpenAsync(cancellationToken);
        await CheckReceivingAsync(client, domain, cancellationToken);
        if (domain.Receiving is not (ReceivingStates.WaitingForNameservers or ReceivingStates.Broken) || domain.Sending is DomainSendingStates.Ready)
        {
            await sending.CheckAsync(client, domain, cancellationToken);
        }
    }

    private async Task CheckReceivingAsync(CloudflareClient client, MailDomain domain, CancellationToken cancellationToken)
    {
        var setup = await db.CloudflareSetupAsync(cancellationToken);
        if (await client.ZoneAsync(domain.Name, cancellationToken) is not { } zone)
        {
            await SayAsync(domain, ReceivingStates.Broken, "Your Cloudflare account does not have this domain any more.", cancellationToken);
            return;
        }

        var found = await LookAsync(client, zone, setup, cancellationToken);
        var unfinished = domain.Receiving is ReceivingStates.SettingUp or ReceivingStates.WaitingForNameservers;
        if (unfinished && found.Conflicts().All(conflict => WasAgreed(domain.Before, found, conflict.Kind)))
        {
            await ApplyAsync(client, domain, zone, setup, found, cancellationToken);
            return;
        }

        var wrong = !zone.IsActive ? "The domain does not use Cloudflare's nameservers any more."
            : found.ForeignMx.Count > 0 ? "The domain has MX records of another mail service, so mail may go there."
            : !found.Routing.Enabled ? "Email Routing is turned off at Cloudflare."
            : !found.CatchAllIsOurs ? $"The catch-all at Cloudflare does not send mail here. It does this now: {found.CatchAll.Summary}."
            : found.Routing.Status is "ready" or null ? null
            : "Cloudflare says the domain's mail records are not right.";
        await SayAsync(domain, wrong is null ? ReceivingStates.Ready : ReceivingStates.Broken, wrong, cancellationToken);
    }

    /// <summary>Sends the Worker up where Cloudflare has another one than this version of the server brings.</summary>
    public async Task RefreshWorkersAsync(CancellationToken cancellationToken)
    {
        using var place = await gate.EnterAsync(cancellationToken);
        var setup = await db.CloudflareSetupAsync(cancellationToken);
        if (setup.Url() is { } url)
        {
            await worker.EnsureAllAsync(await access.OpenAsync(cancellationToken), setup, url, cancellationToken);
        }
    }

    /// <summary>A yes was for what was there then. Anything that came later needs its own.</summary>
    private static bool WasAgreed(DomainBefore? before, Found found, string kind) => before is not null && kind switch
    {
        Conflict.Mx => found.ForeignMx.All(r => before.Mx.Any(b => b.Content == r.Content)),
        Conflict.CatchAll => before.CatchAll.Summary == found.CatchAll.Summary,
        Conflict.Rules => found.ForeignRules.All(r => before.Rules.Any(b => b.Id == r.Id)),
        _ => false,
    };

    /// <summary>
    /// The state to go back to. A second press after a first one that stopped finds some of it changed
    /// already, so what was written down then stays.
    /// </summary>
    private static DomainBefore Remember(DomainBefore? known, Found found) => known is null
        ? new DomainBefore(found.Routing.Enabled, found.ForeignMx, [.. found.Spf.Select(r => r.Content)], found.CatchAll, found.ForeignRules, found.HasRoutingMx)
        : known with
        {
            Mx = [.. known.Mx, .. found.ForeignMx.Where(r => !known.Mx.Any(k => k.Content == r.Content))],
            CatchAll = !found.CatchAllIsOurs && found.CatchAll.DoesSomething ? found.CatchAll : known.CatchAll,
            Rules = [.. known.Rules, .. found.ForeignRules.Where(r => !known.Rules.Any(k => k.Id == r.Id))],
        };

    private static async Task<Found> LookAsync(CloudflareClient client, CloudflareZone zone, CloudflareSetup setup, CancellationToken cancellationToken)
    {
        var name = setup.NameAtCloudflare();
        var mx = await client.RecordsAsync(zone.Id, zone.Name, "MX", cancellationToken);
        var rules = await client.RulesAsync(zone.Id, cancellationToken);
        return new Found(
            await client.RoutingAsync(zone.Id, cancellationToken),
            mx.Any(IsRoutingMx),
            [.. mx.Where(r => !IsRoutingMx(r))],
            await SpfAsync(client, zone.Id, zone.Name, cancellationToken),
            await client.CatchAllAsync(zone.Id, cancellationToken),
            [.. rules.Where(r => r.DoesSomething && r.Worker != name)],
            name);
    }

    private static bool IsRoutingMx(CloudflareRecord record) => record.Content.TrimEnd('.').EndsWith(CloudflareMx, StringComparison.OrdinalIgnoreCase);

    private static async Task<IReadOnlyList<CloudflareRecord>> SpfAsync(CloudflareClient client, string zone, string name, CancellationToken cancellationToken) =>
        [.. (await client.RecordsAsync(zone, name, "TXT", cancellationToken)).Where(r => SpfRecord.Is(r.Content))];

    private async Task ApplyAsync(
        CloudflareClient client, MailDomain domain, CloudflareZone zone, CloudflareSetup setup, Found found, CancellationToken cancellationToken)
    {
        if (!zone.IsActive)
        {
            var servers = string.Join(" and ", zone.NameServers ?? []);
            await SayAsync(
                domain, ReceivingStates.WaitingForNameservers,
                $"Set the nameservers of {domain.Name} to {servers} where you bought it. The rest happens by itself then, which can take a day.",
                cancellationToken);
            return;
        }

        // Said first, so a try that stops in the middle is picked up again.
        await SayAsync(domain, ReceivingStates.SettingUp, null, cancellationToken);
        var name = await worker.EnsureAsync(client, zone.Account.Id, setup, setup.Url()!, cancellationToken);
        foreach (var record in found.ForeignMx)
        {
            await client.RemoveRecordAsync(zone.Id, record.Id, cancellationToken);
        }

        if (!found.Routing.Enabled || found.Routing.Status is not "ready")
        {
            await client.TurnRoutingOnAsync(zone.Id, cancellationToken);
        }

        await MergeSpfAsync(client, zone, cancellationToken);
        if (!found.CatchAllIsOurs)
        {
            await client.SetCatchAllAsync(zone.Id, RoutingRule.ToWorker(name), cancellationToken);
        }

        foreach (var rule in found.ForeignRules)
        {
            await client.SetRuleAsync(zone.Id, rule with { Enabled = false }, cancellationToken);
        }

        var routing = await client.RoutingAsync(zone.Id, cancellationToken);
        if (routing is { Enabled: true, Status: "ready" or null })
        {
            await SayAsync(domain, ReceivingStates.Ready, null, cancellationToken);
        }
        else
        {
            await SayAsync(domain, ReceivingStates.SettingUp, "Cloudflare is still checking the domain's mail records.", cancellationToken);
        }
    }

    /// <summary>Email Routing adds an SPF record of its own, even next to one that is there.</summary>
    private static async Task MergeSpfAsync(CloudflareClient client, CloudflareZone zone, CancellationToken cancellationToken)
    {
        var records = await SpfAsync(client, zone.Id, zone.Name, cancellationToken);
        if (records.Count == 0 || (records.Count == 1 && SpfRecord.With(records[0].Content, CloudflareSpf) == records[0].Content))
        {
            return;
        }

        await client.UnlockRoutingRecordsAsync(zone.Id, cancellationToken);
        // Cloudflare's own goes last, so the person's record is the one that stays and decides.
        var ordered = records.OrderBy(r => SpfRecord.Without(r.Content, CloudflareSpf) is null).ToList();
        await client.ChangeRecordAsync(zone.Id, ordered[0].Id, SpfRecord.With(SpfRecord.Merge(ordered.Select(r => r.Content)), CloudflareSpf), cancellationToken);
        foreach (var extra in ordered.Skip(1))
        {
            await client.RemoveRecordAsync(zone.Id, extra.Id, cancellationToken);
        }
    }

    private static async Task UndoAsync(CloudflareClient client, MailDomain domain, string zone, CloudflareSetup setup, CancellationToken cancellationToken)
    {
        if (domain.Before is not { } before)
        {
            return;
        }

        if ((await client.CatchAllAsync(zone, cancellationToken)).Worker == setup.NameAtCloudflare())
        {
            await client.SetCatchAllAsync(zone, before.CatchAll, cancellationToken);
        }

        // One that somebody changed or took out since is as they want it.
        var rules = await client.RulesAsync(zone, cancellationToken);
        foreach (var rule in before.Rules.Where(b => rules.Any(r => r.Id == b.Id && !r.Enabled && r.Summary == b.Summary && r.Addresses.SequenceEqual(b.Addresses))))
        {
            await client.SetRuleAsync(zone, rule, cancellationToken);
        }

        await client.UnlockRoutingRecordsAsync(zone, cancellationToken);
        if (!before.RoutingOn)
        {
            await client.TurnRoutingOffAsync(zone, cancellationToken);
        }

        var there = await client.RecordsAsync(zone, domain.Name, "MX", cancellationToken);
        if (before is { RoutingOn: true, HadRoutingMx: false })
        {
            foreach (var record in there.Where(IsRoutingMx))
            {
                await client.RemoveRecordAsync(zone, record.Id, cancellationToken);
            }
        }

        foreach (var record in before.Mx.Where(r => !there.Any(t => t.Content == r.Content)))
        {
            await client.AddRecordAsync(zone, record with { Id = null! }, cancellationToken);
        }

        await RestoreSpfAsync(client, domain, zone, before, cancellationToken);
    }

    /// <summary>
    /// Only Cloudflare's part goes, and whatever else was added since stays. A record nobody touched
    /// since is as it was to the letter again.
    /// </summary>
    private static async Task RestoreSpfAsync(CloudflareClient client, MailDomain domain, string zone, DomainBefore before, CancellationToken cancellationToken)
    {
        if (before.Spf.Any(content => SpfRecord.With(content, CloudflareSpf) == content))
        {
            return;
        }

        var written = before.Spf is [var only] ? SpfRecord.Without(SpfRecord.With(only, CloudflareSpf), CloudflareSpf) : null;
        foreach (var record in await SpfAsync(client, zone, domain.Name, cancellationToken))
        {
            if (written is not null && SpfRecord.Without(record.Content, CloudflareSpf) == written)
            {
                await client.ChangeRecordAsync(zone, record.Id, before.Spf[0], cancellationToken);
            }
            else if (SpfRecord.Without(record.Content, CloudflareSpf) is not { } rest)
            {
                await client.RemoveRecordAsync(zone, record.Id, cancellationToken);
            }
            else if (rest != record.Content)
            {
                await client.ChangeRecordAsync(zone, record.Id, rest, cancellationToken);
            }
        }
    }

    private async Task SayAsync(MailDomain domain, string state, string? problem, CancellationToken cancellationToken)
    {
        (domain.Receiving, domain.ReceivingProblem, domain.ReceivingCheckedAt) = (state, problem, time.GetUtcNow().ToUnixTimeMilliseconds());
        await db.SaveChangesAsync(cancellationToken);
    }
}

/// <summary>
/// Finishes domains that are on their way, every minute, and looks at all of them after the start and
/// every hour.
/// </summary>
internal sealed partial class DomainWatch(IServiceScopeFactory scopes, TimeProvider time, ILogger<DomainWatch> logger) : BackgroundService
{
    private const int MinutesBetweenAll = 60;

    public async Task CheckAsync(bool everything, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MailDbContext>();
        await scope.ServiceProvider.GetRequiredService<SendingAccounts>().EnsureHooksAsync(everything, cancellationToken);
        var ids = await db.Domains.AsNoTracking()
            .Where(d => d.ZoneId != null && (everything || d.Receiving != ReceivingStates.Ready
                || d.Sending == DomainSendingStates.SettingUp || d.Sending == DomainSendingStates.Checking
                || (d.Sending == DomainSendingStates.NotSetUp && db.Providers.Any(p => p.IsDefault))))
            .Select(d => d.Id)
            .ToListAsync(cancellationToken);
        if (ids.Count == 0)
        {
            return;
        }

        var domains = scope.ServiceProvider.GetRequiredService<MailDomains>();
        if (everything)
        {
            await TryAsync(() => domains.RefreshWorkersAsync(cancellationToken));
        }

        foreach (var id in ids)
        {
            await TryAsync(() => domains.CheckAsync(id, cancellationToken));
        }
    }

    /// <summary>Nothing is known about a domain Cloudflare gives no answer for, so what is said about it stays.</summary>
    private async Task TryAsync(Func<Task> check)
    {
        try
        {
            await check();
        }
        catch (CloudflareException error)
        {
            LogSkipped(logger, error.Message);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            // The next domain has nothing to do with it.
            LogFailed(logger, error);
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1), time);
        for (var minute = 1; await timer.WaitForNextTickAsync(stoppingToken); minute++)
        {
            try
            {
                await CheckAsync(everything: minute % MinutesBetweenAll == 1, stoppingToken);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                LogFailed(logger, error);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "A domain could not be checked at Cloudflare: {Reason}")]
    private static partial void LogSkipped(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Checking a domain failed. It is tried again later.")]
    private static partial void LogFailed(ILogger logger, Exception error);
}
