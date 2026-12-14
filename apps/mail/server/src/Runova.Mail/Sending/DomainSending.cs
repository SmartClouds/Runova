using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Conflict = Runova.Mail.Cloudflare.Conflict;

namespace Runova.Mail.Sending;

/// <summary>
/// Lets a domain send: adds it at the provider, writes the records the provider asks for, and waits
/// until the provider has seen them. Every change is written down before it is made, so it can be
/// taken back whatever happens in between. The caller holds the Cloudflare gate.
/// </summary>
internal sealed class DomainSending(MailDbContext db, SendingAccounts accounts, TimeProvider time)
{
    private const string Dmarc = "v=DMARC1; p=none;";
    private const string Comment = "Runova Mail: sending";

    /// <summary>What has to be done for one record: what goes, and what is written.</summary>
    private sealed record Step(IReadOnlyList<CloudflareRecord> InTheWay, CloudflareRecord? Add, (CloudflareRecord Record, string Content)? Merge);

    /// <summary>Sets a domain up, finishes it, or repairs it.</summary>
    /// <param name="domain">Tracked, with a zone.</param>
    /// <param name="yes">What may be replaced, by the kinds the last answer named.</param>
    /// <returns>A question, when something else is under a name that is needed.</returns>
    public async Task<ProblemHttpResult?> ApplyAsync(CloudflareClient client, MailDomain domain, IReadOnlyCollection<string> yes, CancellationToken cancellationToken)
    {
        domain.ProviderId ??= await db.Providers.Where(p => p.IsDefault).Select(p => (Guid?)p.Id).SingleOrDefaultAsync(cancellationToken);
        if (domain.ProviderId is not { } id
            || await db.Providers.AsNoTracking().SingleOrDefaultAsync(p => p.Id == id, cancellationToken) is not { } account
            || await accounts.OpenAsync(account, cancellationToken) is not { } provider)
        {
            domain.ProviderId = null;
            await SayAsync(domain, DomainSendingStates.NotSetUp, null, cancellationToken);
            return null;
        }

        // Said first, so a try that stops in the middle is picked up again.
        await SayAsync(domain, DomainSendingStates.SettingUp, null, cancellationToken);
        try
        {
            var there = domain.ProviderDomainId is { } known ? await provider.DomainAsync(known, domain.Name, again: false, cancellationToken) : null;
            if (there is null)
            {
                there = await provider.AddDomainAsync(domain.Name, cancellationToken);
                (domain.ProviderDomainId, domain.ProviderDomainIsOurs) = (there.Id, there.IsOurs);
                await db.SaveChangesAsync(cancellationToken);
            }

            var steps = await PlanAsync(client, domain, there.Records, cancellationToken);
            var foreign = InTheWay(steps);
            if (foreign.Count > 0 && !yes.Contains(Conflict.SendingRecord))
            {
                await SayAsync(
                    domain, DomainSendingStates.Broken, $"Other records are under names that {provider.Name} needs: {string.Join(", ", foreign.Select(r => r.Name).Distinct())}.", cancellationToken);
                return Ask(domain, provider, foreign);
            }

            await WriteAsync(client, domain, steps, cancellationToken);
            await SeeAsync(domain, provider, again: true, cancellationToken);
        }
        catch (ProviderException error)
        {
            await accounts.NoteAsync(id, error, cancellationToken);
            await SayAsync(domain, error.IsPassing ? DomainSendingStates.SettingUp : DomainSendingStates.Broken, error.Message, cancellationToken);
        }

        return null;
    }

