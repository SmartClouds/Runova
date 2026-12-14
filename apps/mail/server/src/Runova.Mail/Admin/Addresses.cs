using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Admin;

/// <summary>
/// Addresses and whose they are. Somebody whose mail starts going to others, or stops coming to them,
/// is told, because an admin could get at it that way.
/// </summary>
internal sealed class Addresses(MailDbContext db, AddressBook book, Notices notices)
{
    private const int MaxPage = 100;
    private const int MaxPeople = 500;

    /// <summary>By domain and then by name, as many as fit on a page.</summary>
    public async Task<MailAddressPageDto> ListAsync(Caller caller, Guid? domainId, string? search, string? after, int limit, CancellationToken cancellationToken)
    {
        var take = Math.Clamp(limit, 1, MaxPage);
        var found = VisibleTo(caller)
            .Where(a => domainId == null || a.DomainId == domainId)
            .Join(db.Domains, a => a.DomainId, d => d.Id, (a, d) => new { Address = a, Domain = d.Name });
        if (!string.IsNullOrWhiteSpace(search))
        {
            var pattern = LikePattern.Containing(search);
            found = found.Where(a => EF.Functions.Like(a.Address.LocalPart + "@" + a.Domain, pattern, LikePattern.Escape));
        }

        var total = await found.CountAsync(cancellationToken);
        if (EmailAddress.Parse(after) is { } last)
        {
            found = found.Where(a => string.Compare(a.Domain, last.Domain) > 0 || (a.Domain == last.Domain && string.Compare(a.Address.LocalPart, last.LocalPart) > 0));
        }

        var page = await found.OrderBy(a => a.Domain).ThenBy(a => a.Address.LocalPart).Take(take + 1).Select(a => a.Address.Id).ToListAsync(cancellationToken);
        var items = await DescribeAsync([.. page.Take(take)], cancellationToken);
        return new MailAddressPageDto(items, page.Count > take ? items[^1].Address : null, total);
    }

    public async Task<Outcome<MailAddressDto>> AddAsync(Caller caller, NewAddressRequest request, CancellationToken cancellationToken)
    {
        if (EmailAddress.Parse(request.Address) is not { } address)
        {
            return Problems.Invalid("address", "Enter an address, such as info@example.com.");
        }

        if (address.LocalPart.Contains('+', StringComparison.Ordinal))
        {
            return Problems.Invalid("address", "An address cannot have a plus sign. Mail to info+news@example.com goes to info@example.com by itself.");
        }

        if (!caller.Runs(address.Domain))
        {
            return Problems.Of(Problems.Forbidden, $"You do not run {address.Domain}.");
        }

        Guid added;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            if (await db.Domains.AsNoTracking().SingleOrDefaultAsync(d => d.Name == address.Domain, cancellationToken) is not { } domain)
            {
                return Problems.Invalid("address", $"The server does not have the domain {address.Domain}. Add it first.");
            }

            if (await db.Addresses.AnyAsync(a => a.DomainId == domain.Id && a.LocalPart == address.LocalPart, cancellationToken))
            {
                return Problems.Of(Problems.Conflict, $"{address} is there already.");
            }

            var people = await MailboxesAsync(caller, request.PersonIds, [], cancellationToken);
            if (people.IsRefused)
            {
                return people.Problem;
            }

            added = (await book.AddAddressAsync(address, [.. people.Value.Keys], cancellationToken)).Id;
            await transaction.CommitAsync(cancellationToken);
        }

