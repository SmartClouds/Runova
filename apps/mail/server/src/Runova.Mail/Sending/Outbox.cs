using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Admin;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Sending;

/// <summary>
/// Takes messages from Send to gone. What is known about one is written down before and after every
/// step, so a server that stops anywhere goes on from there, and no message goes out twice.
/// </summary>
internal sealed partial class Outbox(
    MailDbContext db,
    MailboxWriter writer,
    Drafts drafts,
    Identities identities,
    MailFiles files,
    HtmlReader reader,
    Deliverer deliverer,
    AddressBook addresses,
    SendingAccounts accounts,
    MailLog log,
    OutboxRunner runner,
    ILogger<Outbox> logger)
{
    public const int MaxRecipients = 50;

    /// <summary>A stolen password must not cost the domain its good name.</summary>
    public const int MaxRecipientsADay = 500;

    private const int MaxUndoSeconds = 60;

    private static readonly TimeSpan _latest = TimeSpan.FromDays(366);
    private static readonly TimeSpan _day = TimeSpan.FromDays(1);
    private static readonly TimeSpan _giveUpAfter = TimeSpan.FromDays(2);

    private static readonly TimeSpan[] _pauses =
    [
        TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(5), TimeSpan.FromMinutes(15),
        TimeSpan.FromMinutes(30), TimeSpan.FromHours(1), TimeSpan.FromHours(2), TimeSpan.FromHours(4),
    ];

    /// <summary>Sends a draft now, after the seconds to take it back, or at a time. The same press twice is one.</summary>
    public async Task<Outcome<SendStateDto>> SendAsync(Guid mailboxId, Guid id, SendRequest request, CancellationToken cancellationToken)
    {
        if (request.UndoSeconds is < 0 or > MaxUndoSeconds)
        {
            return Problems.Invalid("undoSeconds", $"Use 0 to {MaxUndoSeconds} seconds.");
        }

        if (request.At is { } at && at > writer.Now + (long)_latest.TotalMilliseconds)
        {
            return Problems.Invalid("at", "Choose a time within a year.");
        }

        if (await MessageAsync(mailboxId, id, cancellationToken) is not { SendState: not null } seen)
        {
            return Drafts.NotThere();
        }

        if (Drafts.IsOpen(seen) && await CheckAsync(mailboxId, seen, cancellationToken) is { } wrong)
        {
            return wrong;
        }

        var sent = await writer.ChangeAsync<Outcome<SendStateDto>>(mailboxId, async mailbox =>
        {
            var message = await db.Messages.SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == id, cancellationToken);
            if (message is null)
            {
                return Drafts.NotThere();
            }

            var mail = await db.Outgoing.SingleOrDefaultAsync(o => o.Id == id, cancellationToken);
            if (!Drafts.IsOpen(message))
            {
                // The answer to the first press may have been lost, and this is the second.
                return mail?.Version == request.Version ? StateOf(message) : Drafts.OnItsWay();
            }

            if (await db.Drafts.AsNoTracking().SingleOrDefaultAsync(d => d.Id == id, cancellationToken) is not { } draft)
            {
                return Drafts.NotThere();
            }

            if (draft.Version != request.Version)
            {
                return Problems.Of(Problems.Conflict, "The draft was changed on another device. Look at it again before you send it.");
            }

            if (!await db.Folders.AnyAsync(f => f.Id == message.FolderId && f.Kind == FolderKinds.Drafts, cancellationToken))
            {
                return Problems.Of(Problems.Conflict, "The draft is in the trash. Put it back first.");
            }

            var people = Everybody(message).Select(p => p.Address).Distinct().ToList();
            if (await SentTodayAsync(mailboxId, id, cancellationToken) + people.Count > MaxRecipientsADay)
            {
                return Problems.Of(Problems.RateLimited, $"You can write to {MaxRecipientsADay} people a day. Try again tomorrow.");
            }

            if (mail is null)
            {
                mail = new OutgoingMail { Id = id, MailboxId = mailboxId };
                db.Outgoing.Add(mail);
            }

            var due = Math.Max(request.At ?? 0, writer.Now + (request.UndoSeconds * 1000L));
            mail.SendId = Guid.CreateVersion7();
            mail.HeaderId = $"{mail.SendId:N}@{DomainOf(message.FromAddress)}";
            (mail.Version, mail.CreatedAt, mail.DueAt, mail.FirstTriedAt, mail.Tries) = (draft.Version, writer.Now, due, null, 0);
            (mail.HandedAt, mail.ProviderId, mail.ProviderMessageId) = (null, null, null);
            mail.Recipients = [.. people.Select(address => new RecipientState(address, RecipientStates.Waiting, null, writer.Now))];
            // Already now, so a copy that comes back here finds its conversation.
            message.HeaderId = mail.HeaderId;
            var waits = due > writer.Now;
            (message.SendState, message.SendAt, message.SendProblem) = (waits ? SendStates.Scheduled : SendStates.Sending, waits ? due : null, null);
            message.Revision = mailbox.Revision;
            return StateOf(message);
        }, cancellationToken);
        runner.Wake();
        return sent;
    }

    /// <summary>Makes it a draft again, while nothing of it can have gone out.</summary>
    public Task<Outcome<SendStateDto>> CancelAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        writer.ChangeAsync<Outcome<SendStateDto>>(mailboxId, async mailbox =>
        {
            var message = await db.Messages.SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == id && m.SendState != null, cancellationToken);
            if (message is null)
            {
                return Drafts.NotThere();
            }

            if (Drafts.IsOpen(message))
            {
                return StateOf(message);
            }

            // While it is being tried its time is in the past. Between two tries it is ahead.
            var mail = await db.Outgoing.SingleOrDefaultAsync(o => o.Id == id, cancellationToken);
            var waits = message.SendState == SendStates.Scheduled || (message.SendState == SendStates.Sending && mail?.DueAt > writer.Now);
            if (!waits || mail is not { HandedAt: null, ProviderMessageId: null } || mail.Recipients.Any(r => r.State != RecipientStates.Waiting))
            {
                return Drafts.OnItsWay();
            }

            db.Outgoing.Remove(mail);
            (message.SendState, message.SendAt, message.SendProblem) = (SendStates.Draft, null, null);
            message.Revision = mailbox.Revision;
            return StateOf(message);
        }, cancellationToken);

    /// <summary>One try for one message that is due. Whatever goes wrong with it ends up in the message.</summary>
    public async Task TryAsync(Guid id, CancellationToken cancellationToken)
    {
        if (await ClaimAsync(id, cancellationToken) is not var (mail, message))
        {
            return;
        }

        try
        {
            if (message.SendState is SendStates.Sent or SendStates.Bounced)
            {
                await DeliverRestAsync(mail, message, cancellationToken);
            }
            else
            {
                await SendOutAsync(mail, message, cancellationToken);
            }
        }
        catch (Exception error) when (!cancellationToken.IsCancellationRequested)
        {
            // Such as the file store being away. What was written down so far still holds.
            LogFailed(logger, error, id);
            await PostponeAsync(id, "The mail server has a problem of its own, and tries again.", null, cancellationToken);
        }
    }

    /// <summary>
    /// Takes in what a provider says about messages. An event can only add to what is known, so one
    /// that comes twice or late is harmless.
    /// </summary>
    public async Task HearAsync(Guid providerId, IEnumerable<ProviderEvent> events, CancellationToken cancellationToken)
    {
        foreach (var heard in events)
        {
            var sent = db.Outgoing.AsNoTracking().Where(o => o.ProviderId == providerId);
            var found = heard.SendId is { } sendId ? await sent.FirstOrDefaultAsync(o => o.SendId == sendId, cancellationToken)
                : heard.MessageId is { } name ? await sent.FirstOrDefaultAsync(o => o.ProviderMessageId == name, cancellationToken)
                : null;
            if (found is null)
            {
                continue;
            }

            if (found.HandedAt is not null && await MessageAsync(found.MailboxId, found.Id, cancellationToken) is { SendState: SendStates.Failed } message)
            {
                // Nobody knew whether it had gone out. It had.
                await FinishAsync(found, message, new SentByProvider(heard.MessageId ?? found.SendId.ToString("N"), heard.HeaderId), cancellationToken);
            }

            await NoteAsync(found, heard, cancellationToken);
        }
    }

    private static SendStateDto StateOf(MailMessage message) => new(message.Id, message.SendState!, message.SendAt);

    private static string DomainOf(string address) => address[(address.LastIndexOf('@') + 1)..];

    private static IEnumerable<Person> Everybody(MailMessage message) =>
        message.Recipients.To.Concat(message.Recipients.Cc).Concat(message.Recipients.Bcc);

    private Task<MailMessage?> MessageAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == id, cancellationToken);

    private async Task<int> SentTodayAsync(Guid mailboxId, Guid except, CancellationToken cancellationToken)
    {
        var since = writer.Now - (long)_day.TotalMilliseconds;
        var sent = await db.Outgoing.AsNoTracking()
            .Where(o => o.MailboxId == mailboxId && o.Id != except && o.CreatedAt > since)
            .Select(o => o.Recipients)
            .ToListAsync(cancellationToken);
        return sent.Sum(people => people.Count);
    }

    /// <summary>What keeps a message from being sent, said while the person is still looking at it.</summary>
    private async Task<ProblemHttpResult?> CheckAsync(Guid mailboxId, MailMessage message, CancellationToken cancellationToken)
    {
        var (to, cc, bcc) = (message.Recipients.To, message.Recipients.Cc, message.Recipients.Bcc);
        if (to.Count == 0)
        {
            return Problems.Invalid("to", "Say who the message is for.");
        }

        foreach (var (field, people) in new[] { ("to", to), ("cc", cc), ("bcc", bcc) })
        {
            if (people.FirstOrDefault(person => EmailAddress.Parse(person.Address)?.ToString() != person.Address) is { } wrong)
            {
                return Problems.Invalid(field, $"{wrong.Address} is not an email address.");
            }
        }

        if (Everybody(message).Select(p => p.Address).Distinct().Count() > MaxRecipients)
        {
            return Problems.Invalid("to", $"A message can go to {MaxRecipients} people at most.");
        }

        // It may have been taken from them since the draft was written.
        if (await identities.FindAsync(mailboxId, message.FromAddress, cancellationToken) is null)
        {
            return Identities.NotYours();
        }

        var everybodyHere = true;
        foreach (var address in Everybody(message).Select(p => p.Address))
        {
            if (await LivesHereAsync(address, cancellationToken))
            {
                continue;
            }

            everybodyHere = false;
            var domain = DomainOf(address);
            if (await db.Domains.AnyAsync(d => d.Name == domain && d.Receiving == ReceivingStates.Ready, cancellationToken))
            {
                return Problems.Invalid("to", $"Nobody here has the address {address}.");
            }
        }

        return everybodyHere || await accounts.ForAsync(DomainOf(message.FromAddress), mustBeReady: true, cancellationToken) is not null
            ? null
            : Problems.Of(
                Problems.SendingNotSetUp,
                $"The server cannot send from {DomainOf(message.FromAddress)} to other servers yet. An admin has to finish setting that up.");
    }

    private async Task<bool> LivesHereAsync(string address, CancellationToken cancellationToken) =>
        EmailAddress.Parse(address) is { } parsed && (await addresses.ResolveAsync(parsed, cancellationToken)).Count > 0;

    /// <summary>The message, if it is still due. From here on it cannot be taken back.</summary>
    private async Task<(OutgoingMail Mail, MailMessage Message)?> ClaimAsync(Guid id, CancellationToken cancellationToken)
    {
        if (await db.Outgoing.AsNoTracking().SingleOrDefaultAsync(o => o.Id == id, cancellationToken) is not { } known)
        {
            return null;
        }

        return await writer.ChangeAsync<(OutgoingMail, MailMessage)?>(known.MailboxId, async mailbox =>
        {
            var mail = await db.Outgoing.SingleOrDefaultAsync(o => o.Id == id, cancellationToken);
            if (mail?.DueAt is not { } due || due > writer.Now)
            {
                return null;
            }

            if (await db.Messages.SingleOrDefaultAsync(m => m.MailboxId == mail.MailboxId && m.Id == id, cancellationToken) is not { } message)
            {
                mail.DueAt = null;
                return null;
            }

            mail.FirstTriedAt ??= writer.Now;
            mail.Tries++;
            if (message.SendState == SendStates.Scheduled)
            {
                (message.SendState, message.SendAt) = (SendStates.Sending, null);
                message.Revision = mailbox.Revision;
            }

            return (mail, message);
        }, cancellationToken);
    }

    private async Task SendOutAsync(OutgoingMail mail, MailMessage row, CancellationToken cancellationToken)
    {
        if (mail.ProviderMessageId is { } taken)
        {
            // The server stopped after the provider took it and before it was put into Sent.
            await FinishAsync(mail, row, new SentByProvider(taken, null), cancellationToken);
            return;
        }

        if (await MakeAsync(mail, cancellationToken) is not { } message)
        {
            return;
        }

        var here = true;
        foreach (var person in message.Everybody)
        {
            here &= await LivesHereAsync(person.Address, cancellationToken);
        }

        // Once a provider may have had it, it is for that provider alone to say.
        if (here && mail.HandedAt is null)
        {
            var raw = message.ToMime();
            await FinishAsync(mail, row, null, cancellationToken, raw, await DeliverHereAsync(raw, mail, cancellationToken));
            return;
        }

        var domain = DomainOf(message.From.Address);
        if (await accounts.ForAsync(domain, mustBeReady: false, cancellationToken) is not var (account, provider))
        {
            await FailAsync(mail.Id, $"Nothing sends for {domain} any more. An admin has to set that up.", isUnsure: mail.HandedAt is not null, cancellationToken);
            return;
        }

        var earlier = mail.HandedAt;
        if (earlier is { } handed && (account.Id != mail.ProviderId || writer.Now - handed >= (long)provider.SafeToRepeat.TotalMilliseconds))
        {
            await FailAsync(mail.Id, UnsureWords(provider), isUnsure: true, cancellationToken);
            return;
        }

        await SetAsync(mail.Id, o => (o.HandedAt, o.ProviderId) = (earlier ?? writer.Now, account.Id), cancellationToken);
        SentByProvider sent;
        try
        {
            sent = await provider.SendAsync(message, mail.SendId, cancellationToken);
        }
        catch (ProviderException error)
        {
            await accounts.NoteAsync(account.Id, error, cancellationToken);
            await NotTakenAsync(mail.Id, provider, error, earlier, cancellationToken);
            return;
        }

        await SetAsync(mail.Id, o => o.ProviderMessageId = sent.Id, cancellationToken);
        await accounts.NoteAsync(account.Id, null, cancellationToken);
        await FinishAsync(mail, row, sent, cancellationToken);
    }

    /// <param name="earlier">When an earlier try was handed over without an answer.</param>
    private async Task NotTakenAsync(Guid id, IMailProvider provider, ProviderException error, long? earlier, CancellationToken cancellationToken)
    {
        switch (error.Fault)
        {
            case ProviderFault.Unclear when provider.SafeToRepeat == TimeSpan.Zero:
                await FailAsync(id, UnsureWords(provider), isUnsure: true, cancellationToken);
                break;
            case ProviderFault.Unclear:
                await PostponeAsync(id, error.Message, error.RetryAfter, cancellationToken);
                break;
            case ProviderFault.Passing or ProviderFault.BadKey:
                // It was not taken this time. An earlier time may still be open.
                await SetAsync(id, o => o.HandedAt = earlier, cancellationToken);
                await PostponeAsync(id, error.Message, error.RetryAfter, cancellationToken);
                break;
            default:
                await FailAsync(id, error.Message, isUnsure: false, cancellationToken);
                break;
        }
    }

    private static string UnsureWords(IMailProvider provider) =>
        $"This message may have gone out: {provider.Name} did not answer. Ask whether it came before you send it again.";

    private async Task<OutgoingMessage?> MakeAsync(OutgoingMail mail, CancellationToken cancellationToken)
    {
        var date = DateTimeOffset.FromUnixTimeMilliseconds(mail.FirstTriedAt ?? writer.Now);
        if (await drafts.LoadAsync(mail.MailboxId, mail.Id, mail.HeaderId, date, cancellationToken) is { } draft)
        {
            return OutgoingMessage.Make(draft, await reader.WriteAsync(draft.Html, draft.Id, cancellationToken));
        }

        await SetAsync(mail.Id, o => o.DueAt = null, cancellationToken);
        return null;
    }

    private async Task<IReadOnlyList<RecipientState>> DeliverHereAsync(byte[] raw, OutgoingMail mail, CancellationToken cancellationToken)
    {
        var late = writer.Now - (mail.FirstTriedAt ?? writer.Now) > (long)_giveUpAfter.TotalMilliseconds;
        var after = new List<RecipientState>();
        foreach (var recipient in mail.Recipients)
        {
            if (recipient.State != RecipientStates.Waiting)
            {
                after.Add(recipient);
                continue;
            }

            var result = await deliverer.DeliverAsync(new MemoryStream(raw, writable: false), recipient.Address, cancellationToken, fromHere: true);
            after.Add(result switch
            {
                DeliveryResult.Delivered or DeliveryResult.Spam or DeliveryResult.Duplicate => new(recipient.Address, RecipientStates.Delivered, null, writer.Now),
                DeliveryResult.Full when !late => recipient with { Detail = "The mailbox is full. It is tried again for two days." },
                DeliveryResult.Full => new(recipient.Address, RecipientStates.Bounced, "The mailbox stayed full.", writer.Now),
                DeliveryResult.TooLarge => new(recipient.Address, RecipientStates.Bounced, "The message is too large.", writer.Now),
                _ => new(recipient.Address, RecipientStates.Bounced, "Nobody here has this address.", writer.Now),
            });
        }

        return after;
    }

    /// <summary>Tries again for people whose mailbox was full, after everybody else has the message.</summary>
    private async Task DeliverRestAsync(OutgoingMail mail, MailMessage message, CancellationToken cancellationToken)
    {
        using var raw = new MemoryStream();
        await using (var stored = await files.OpenAsync(message.RawObject, cancellationToken)
            ?? throw new ObjectStoreUnavailableException("A sent message is not in the store."))
        {
            await stored.CopyToAsync(raw, cancellationToken);
        }

        var recipients = await DeliverHereAsync(raw.ToArray(), mail, cancellationToken);
        await ChangeAsync(mail, (known, row) => Settle(known, row, recipients), cancellationToken);
    }

    private void Settle(OutgoingMail mail, MailMessage message, IReadOnlyList<RecipientState> recipients)
    {
        var bounced = recipients.FirstOrDefault(r => r.State == RecipientStates.Bounced);
        mail.Recipients = recipients;
        mail.DueAt = mail.ProviderId is null && recipients.Any(r => r.State == RecipientStates.Waiting) ? writer.Now + PauseAfter(mail.Tries) : null;
        message.SendState = bounced is null ? SendStates.Sent : SendStates.Bounced;
        message.SendProblem = bounced is null ? null : $"{bounced.Address} did not get it. {bounced.Detail}".Trim();
    }

    /// <summary>Puts a message that is out into Sent, exactly as it went, and drops the draft.</summary>
    private async Task FinishAsync(
        OutgoingMail mail,
        MailMessage row,
        SentByProvider? sent,
        CancellationToken cancellationToken,
        byte[]? raw = null,
        IReadOnlyList<RecipientState>? recipients = null)
    {
        raw ??= (await MakeAsync(mail, cancellationToken))?.ToMime();
        if (raw is null)
        {
            return;
        }

        var message = MessageReader.Read(new MemoryStream(raw, writable: false)) with { Bcc = row.Recipients.Bcc };
        var rawObject = await files.SaveAsync(raw, cancellationToken);
        var bodyObject = await files.SaveAsync(JsonSerializer.SerializeToUtf8Bytes(new StoredBody(message.Text, message.Html)), cancellationToken);
        var unused = await writer.ChangeAsync<IReadOnlyList<string>>(mail.MailboxId, async mailbox =>
        {
            var known = await db.Outgoing.SingleAsync(o => o.Id == mail.Id, cancellationToken);
            var old = await db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.MailboxId == mail.MailboxId && m.Id == mail.Id, cancellationToken);
            var draft = await db.Drafts.AsNoTracking().SingleOrDefaultAsync(d => d.Id == mail.Id, cancellationToken);
            if (old is null || draft is null)
            {
                return [rawObject, bodyObject];
            }

            var folder = await db.Folders.SingleAsync(f => f.MailboxId == mail.MailboxId && f.Kind == FolderKinds.Sent, cancellationToken);
            var other = sent?.HeaderId is { } id && id != mail.HeaderId ? id : null;
            var gone = SendingMapper.ToRow(
                new WrittenMessage(mail.Id, message, SendStates.Sent, rawObject, bodyObject, raw.Length, other),
                mail.MailboxId, folder.Id, old.ThreadId, mailbox.Revision, old.IsStarred, writer.Now, writer.Now);
            (known.ProviderMessageId, known.HandedAt) = (sent?.Id, null);
            Settle(known, gone, recipients ??
            [
                .. known.Recipients.Select(r => r.State == RecipientStates.Waiting ? r with { State = RecipientStates.Sent, At = writer.Now } : r),
            ]);
            await log.NoteOutgoingAsync(known, gone, cancellationToken);
            await writer.ReplaceAsync(mailbox, old, gone, message, cancellationToken);
            await db.Drafts.Where(d => d.Id == mail.Id).ExecuteDeleteAsync(cancellationToken);
            if (draft is { AnswersId: { } answers, IsForward: false })
            {
                await db.Messages.Where(m => m.MailboxId == mail.MailboxId && m.Id == answers)
                    .ExecuteUpdateAsync(set => set.SetProperty(m => m.IsAnswered, true).SetProperty(m => m.Revision, mailbox.Revision), cancellationToken);
            }

            return [old.BodyObject, .. draft.Files.Select(file => file.Object)];
        }, cancellationToken);
        await drafts.ForgetAsync(unused, cancellationToken);
    }

    /// <summary>The message stays in Drafts, with the reason.</summary>
    private async Task FailAsync(Guid id, string problem, bool isUnsure, CancellationToken cancellationToken) =>
        await ChangeAsync(await db.Outgoing.AsNoTracking().SingleAsync(o => o.Id == id, cancellationToken), (known, message) =>
        {
            known.DueAt = null;
            known.HandedAt = isUnsure ? known.HandedAt : null;
            (message.SendState, message.SendAt, message.SendProblem) = (SendStates.Failed, null, problem);
        }, cancellationToken);

    private async Task PostponeAsync(Guid id, string problem, TimeSpan? wanted, CancellationToken cancellationToken)
    {
        var mail = await db.Outgoing.AsNoTracking().SingleAsync(o => o.Id == id, cancellationToken);
        if (mail is { HandedAt: null, ProviderMessageId: null } && writer.Now - mail.FirstTriedAt > (long)_giveUpAfter.TotalMilliseconds)
        {
            await FailAsync(id, $"It was tried for two days. {problem}", isUnsure: false, cancellationToken);
            return;
        }

        await ChangeAsync(mail, (known, message) =>
        {
            known.DueAt = writer.Now + Math.Max(PauseAfter(known.Tries), (long)(wanted?.TotalMilliseconds ?? 0));
            message.SendProblem = message.SendState == SendStates.Sending ? problem : message.SendProblem;
        }, cancellationToken);
    }

    private static long PauseAfter(int tries) => (long)_pauses[Math.Clamp(tries - 1, 0, _pauses.Length - 1)].TotalMilliseconds;

    private Task<bool> ChangeAsync(OutgoingMail mail, Action<OutgoingMail, MailMessage> change, CancellationToken cancellationToken) =>
        writer.ChangeAsync(mail.MailboxId, async mailbox =>
        {
            var known = await db.Outgoing.SingleAsync(o => o.Id == mail.Id, cancellationToken);
            if (await db.Messages.SingleOrDefaultAsync(m => m.MailboxId == mail.MailboxId && m.Id == mail.Id, cancellationToken) is { } message)
            {
                change(known, message);
                message.Revision = mailbox.Revision;
                await log.NoteOutgoingAsync(known, message, cancellationToken);
            }

            return true;
        }, cancellationToken);

    /// <summary>For what no client shows.</summary>
    private async Task SetAsync(Guid id, Action<OutgoingMail> change, CancellationToken cancellationToken)
    {
        db.ChangeTracker.Clear();
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        change(await db.Outgoing.SingleAsync(o => o.Id == id, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        db.ChangeTracker.Clear();
    }

    private async Task NoteAsync(OutgoingMail mail, ProviderEvent heard, CancellationToken cancellationToken)
    {
        var address = heard.Address?.Trim().ToLowerInvariant() ?? (mail.Recipients.Count == 1 ? mail.Recipients[0].Address : null);
        await ChangeAsync(mail, (known, message) =>
        {
            var recipients = known.Recipients
                .Select(r => r.Address == address && RankOf(heard.State) > RankOf(r.State) ? new RecipientState(r.Address, heard.State, heard.Detail, writer.Now) : r)
                .ToList();
            if (message.SendState is not (SendStates.Sent or SendStates.Bounced))
            {
                // It overtook the answer to our own request, or the draft was changed since.
                known.Recipients = recipients;
                return;
            }

            var problem = message.SendProblem;
            Settle(known, message, recipients);
            message.OtherHeaderId ??= heard.HeaderId is { } id && id != known.HeaderId ? id : null;
            if (message.SendProblem is null && (problem is not null || (address is null && heard.State == RecipientStates.Bounced)))
            {
                // One of several did not get it, and nobody says who.
                (message.SendState, message.SendProblem) = (SendStates.Bounced, problem ?? $"Somebody did not get it. {heard.Detail}".Trim());
            }
        }, cancellationToken);
    }

    private static int RankOf(string state) => state switch
    {
        RecipientStates.Waiting => 0,
        RecipientStates.Sent => 1,
        RecipientStates.Delayed => 2,
        RecipientStates.Delivered => 3,
        RecipientStates.Bounced => 4,
        RecipientStates.Complained => 5,
        _ => -1,
    };

    [LoggerMessage(Level = LogLevel.Warning, Message = "Message {Id} could not be sent this time. It is tried again.")]
    private static partial void LogFailed(ILogger logger, Exception error, Guid id);
}