    /// <summary>
    /// Leaves one provider for another. Everything that can be asked or go wrong comes first, as the
    /// domain sends through the old one until then.
    /// </summary>
    /// <returns>A question, when something else is under a name that the new one needs.</returns>
    public async Task<ProblemHttpResult?> MoveAsync(
        CloudflareClient client, MailDomain domain, Guid to, IReadOnlyCollection<string> yes, CancellationToken cancellationToken)
    {
        var account = await db.Providers.AsNoTracking().SingleAsync(p => p.Id == to, cancellationToken);
        if (await accounts.OpenAsync(account, cancellationToken) is not { } provider)
        {
            throw new ProviderException(ProviderFault.BadKey, $"The key of {account.Kind} cannot be read any more. Connect it again.");
        }

        var there = await provider.AddDomainAsync(domain.Name, cancellationToken);
        try
        {
            var foreign = InTheWay(await PlanAsync(client, domain, there.Records, cancellationToken, isMoving: true));
            if (foreign.Count > 0 && !yes.Contains(Conflict.SendingRecord))
            {
                await ForgetAsync(provider, there, cancellationToken);
                return Ask(domain, provider, foreign);
            }
        }
        catch (CloudflareException)
        {
            await ForgetAsync(provider, there, cancellationToken);
            throw;
        }

        await UndoAsync(client, domain, cancellationToken);
        (domain.ProviderId, domain.ProviderDomainId, domain.ProviderDomainIsOurs) = (to, there.Id, there.IsOurs);
        await db.SaveChangesAsync(cancellationToken);
        return null;
    }

    private static async Task ForgetAsync(IMailProvider provider, ProviderDomain domain, CancellationToken cancellationToken)
    {
        if (!domain.IsOurs)
        {
            return;
        }

        try
        {
            await provider.RemoveDomainAsync(domain.Id, cancellationToken);
        }
        catch (ProviderException)
        {
            // It stays in the account there, without its records, and can do no harm.
        }
    }

    private static List<CloudflareRecord> InTheWay(IEnumerable<Step> steps) => [.. steps.SelectMany(step => step.InTheWay).DistinctBy(record => record.Id)];

    private static ProblemHttpResult Ask(MailDomain domain, IMailProvider provider, IEnumerable<CloudflareRecord> foreign) => Conflict.Ask(
        $"{domain.Name} has other records under names that {provider.Name} needs.",
        new Conflict(Conflict.SendingRecord, [.. foreign.Select(r => $"{r.Type} {r.Name} {r.Content}")]));

    /// <summary>Goes on with a domain that is on its way, and looks whether one that worked still does.</summary>
    public async Task CheckAsync(CloudflareClient client, MailDomain domain, CancellationToken cancellationToken)
    {
        if (domain.Sending is DomainSendingStates.NotSetUp or DomainSendingStates.SettingUp || domain.ProviderDomainId is null)
        {
            if (domain.Sending is not DomainSendingStates.Broken)
            {
                await ApplyAsync(client, domain, [], cancellationToken);
            }

            return;
        }

        if (await db.Providers.AsNoTracking().SingleOrDefaultAsync(p => p.Id == domain.ProviderId, cancellationToken) is not { } account
            || await accounts.OpenAsync(account, cancellationToken) is not { } provider)
        {
            await SayAsync(domain, DomainSendingStates.NotSetUp, null, cancellationToken);
            return;
        }

        try
        {
            if (!await SeeAsync(domain, provider, again: domain.Sending is DomainSendingStates.Checking, cancellationToken))
            {
                await ApplyAsync(client, domain, [], cancellationToken);
            }
        }
        catch (ProviderException)
        {
            // Nothing is known about it right now, so what is said about it stays.
        }
    }

    /// <summary>Takes back every change, in the zone and at the provider.</summary>
    public async Task UndoAsync(CloudflareClient client, MailDomain domain, CancellationToken cancellationToken)
    {
        if (domain.ZoneId is { } zone)
        {
            foreach (var change in domain.SendingRecords.Reverse())
            {
                await UndoAsync(client, zone, change, cancellationToken);
            }
        }

        if (domain is { ProviderDomainIsOurs: true, ProviderDomainId: { } id }
            && await db.Providers.AsNoTracking().SingleOrDefaultAsync(p => p.Id == domain.ProviderId, cancellationToken) is { } account
            && await accounts.OpenAsync(account, cancellationToken) is { } provider)
        {
            await ForgetAsync(provider, new ProviderDomain(id, IsVerified: false, [], null, IsOurs: true), cancellationToken);
        }

        (domain.ProviderId, domain.ProviderDomainId, domain.ProviderDomainIsOurs, domain.SendingRecords) = (null, null, false, []);
        await SayAsync(domain, DomainSendingStates.NotSetUp, null, cancellationToken);
    }

