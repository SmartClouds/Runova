using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Security;

namespace Runova.Mail.Mailboxes;

/// <summary>What a folder is for. Every mailbox has one of each but the last.</summary>
internal static class FolderKinds
{
    public const string Inbox = "inbox";
    public const string Drafts = "drafts";
    public const string Sent = "sent";
    public const string Archive = "archive";
    public const string Spam = "spam";
    public const string Trash = "trash";

    /// <summary>One a person made.</summary>
    public const string Custom = "custom";

    /// <summary>In the order clients show them.</summary>
    public static readonly string[] BuiltIn = [Inbox, Drafts, Sent, Archive, Spam, Trash];
}

/// <summary>Domains, addresses and whose mailbox each one is.</summary>
internal sealed class AddressBook(MailDbContext db, TimeProvider time)
{
    /// <summary>A new mailbox with its built-in folders.</summary>
    public async Task<Mailbox> CreateMailboxAsync(Guid userId, CancellationToken cancellationToken)
    {
        var mailbox = new Mailbox { UserId = userId, Revision = 1 };
        db.Mailboxes.Add(mailbox);
        db.Folders.AddRange(FolderKinds.BuiltIn.Select((kind, position) => new MailFolder
        {
            MailboxId = mailbox.Id,
            Kind = kind,
            Name = kind,
            Position = position,
            Revision = mailbox.Revision,
        }));
        await db.SaveChangesAsync(cancellationToken);
        return mailbox;
    }

    /// <param name="name">As <see cref="EmailAddress.NormalizeDomain"/> gives it.</param>
    public async Task<MailDomain> AddDomainAsync(string name, CancellationToken cancellationToken)
    {
        var domain = new MailDomain { Name = name, CreatedAt = time.GetUtcNow().ToUnixTimeMilliseconds() };
        db.Domains.Add(domain);
        await db.SaveChangesAsync(cancellationToken);
        return domain;
    }

    /// <summary>
    /// Gives everybody who signs in with an address at this domain that address, where it is still
    /// free. The first owner signs up before the server has any domain.
    /// </summary>
    public async Task GiveSignInAddressesAsync(MailDomain domain, CancellationToken cancellationToken)
    {
        var ending = "@" + domain.Name;
        var waiting = await db.Users.AsNoTracking()
            .Where(u => u.Email!.EndsWith(ending))
            .Join(db.Mailboxes, u => u.Id, m => m.UserId, (u, m) => new { Email = u.Email!, MailboxId = m.Id })
            .ToListAsync(cancellationToken);
        foreach (var person in waiting)
        {
            var address = EmailAddress.Parse(person.Email)!;
            if (!await db.Addresses.AnyAsync(a => a.DomainId == domain.Id && a.LocalPart == address.LocalPart, cancellationToken))
            {
                await AddAddressAsync(address, [person.MailboxId], cancellationToken);
            }
        }
    }

    /// <exception cref="InvalidOperationException">The server does not have the address's domain.</exception>
    public async Task<MailAddress> AddAddressAsync(EmailAddress address, IReadOnlyCollection<Guid> mailboxes, CancellationToken cancellationToken)
    {
        var domain = await db.Domains.AsNoTracking().SingleOrDefaultAsync(d => d.Name == address.Domain, cancellationToken)
            ?? throw new InvalidOperationException($"The server does not have the domain {address.Domain}.");
        var added = new MailAddress
        {
            DomainId = domain.Id,
            LocalPart = address.LocalPart,
            CreatedAt = time.GetUtcNow().ToUnixTimeMilliseconds(),
        };
        added.Targets.AddRange(mailboxes.Distinct().Select(mailbox => new AddressTarget { AddressId = added.Id, MailboxId = mailbox }));
        db.Addresses.Add(added);
        await db.SaveChangesAsync(cancellationToken);
        return added;
    }

    /// <summary>
    /// The mailboxes mail for an address goes to, or none when nobody has it. An exact match wins, then
    /// the address without its <c>+tag</c>, then the domain's catch-all. A group whose people are all
    /// disabled is still an address somebody has, so it does not fall through to the catch-all.
    /// </summary>
    public async Task<IReadOnlyList<Guid>> ResolveAsync(EmailAddress address, CancellationToken cancellationToken)
    {
        var domain = await db.Domains.AsNoTracking().SingleOrDefaultAsync(d => d.Name == address.Domain, cancellationToken);
        if (domain is null)
        {
            return [];
        }

        var plus = address.LocalPart.IndexOf('+', StringComparison.Ordinal);
        foreach (var local in plus > 0 ? new[] { address.LocalPart, address.LocalPart[..plus] } : [address.LocalPart])
        {
            var found = await db.Addresses.AsNoTracking()
                .Where(a => a.DomainId == domain.Id && a.LocalPart == local)
                .Select(a => new { Mailboxes = a.Targets.Select(t => t.MailboxId).ToList() })
                .SingleOrDefaultAsync(cancellationToken);
            if (found is not null)
            {
                return await WorkingAsync(found.Mailboxes, cancellationToken);
            }
        }

        return domain.CatchAllMailboxId is { } catchAll ? await WorkingAsync([catchAll], cancellationToken) : [];
    }

    private async Task<IReadOnlyList<Guid>> WorkingAsync(List<Guid> mailboxes, CancellationToken cancellationToken) =>
        await db.Mailboxes.AsNoTracking()
            .Where(m => mailboxes.Contains(m.Id) && db.Users.Any(u => u.Id == m.UserId && u.DisabledAt == null))
            .Select(m => m.Id)
            .ToListAsync(cancellationToken);
}
