using System.Net;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Messages;
using Runova.Mail.Sending;

namespace Runova.Mail.Admin;

/// <summary>
/// Messages from the server itself, about what somebody else did to a person's account. They go into
/// the mailbox directly, past rules, block lists and a full mailbox.
/// </summary>
internal sealed class Notices(MailDbContext db, Deliverer deliverer, TimeProvider time)
{
    /// <remarks>
    /// Nobody can call it off: what it is about has happened by now, and whoever did it must not get
    /// out of saying so by hanging up.
    /// </remarks>
    public async Task TellAsync(Guid userId, string subject, string text)
    {
        var cancellationToken = CancellationToken.None;
        var to = await db.Mailboxes.AsNoTracking()
            .Where(m => m.UserId == userId)
            .Join(db.Users, m => m.UserId, u => u.Id, (m, u) => new { MailboxId = m.Id, u.DisplayName, Email = u.Email! })
            .SingleOrDefaultAsync(cancellationToken);
        if (to is null)
        {
            return;
        }

        var id = Guid.CreateVersion7();
        var domain = to.Email[(to.Email.LastIndexOf('@') + 1)..];
        var message = OutgoingMessage.Make(new OutgoingDraft(
            id, new Person("Runova Mail", "runova-mail@" + domain), new Recipients([new Person(to.DisplayName, to.Email)], [], [], []),
            subject, $"<p>{WebUtility.HtmlEncode(text)}</p>", $"{id:N}@{domain}", null, [], time.GetUtcNow(), []));
        await deliverer.TellAsync(to.MailboxId, message.ToMime(), cancellationToken);
    }
}