    /// <returns>False when the provider does not have the domain any more.</returns>
    private async Task<bool> SeeAsync(MailDomain domain, IMailProvider provider, bool again, CancellationToken cancellationToken)
    {
        if (await provider.DomainAsync(domain.ProviderDomainId!, domain.Name, again, cancellationToken) is not { } seen)
        {
            domain.ProviderDomainId = null;
            return false;
        }

        var (state, problem) = seen.IsVerified ? (DomainSendingStates.Ready, null)
            : domain.Sending is DomainSendingStates.Ready ? (DomainSendingStates.Broken, seen.Problem ?? $"{provider.Name} does not see the domain's DNS records any more.")
            : domain.Sending is DomainSendingStates.Broken ? (DomainSendingStates.Broken, domain.SendingProblem)
            : (DomainSendingStates.Checking, $"{provider.Name} is checking the DNS records. This can take from a few minutes to a few hours.");
        await SayAsync(domain, state, problem, cancellationToken);
        return true;
    }

    /// <param name="isMoving">Plans for the zone as it is once the changes for the last provider are taken back.</param>
    private static async Task<IReadOnlyList<Step>> PlanAsync(
        CloudflareClient client, MailDomain domain, IReadOnlyList<ProviderRecord> wanted, CancellationToken cancellationToken, bool isMoving = false)
    {
        var steps = new List<Step>();
        // MX records of the domain itself are where its mail comes in, and those are not the provider's business.
        foreach (var record in wanted.Where(r => r.Type is "TXT" or "CNAME" or "MX" && !(r.Type == "MX" && r.Name == domain.Name)))
        {
            var there = await client.RecordsAsync(domain.ZoneId!, record.Name, null, cancellationToken);
            if (isMoving)
            {
                var changes = domain.SendingRecords.Where(c => string.Equals(c.Record.Name, record.Name, StringComparison.OrdinalIgnoreCase)).ToLookup(c => c.Kind, c => c.Record);
                there =
                [
                    .. there.Where(r => !changes[SendingChange.Added].Any(ours => IsSame(r, ours.Type, ours.Content))),
                    .. changes[SendingChange.Replaced].Where(old => !there.Any(r => IsSame(r, old.Type, old.Content))),
                ];
            }

            if (StepFor(record, there) is { } step)
            {
                steps.Add(step);
            }
        }

        var policy = $"_dmarc.{domain.Name}";
        var policies = await client.RecordsAsync(domain.ZoneId!, policy, null, cancellationToken);
        if (!policies.Any(r => r.Type is "TXT" or "CNAME" or "NS"))
        {
            steps.Add(new Step([], Made("TXT", policy, Dmarc, null), null));
        }

        return steps;
    }

    private static Step? StepFor(ProviderRecord wanted, IReadOnlyList<CloudflareRecord> there)
    {
        if (there.Any(r => IsSame(r, wanted.Type, wanted.Content)))
        {
            return null;
        }

        var add = Made(wanted.Type, wanted.Name, wanted.Content, wanted.Priority);
        if (wanted.Type == "TXT" && SpfRecord.Is(wanted.Content))
        {
            // There can be only one, so ours goes into it.
            var alias = there.Where(r => r.Type == "CNAME").ToList();
            return there.FirstOrDefault(r => r.Type == "TXT" && SpfRecord.Is(r.Content)) is not { } spf ? new Step(alias, add, null)
                : SpfRecord.Merge([spf.Content, wanted.Content]) is var merged && merged == SpfRecord.Merge([spf.Content]) ? null
                : new Step(alias, null, (spf, merged));
        }

        var isKey = wanted.Name.Contains("._domainkey.", StringComparison.Ordinal);
        return new Step(
            [.. there.Where(r => wanted.Type == "CNAME" || r.Type == "CNAME" || (r.Type == wanted.Type && (wanted.Type == "MX" || isKey)))], add, null);
    }

