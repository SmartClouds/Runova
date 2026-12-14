using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <summary>An address somebody can write from, with the name and signature they use with it.</summary>
internal sealed record SendingAddress(Guid AddressId, string Address, string Name, string Signature, bool IsDefault);

/// <summary>
/// The addresses a person can write from: those that deliver to their mailbox and no others, so a
/// group's people can all write as the group.
/// </summary>
internal sealed class Identities(MailDbContext db, HtmlReader reader)
{
    private const int MaxName = 70;
    private const int MaxSignature = 100_000;

    /// <summary>The usual one first.</summary>
    public async Task<IReadOnlyList<SendingAddress>> ListAsync(Guid mailboxId, CancellationToken cancellationToken)
    {
        var name = await db.Mailboxes.AsNoTracking().Where(m => m.Id == mailboxId)
            .Join(db.Users, m => m.UserId, u => u.Id, (_, u) => u.DisplayName)
            .SingleAsync(cancellationToken);
        var rows = await db.Addresses.AsNoTracking()
            .Where(a => a.Targets.Any(t => t.MailboxId == mailboxId))
            .OrderBy(a => a.CreatedAt).ThenBy(a => a.Id)
            .Select(a => new
            {
                a.Id,
                a.LocalPart,
                Domain = db.Domains.Single(d => d.Id == a.DomainId).Name,
                Identity = db.Identities.SingleOrDefault(i => i.MailboxId == mailboxId && i.AddressId == a.Id),
            })
            .ToListAsync(cancellationToken);
        var usual = rows.Find(r => r.Identity is { IsDefault: true })?.Id ?? rows.FirstOrDefault()?.Id;
        return
        [
            .. rows.Select(r => new SendingAddress(
                r.Id, $"{r.LocalPart}@{r.Domain}", r.Identity?.Name ?? name, r.Identity?.Signature ?? string.Empty, r.Id == usual))
                .OrderByDescending(a => a.IsDefault),
        ];
    }

    /// <summary>Null when the person does not have the address. Without one, their usual address.</summary>
    public async Task<SendingAddress?> FindAsync(Guid mailboxId, string? address, CancellationToken cancellationToken)
    {
        var all = await ListAsync(mailboxId, cancellationToken);
        return string.IsNullOrWhiteSpace(address)
            ? all.Count > 0 ? all[0] : null
            : all.FirstOrDefault(a => a.Address.Equals(address.Trim(), StringComparison.OrdinalIgnoreCase));
    }

    public async Task<Outcome<SendingAddress>> SaveAsync(Guid mailboxId, Guid addressId, IdentityRequest request, CancellationToken cancellationToken)
    {
        if (request.Name?.Trim() is { Length: > MaxName })
        {
            return Problems.Invalid("name", $"Use at most {MaxName} characters.");
        }

        if (request.Signature is { Length: > MaxSignature })
        {
            return Problems.Invalid("signature", "The signature is too long. Add big pictures to a message instead.");
        }

        if (!await db.Addresses.AnyAsync(a => a.Id == addressId && a.Targets.Any(t => t.MailboxId == mailboxId), cancellationToken))
        {
            return Problems.Of(Problems.NotFound, "You do not have that address.");
        }

        // Before the lock, as it can take a while.
        var signature = await reader.CleanAsync(request.Signature ?? string.Empty, remoteImages: true, cancellationToken);
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            var identity = await db.Identities.SingleOrDefaultAsync(i => i.MailboxId == mailboxId && i.AddressId == addressId, cancellationToken);
            if (identity is null)
            {
                identity = new SenderIdentity { MailboxId = mailboxId, AddressId = addressId };
                db.Identities.Add(identity);
            }

            if (request.IsDefault)
            {
                await db.Identities.Where(i => i.MailboxId == mailboxId && i.AddressId != addressId)
                    .ExecuteUpdateAsync(set => set.SetProperty(i => i.IsDefault, false), cancellationToken);
            }

            identity.Name = request.Name?.Trim() ?? string.Empty;
            identity.Signature = signature.Html;
            identity.IsDefault = request.IsDefault;
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        return (await ListAsync(mailboxId, cancellationToken)).Single(a => a.AddressId == addressId);
    }

    public static ProblemHttpResult NotYours() => Problems.Of(Problems.Forbidden, "You can only write from an address of your own.");
}