        return (await DescribeAsync([added], cancellationToken))[0];
    }

    /// <summary>Gives an address to these people and to nobody else.</summary>
    /// <returns>Null when there is no such address.</returns>
    public async Task<Outcome<MailAddressDto>?> ChangeAsync(Caller caller, Guid id, AddressPeopleRequest request, CancellationToken cancellationToken)
    {
        MailAddressDto before;
        MailAddressDto after;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            if (await VisibleTo(caller).AllAsync(a => a.Id != id, cancellationToken))
            {
                return null;
            }

            before = (await DescribeAsync([id], cancellationToken))[0];
            var people = await MailboxesAsync(caller, request.PersonIds, before.People, cancellationToken);
            if (people.IsRefused)
            {
                return (Outcome<MailAddressDto>)people.Problem;
            }

            if (before.People.FirstOrDefault(p => p.Email == before.Address) is { } named && !people.Value.ContainsValue(named.Id))
            {
                return (Outcome<MailAddressDto>)SignsIn(named);
            }

            await db.AddressTargets.Where(t => t.AddressId == id).ExecuteDeleteAsync(cancellationToken);
            db.AddressTargets.AddRange(people.Value.Keys.Select(mailbox => new AddressTarget { AddressId = id, MailboxId = mailbox }));
            // What somebody wrote below their messages goes with the address.
            var mailboxes = people.Value.Keys.ToList();
            await db.Identities.Where(i => i.AddressId == id && !mailboxes.Contains(i.MailboxId)).ExecuteDeleteAsync(cancellationToken);
            await db.SaveChangesAsync(cancellationToken);
            after = (await DescribeAsync([id], cancellationToken))[0];
            await transaction.CommitAsync(cancellationToken);
        }

        var more = after.People.Where(p => before.People.All(had => had.Id != p.Id)).Select(p => p.Email).ToList();
        foreach (var person in more.Count > 0 ? before.People : [])
        {
            await notices.TellAsync(
                person.Id,
                $"Others now get mail for {before.Address} too",
                $"{caller.Email} also gave {before.Address} to {string.Join(", ", more)}. New mail for it goes to them as well as to you. They cannot see what came before.");
        }

        return (Outcome<MailAddressDto>)after;
    }

    /// <returns>Null when there is no such address.</returns>
    public async Task<Outcome<MailAddressDto>?> RemoveAsync(Caller caller, Guid id, CancellationToken cancellationToken)
    {
        if (await VisibleTo(caller).AllAsync(a => a.Id != id, cancellationToken))
        {
            return null;
        }

        var address = (await DescribeAsync([id], cancellationToken))[0];
        if (address.People.FirstOrDefault(p => p.Email == address.Address) is { } named)
        {
            return (Outcome<MailAddressDto>)SignsIn(named);
        }

        await db.Addresses.Where(a => a.Id == id).ExecuteDeleteAsync(cancellationToken);
        foreach (var person in address.People.Where(p => p.Id != caller.Id))
        {
            await notices.TellAsync(
                person.Id,
                $"{address.Address} is no longer yours",
                $"{caller.Email} removed the address {address.Address}. New mail for it does not come to you any more, and somebody else can get the address now. What came before is still here.");
        }

        return (Outcome<MailAddressDto>)address;
    }

    /// <returns>Null when there is no such domain.</returns>
    public async Task<Outcome<DomainDto>?> SetCatchAllAsync(Caller caller, Guid domainId, Guid? personId, CancellationToken cancellationToken)
    {
        if (!caller.Runs(domainId) || await db.Domains.SingleOrDefaultAsync(d => d.Id == domainId, cancellationToken) is not { } domain)
        {
            return null;
        }

        domain.CatchAllMailboxId = null;
        if (personId is { } id)
        {
            var mailbox = await MailboxesAsync(caller, [id], [], cancellationToken);
            if (mailbox.IsRefused)
            {
                return (Outcome<DomainDto>)Problems.Invalid("personId", "Choose somebody on this server.");
            }

            domain.CatchAllMailboxId = mailbox.Value.Keys.Single();
        }

        await db.SaveChangesAsync(cancellationToken);
        return (Outcome<DomainDto>)CloudflareMapper.ToDto(domain, personId);
    }

    private static ProblemHttpResult SignsIn(AddressPersonDto person) =>
        Problems.Of(Problems.Conflict, $"{person.DisplayName} signs in with this address. Give them another one to sign in with first.");

    private IQueryable<MailAddress> VisibleTo(Caller caller)
    {
        if (caller.Domains is not { } domains)
        {
            return db.Addresses.AsNoTracking();
        }

        var ids = domains.Keys.ToList();
        return db.Addresses.AsNoTracking().Where(a => ids.Contains(a.DomainId));
    }

    /// <summary>The people's mailboxes, and whose each one is.</summary>
    /// <param name="had">Who has the address now. They can keep it whoever asks.</param>
    private async Task<Outcome<Dictionary<Guid, Guid>>> MailboxesAsync(
        Caller caller, IReadOnlyList<Guid>? personIds, IReadOnlyList<AddressPersonDto> had, CancellationToken cancellationToken)
    {
        var wanted = (personIds ?? []).Distinct().ToList();
        if (wanted.Count is 0 or > MaxPeople)
        {
            return Problems.Invalid("personIds", $"Choose who gets the mail, up to {MaxPeople} people.");
        }

        var found = await db.Mailboxes.AsNoTracking().Where(m => wanted.Contains(m.UserId)).ToDictionaryAsync(m => m.Id, m => m.UserId, cancellationToken);
        if (found.Count == wanted.Count && caller.Domains is { } domains)
        {
            var ids = domains.Keys.ToList();
            var mailboxIds = found.Keys.ToList();
            var known = await db.AddressTargets.AsNoTracking()
                .Where(t => mailboxIds.Contains(t.MailboxId) && db.Addresses.Any(a => a.Id == t.AddressId && ids.Contains(a.DomainId)))
                .Select(t => t.MailboxId).Distinct().ToListAsync(cancellationToken);
            if (found.Any(mailbox => !known.Contains(mailbox.Key) && had.All(person => person.Id != mailbox.Value)))
            {
                found.Clear();
            }
        }

        return found.Count == wanted.Count ? found : Problems.Invalid("personIds", "Choose people of this server.");
    }

    private async Task<IReadOnlyList<MailAddressDto>> DescribeAsync(IReadOnlyList<Guid> ids, CancellationToken cancellationToken)
    {
        var rows = await db.Addresses.AsNoTracking().Where(a => ids.Contains(a.Id))
            .Join(db.Domains, a => a.DomainId, d => d.Id, (a, d) => new { Address = a, Domain = d.Name }).ToDictionaryAsync(a => a.Address.Id, cancellationToken);
        var people = (await db.AddressTargets.AsNoTracking().Where(t => ids.Contains(t.AddressId))
            .Join(db.Mailboxes, t => t.MailboxId, m => m.Id, (t, m) => new { t.AddressId, m.UserId })
            .Join(db.Users, t => t.UserId, u => u.Id, (t, u) => new { t.AddressId, User = u })
            .OrderBy(t => t.User.NormalizedEmail).ToListAsync(cancellationToken)).ToLookup(t => t.AddressId, t => AdminMapper.ToTarget(t.User));
        return [.. ids.Select(id => AdminMapper.ToDto(rows[id].Address, $"{rows[id].Address.LocalPart}@{rows[id].Domain}", [.. people[id]]))];
    }
}