    private async Task WriteAsync(CloudflareClient client, MailDomain domain, IReadOnlyList<Step> steps, CancellationToken cancellationToken)
    {
        var zone = domain.ZoneId!;
        foreach (var step in steps)
        {
            foreach (var record in step.InTheWay)
            {
                await RememberAsync(domain, new SendingChange(SendingChange.Replaced, record), cancellationToken);
                await client.RemoveRecordAsync(zone, record.Id, cancellationToken);
            }

            if (step.Merge is var (spf, merged))
            {
                // Only what is new is written down, as only that has to go again.
                var added = SpfRecord.Merge([merged]).Split(' ').Except(SpfRecord.Merge([spf.Content]).Split(' '), StringComparer.OrdinalIgnoreCase);
                await RememberAsync(domain, new SendingChange(SendingChange.Spf, Made("TXT", spf.Name, string.Join(' ', added), null)), cancellationToken);
                await client.ChangeRecordAsync(zone, spf.Id, merged, cancellationToken);
            }

            if (step.Add is { } add)
            {
                await RememberAsync(domain, new SendingChange(SendingChange.Added, add), cancellationToken);
                await client.AddRecordAsync(zone, add, cancellationToken);
            }
        }
    }

    private async Task RememberAsync(MailDomain domain, SendingChange change, CancellationToken cancellationToken)
    {
        if (!domain.SendingRecords.Any(known => known.Kind == change.Kind && known.Record.Name == change.Record.Name && IsSame(known.Record, change.Record.Type, change.Record.Content)))
        {
            domain.SendingRecords = [.. domain.SendingRecords, change];
            await db.SaveChangesAsync(cancellationToken);
        }
    }

    private static async Task UndoAsync(CloudflareClient client, string zone, SendingChange change, CancellationToken cancellationToken)
    {
        var record = change.Record;
        var there = await client.RecordsAsync(zone, record.Name, null, cancellationToken);
        switch (change.Kind)
        {
            case SendingChange.Added:
                foreach (var ours in there.Where(r => IsSame(r, record.Type, record.Content)))
                {
                    await client.RemoveRecordAsync(zone, ours.Id, cancellationToken);
                }

                break;
            case SendingChange.Spf:
                foreach (var spf in there.Where(r => r.Type == "TXT" && SpfRecord.Is(r.Content)))
                {
                    var rest = record.Content.Split(' ', StringSplitOptions.RemoveEmptyEntries).Aggregate(spf.Content, (left, term) => SpfRecord.Without(left, term) ?? left);
                    if (rest != spf.Content)
                    {
                        await client.ChangeRecordAsync(zone, spf.Id, rest, cancellationToken);
                    }
                }

                break;
            case SendingChange.Replaced when !there.Any(r => IsSame(r, record.Type, record.Content)):
                await client.AddRecordAsync(zone, record with { Id = null! }, cancellationToken);
                break;
        }
    }

    private static CloudflareRecord Made(string type, string name, string content, int? priority) => new()
    {
        Type = type,
        Name = name,
        Content = content,
        Priority = type == "MX" ? priority ?? 10 : null,
        // Behind Cloudflare's proxy nobody could see where it points.
        Proxied = type == "CNAME" ? false : null,
        Comment = Comment,
    };

    private static bool IsSame(CloudflareRecord record, string type, string content) =>
        record.Type == type && (type == "TXT"
            ? record.Content == content
            : string.Equals(record.Content.TrimEnd('.'), content.TrimEnd('.'), StringComparison.OrdinalIgnoreCase));

    private async Task SayAsync(MailDomain domain, string state, string? problem, CancellationToken cancellationToken)
    {
        (domain.Sending, domain.SendingProblem, domain.SendingCheckedAt) = (state, problem, time.GetUtcNow().ToUnixTimeMilliseconds());
        await db.SaveChangesAsync(cancellationToken);
    }
}
