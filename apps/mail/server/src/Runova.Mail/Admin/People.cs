using System.Security.Cryptography;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Accounts;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Admin;

/// <summary>Somebody with a password the server made for them, to be shown once.</summary>
internal sealed record WithPassword(PersonDto Person, string Password);

/// <summary>
/// The people on the server. Who may change whom is decided here, under the write lock, so two admins
/// at the same moment cannot leave the server without an owner.
/// </summary>
internal sealed class People(
    MailDbContext db, UserManager<MailUser> users, AddressBook addresses, Sessions sessions, MailSweep sweep, MailLog log, Notices notices, TimeProvider time)
{
    private const int MaxPage = 100;

    /// <summary>More than any disk has, and far from where adding to it would overflow.</summary>
    private const long MaxQuotaBytes = 1L << 50;

    /// <summary>A file this young may be one a delivery to somebody else is still about to name. The daily sweep takes it.</summary>
    private static readonly TimeSpan _settled = TimeSpan.FromHours(1);

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    /// <summary>In the order of their addresses, as many as fit on a page.</summary>
    public async Task<PeoplePageDto> ListAsync(Caller caller, string? search, string? after, int limit, CancellationToken cancellationToken)
    {
        var take = Math.Clamp(limit, 1, MaxPage);
        var found = VisibleTo(caller);
        if (!string.IsNullOrWhiteSpace(search))
        {
            var pattern = LikePattern.Containing(search);
            found = found.Where(u => EF.Functions.Like(u.Email!, pattern, LikePattern.Escape) || EF.Functions.Like(u.DisplayName, pattern, LikePattern.Escape));
        }

        var total = await found.CountAsync(cancellationToken);
        var from = after?.ToUpperInvariant() ?? string.Empty;
        var page = await found.Where(u => string.Compare(u.NormalizedEmail, from) > 0).OrderBy(u => u.NormalizedEmail).Take(take + 1).ToListAsync(cancellationToken);
        var items = await DescribeAsync(caller, [.. page.Take(take)], cancellationToken);
        return new PeoplePageDto(items, page.Count > take ? items[^1].Email : null, total);
    }

    /// <summary>Null when there is nobody like that, or nobody this admin has to do with.</summary>
    public async Task<PersonDto?> FindAsync(Caller caller, Guid id, CancellationToken cancellationToken) =>
        await VisibleTo(caller).SingleOrDefaultAsync(u => u.Id == id, cancellationToken) is { } user
            ? (await DescribeAsync(caller, [user], cancellationToken))[0]
            : null;

    /// <summary>Makes an account with its mailbox, and their address when its domain is here.</summary>
    public async Task<Outcome<WithPassword>> AddAsync(Caller caller, NewPersonRequest request, CancellationToken cancellationToken)
    {
        var role = request.Role ?? MailRoles.User;
        if (EmailAddress.Parse(request.Email) is not { } email)
        {
            return Problems.Invalid("email", "Enter an email address, such as sam@example.com.");
        }

        if (Check(caller, role, request.QuotaBytes) is { } wrong)
        {
            return wrong;
        }

        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        var user = AccountMapper.NewUser(email.ToString(), AccountEndpoints.CleanName(request.DisplayName, email.ToString()), role, Now);
        user.MustChangePassword = true;
        var password = await MakePasswordAsync(user);
        var created = await users.CreateAsync(user, password);
        if (!created.Succeeded)
        {
            return Problems.Invalid("email", created);
        }

        var mailbox = await addresses.CreateMailboxAsync(user.Id, cancellationToken);
        mailbox.QuotaBytes = request.QuotaBytes;
        if (await GiveAddressAsync(caller, email, mailbox.Id, cancellationToken) is { } taken)
        {
            return taken;
        }

        if (await SetDomainsAsync(user, request.DomainIds, cancellationToken) is { } noDomain)
        {
            return noDomain;
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return new WithPassword((await DescribeAsync(caller, [user], cancellationToken))[0], password);
    }

    /// <returns>Null when there is nobody like that.</returns>
    public async Task<Outcome<PersonDto>?> ChangeAsync(Caller caller, Guid id, PersonRequest request, CancellationToken cancellationToken)
    {
        var role = request.Role ?? MailRoles.User;
        if (EmailAddress.Parse(request.Email) is not { } email)
        {
            return (Outcome<PersonDto>)Problems.Invalid("email", "Enter an email address, such as sam@example.com.");
        }

        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (await TakeAsync(caller, id, cancellationToken) is not var (user, refused))
        {
            return null;
        }

        if ((refused ?? Check(caller, role, request.QuotaBytes)) is { } wrong)
        {
            return (Outcome<PersonDto>)wrong;
        }

        var loses = request.Disabled || role != user.Role;
        if (caller.Id == id && loses)
        {
            return (Outcome<PersonDto>)Problems.Of(Problems.Conflict, "You cannot take your own rights away. Another owner can.");
        }

        if (loses && await IsLastOwnerAsync(user, cancellationToken))
        {
            return (Outcome<PersonDto>)LastOwner();
        }

        var mailbox = await db.Mailboxes.SingleAsync(m => m.UserId == id, cancellationToken);
        var signedInWith = user.Email;
        if (email.ToString() != user.Email)
        {
            if (await GiveAddressAsync(caller, email, mailbox.Id, cancellationToken) is { } taken)
            {
                return (Outcome<PersonDto>)taken;
            }

            user.Email = user.UserName = email.ToString();
        }

        mailbox.QuotaBytes = request.QuotaBytes;
        user.Role = role;
        user.DisplayName = AccountEndpoints.CleanName(request.DisplayName, user.Email!);
        user.DisabledAt = request.Disabled ? user.DisabledAt ?? Now : null;
        if (await SetDomainsAsync(user, request.DomainIds, cancellationToken) is { } noDomain)
        {
            return (Outcome<PersonDto>)noDomain;
        }

        var updated = await users.UpdateAsync(user);
        if (!updated.Succeeded)
        {
            return (Outcome<PersonDto>)Problems.Invalid("email", updated);
        }

        if (request.Disabled)
        {
            await sessions.EndAsync(id, only: null, except: null, cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        if (user.Email != signedInWith && caller.Id != id)
        {
            await notices.TellAsync(
                id,
                $"You sign in with {user.Email} now",
                $"{caller.Email} changed the address you sign in with from {signedInWith} to {user.Email}. Your password is the same.");
        }

        return (Outcome<PersonDto>)(await DescribeAsync(caller, [user], cancellationToken))[0];
    }

    /// <summary>
    /// A new password, for somebody who forgot theirs. Whoever sees it could sign in as them, so every
    /// session ends and their mailbox says who did it.
    /// </summary>
    /// <returns>Null when there is nobody like that.</returns>
    public async Task<Outcome<WithPassword>?> ResetPasswordAsync(Caller caller, Guid id, CancellationToken cancellationToken)
    {
        MailUser user;
        string password;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            if (await TakeAsync(caller, id, cancellationToken) is not var (found, refused))
            {
                return null;
            }

            if ((refused ?? NotYourself(caller, id, "Choose a new password in your own settings.")) is { } wrong)
            {
                return (Outcome<WithPassword>)wrong;
            }

            user = found;
            password = await MakePasswordAsync(user);
            user.PasswordHash = users.PasswordHasher.HashPassword(user, password);
            user.MustChangePassword = true;
            await users.UpdateSecurityStampAsync(user);
            await sessions.EndAsync(id, only: null, except: null, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        await notices.TellAsync(
            id,
            "Your password was reset",
            $"{caller.Email} gave your account a new password and ended every place you were signed in. If you did not ask for that, talk to them.");
        return (Outcome<WithPassword>)new WithPassword((await DescribeAsync(caller, [user], cancellationToken))[0], password);
    }

    /// <summary>For somebody who lost the phone with their codes on it.</summary>
    /// <returns>Null when there is nobody like that.</returns>
    public async Task<Outcome<MailUser>?> TurnOffTwoFactorAsync(Caller caller, Guid id, CancellationToken cancellationToken)
    {
        MailUser user;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            if (await TakeAsync(caller, id, cancellationToken) is not var (found, refused))
            {
                return null;
            }

            if ((refused ?? NotYourself(caller, id, "Turn it off in your own settings.")) is { } wrong)
            {
                return (Outcome<MailUser>)wrong;
            }

            user = found;
            user.TwoFactorEnabled = false;
            await users.ResetAuthenticatorKeyAsync(user);
            await transaction.CommitAsync(cancellationToken);
        }

        await notices.TellAsync(
            id,
            "Signing in no longer asks for a second step",
            $"{caller.Email} turned off the codes from your authenticator app. Turn them on again in your settings. If you did not ask for that, talk to them.");
        return (Outcome<MailUser>)user;
    }

    /// <returns>Null when there is nobody like that.</returns>
    public async Task<Outcome<MailUser>?> SignOutAsync(Caller caller, Guid id, CancellationToken cancellationToken)
    {
        if (await TakeAsync(caller, id, cancellationToken) is not var (user, refused))
        {
            return null;
        }

        if (refused is not null)
        {
            return (Outcome<MailUser>)refused;
        }

        await sessions.EndAsync(id, only: null, except: null, cancellationToken);
        return (Outcome<MailUser>)user;
    }

    /// <summary>Takes somebody out with all their mail. Nothing brings it back but a backup.</summary>
    /// <returns>Null when there is nobody like that.</returns>
    public async Task<Outcome<MailUser>?> RemoveAsync(Caller caller, Guid id, CancellationToken cancellationToken)
    {
        MailUser user;
        List<string> files;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            if (await TakeAsync(caller, id, cancellationToken) is not var (found, refused))
            {
                return null;
            }

            if ((refused ?? NotYourself(caller, id, "You cannot remove yourself. Another owner can.")) is { } wrong)
            {
                return (Outcome<MailUser>)wrong;
            }

            if (await IsLastOwnerAsync(found, cancellationToken))
            {
                return (Outcome<MailUser>)LastOwner();
            }

            user = found;
            var mailbox = await db.Mailboxes.AsNoTracking().Where(m => m.UserId == id).Select(m => m.Id).SingleOrDefaultAsync(cancellationToken);
            files = await FilesOfAsync(mailbox, cancellationToken);
            var theirs = await db.Addresses.AsNoTracking()
                .Where(a => a.Targets.Any(t => t.MailboxId == mailbox) && a.Targets.All(t => t.MailboxId == mailbox))
                .Join(db.Domains, a => a.DomainId, d => d.Id, (a, d) => new { a.Id, a.LocalPart, Domain = d.Name })
                .ToListAsync(cancellationToken);
            foreach (var address in theirs)
            {
                await db.Addresses.Where(a => a.Id == address.Id).ExecuteDeleteAsync(cancellationToken);
                await log.ForgetAsync(address.LocalPart, address.Domain, cancellationToken);
            }

            await users.DeleteAsync(user);
            await transaction.CommitAsync(cancellationToken);
        }

        await sweep.DeleteUnusedAsync(files, cancellationToken);
        return (Outcome<MailUser>)user;
    }

    private static ProblemHttpResult LastOwner() => Problems.Of(Problems.Conflict, "The server needs an owner who can sign in. Make somebody else one first.");

    private static ProblemHttpResult? NotYourself(Caller caller, Guid id, string instead) => caller.Id == id ? Problems.Of(Problems.Conflict, instead) : null;

    private static ProblemHttpResult? Check(Caller caller, string role, long? quotaBytes) =>
        !MailRoles.All.Contains(role) ? Problems.Invalid("role", "Choose owner, admin, domainAdmin or user.")
        : !caller.IsAbove(role) ? Problems.Of(Problems.Forbidden, "You cannot give somebody this role.")
        : quotaBytes is < 0 or > MaxQuotaBytes ? Problems.Invalid("quotaBytes", "Choose how much room there is for mail.")
        : null;

    private IQueryable<MailUser> VisibleTo(Caller caller)
    {
        if (caller.Domains is not { } domains)
        {
            return db.Users.AsNoTracking();
        }

        var ids = domains.Keys.ToList();
        return db.Users.AsNoTracking().Where(u => db.Mailboxes.Any(m => m.UserId == u.Id
            && db.Addresses.Any(a => ids.Contains(a.DomainId) && a.Targets.Any(t => t.MailboxId == m.Id))));
    }

    /// <summary>Somebody to change, tracked, with the reason when this admin may not.</summary>
    private async Task<(MailUser User, ProblemHttpResult? Refused)?> TakeAsync(Caller caller, Guid id, CancellationToken cancellationToken)
    {
        if (await FindAsync(caller, id, cancellationToken) is not { } seen)
        {
            return null;
        }

        return (await db.Users.SingleAsync(u => u.Id == id, cancellationToken),
            seen.CanChange ? null : Problems.Of(Problems.Forbidden, "You cannot change this account."));
    }

    private async Task<IReadOnlyList<PersonDto>> DescribeAsync(Caller caller, IReadOnlyList<MailUser> page, CancellationToken cancellationToken)
    {
        var ids = page.Select(u => u.Id).ToList();
        var mailboxes = await db.Mailboxes.AsNoTracking().Where(m => ids.Contains(m.UserId)).ToDictionaryAsync(m => m.UserId, cancellationToken);
        var mailboxIds = mailboxes.Values.Select(m => m.Id).ToList();
        var given = (await db.AddressTargets.AsNoTracking()
            .Where(t => mailboxIds.Contains(t.MailboxId))
            .Join(db.Addresses, t => t.AddressId, a => a.Id, (t, a) => new { t.MailboxId, a.LocalPart, a.DomainId })
            .Join(db.Domains, a => a.DomainId, d => d.Id, (a, d) => new { a.MailboxId, a.DomainId, Address = a.LocalPart + "@" + d.Name })
            .OrderBy(a => a.Address)
            .ToListAsync(cancellationToken)).ToLookup(a => a.MailboxId);
        var seen = await db.Sessions.AsNoTracking().Where(s => ids.Contains(s.UserId)).GroupBy(s => s.UserId)
            .Select(g => new { g.Key, At = g.Max(s => s.LastSeenAt) }).ToDictionaryAsync(s => s.Key, s => s.At, cancellationToken);
        var runs = (await db.DomainManagers.AsNoTracking().Where(m => ids.Contains(m.UserId)).ToListAsync(cancellationToken)).ToLookup(m => m.UserId, m => m.DomainId);
        return
        [
            .. page.Select(user =>
            {
                var mailbox = mailboxes.GetValueOrDefault(user.Id);
                var theirs = mailbox is null ? [] : given[mailbox.Id].ToList();
                var canChange = caller.IsAbove(user.Role)
                    && (caller.HasAll || (caller.Runs(user.Email![(user.Email!.LastIndexOf('@') + 1)..]) && theirs.All(a => caller.Runs(a.DomainId))));
                return AdminMapper.ToDto(
                    user, [.. runs[user.Id]], [.. theirs.Select(a => a.Address)], seen.TryGetValue(user.Id, out var at) ? at : null, mailbox?.UsedBytes ?? 0, mailbox?.QuotaBytes, canChange);
            }),
        ];
    }

    private async Task<bool> IsLastOwnerAsync(MailUser user, CancellationToken cancellationToken) =>
        user is { Role: MailRoles.Owner, DisabledAt: null }
        && !await db.Users.AnyAsync(u => u.Id != user.Id && u.Role == MailRoles.Owner && u.DisabledAt == null, cancellationToken);

    /// <summary>The sign-in address becomes one of theirs, when its domain is on this server.</summary>
    private async Task<ProblemHttpResult?> GiveAddressAsync(Caller caller, EmailAddress email, Guid mailboxId, CancellationToken cancellationToken)
    {
        if (!caller.Runs(email.Domain))
        {
            return Problems.Of(Problems.Forbidden, $"You do not run {email.Domain}.");
        }

        if (await db.Domains.AsNoTracking().SingleOrDefaultAsync(d => d.Name == email.Domain, cancellationToken) is not { } domain)
        {
            return null;
        }

        if (email.LocalPart.Contains('+', StringComparison.Ordinal))
        {
            return Problems.Invalid("email", "An address cannot have a plus sign. Mail to sam+news@example.com goes to sam@example.com by itself.");
        }

        var known = await db.Addresses.AsNoTracking().Include(a => a.Targets)
            .SingleOrDefaultAsync(a => a.DomainId == domain.Id && a.LocalPart == email.LocalPart, cancellationToken);
        if (known is null)
        {
            await addresses.AddAddressAsync(email, [mailboxId], cancellationToken);
            return null;
        }

        return known.Targets.Any(t => t.MailboxId == mailboxId)
            ? null
            : Problems.Of(Problems.Conflict, $"{email} is an address of somebody else or of a group already.");
    }

    private async Task<ProblemHttpResult?> SetDomainsAsync(MailUser user, IReadOnlyList<Guid>? domainIds, CancellationToken cancellationToken)
    {
        var wanted = user.Role == MailRoles.DomainAdmin ? (domainIds ?? []).Distinct().ToList() : [];
        if (user.Role == MailRoles.DomainAdmin
            && (wanted.Count == 0 || await db.Domains.CountAsync(d => wanted.Contains(d.Id), cancellationToken) != wanted.Count))
        {
            return Problems.Invalid("domainIds", "Choose the domains they run.");
        }

        await db.DomainManagers.Where(m => m.UserId == user.Id).ExecuteDeleteAsync(cancellationToken);
        db.DomainManagers.AddRange(wanted.Select(id => new DomainManager { UserId = user.Id, DomainId = id }));
        return null;
    }

    /// <summary>Long enough that nobody guesses it, in characters nobody mixes up when reading it out.</summary>
    private async Task<string> MakePasswordAsync(MailUser user)
    {
        while (true)
        {
            var letters = RandomNumberGenerator.GetString("ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789", 20);
            var password = string.Join('-', letters.Chunk(5).Select(part => new string(part)));
            // Four letters in a row can be somebody's name by chance.
            var valid = true;
            foreach (var validator in users.PasswordValidators)
            {
                valid &= (await validator.ValidateAsync(users, user, password)).Succeeded;
            }

            if (valid)
            {
                return password;
            }
        }
    }

    private async Task<List<string>> FilesOfAsync(Guid mailboxId, CancellationToken cancellationToken)
    {
        var before = Now - (long)_settled.TotalMilliseconds;
        var mail = await db.Messages.AsNoTracking()
            .Where(m => m.MailboxId == mailboxId && m.ReceivedAt < before)
            .Select(m => new { m.RawObject, m.BodyObject }).ToListAsync(cancellationToken);
        var drafts = await db.Drafts.AsNoTracking().Where(d => d.MailboxId == mailboxId).Select(d => d.Files).ToListAsync(cancellationToken);
        return
        [
            .. mail.SelectMany(m => new[] { m.RawObject, m.BodyObject }).Concat(drafts.SelectMany(list => list).Select(file => file.Object))
                .Where(name => name.Length > 0).Distinct(StringComparer.Ordinal),
        ];
    }
}
