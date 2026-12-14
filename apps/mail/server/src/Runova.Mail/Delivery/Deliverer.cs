using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Push;
using Runova.Mail.Security;
using Runova.Mail.Spam;
using Runova.Mail.Storage;

namespace Runova.Mail.Delivery;

internal enum DeliveryResult
{
    Delivered,

    /// <summary>It arrived, and everybody it is for has it in spam.</summary>
    Spam,

    /// <summary>Everybody it is for has it already. As good as delivered.</summary>
    Duplicate,

    /// <summary>Nobody here has the address, now or later.</summary>
    NoSuchAddress,
    TooLarge,

    /// <summary>A mailbox has no room. The sender tries again, and by then there may be some.</summary>
    Full,
}

/// <summary>What a message says, stored next to its raw form so opening one does not fetch its attachments.</summary>
internal sealed record StoredBody(string? Text, string? Html);

/// <summary>
/// Puts a raw message into the mailboxes of an address. The files are stored first and the rows after
/// them, so a crash leaves a file nobody points at (the daily sweep takes it) and never a message
/// nobody can open. Anything that fails is thrown, which makes the sender try again.
/// </summary>
internal sealed class Deliverer(MailDbContext db, AddressBook addresses, MailFiles files, MailboxWriter writer, HtmlReader reader, PushRunner push, TimeProvider time)
{
    /// <summary>Cloudflare takes 25 MiB. A little more leaves room for the headers it adds.</summary>
    public const int MaxMessageBytes = 26 * 1024 * 1024;

    public const long DefaultQuotaBytes = 10L * 1024 * 1024 * 1024;

    /// <summary>The same bytes again within this time are the same message handed over twice.</summary>
    private static readonly TimeSpan _duplicateWindow = TimeSpan.FromDays(7);

    /// <param name="to">The envelope's recipient: the address this copy is for, whatever the To header says.</param>
    /// <param name="fromHere">Somebody on this server wrote it, so who it is from needs no check.</param>
    public async Task<DeliveryResult> DeliverAsync(Stream raw, string to, CancellationToken cancellationToken, bool fromHere = false)
    {
        if (EmailAddress.Parse(to) is not { } address)
        {
            return DeliveryResult.NoSuchAddress;
        }

        var mailboxIds = await addresses.ResolveAsync(address, cancellationToken);
        if (mailboxIds.Count == 0)
        {
            return DeliveryResult.NoSuchAddress;
        }

        if (await ReadAsync(raw, cancellationToken) is not { } content)
        {
            return DeliveryResult.TooLarge;
        }

        var hash = SHA256.HashData(content);
        var waiting = new List<Guid>();
        var full = false;
        foreach (var mailboxId in mailboxIds)
        {
            var state = await CheckAsync(mailboxId, hash, content.Length, cancellationToken);
            full |= state is DeliveryResult.Full;
            if (state is DeliveryResult.Delivered)
            {
                waiting.Add(mailboxId);
            }
        }

        if (waiting.Count == 0)
        {
            return full ? DeliveryResult.Full : DeliveryResult.Duplicate;
        }

        var message = MessageReader.Read(new MemoryStream(content, writable: false));
        if (message.Html is { } html)
        {
            message = MessageReader.With(message, await reader.LookAsync(html, cancellationToken));
        }

        if (fromHere)
        {
            message = message with { Checks = SenderChecks.OwnServer };
        }

        var stored = await SaveAsync(content, hash, message, cancellationToken);
        var (delivered, spam) = (false, false);
        foreach (var mailboxId in waiting)
        {
            var state = await StoreAsync(mailboxId, message, stored, cancellationToken);
            delivered |= state is DeliveryResult.Delivered;
            spam |= state is DeliveryResult.Spam;
            full |= state is DeliveryResult.Full;
        }

        if (!delivered && !spam)
        {
            // Somebody else stored the same message in between, with files of its own.
            await files.DeleteAsync([stored.RawObject, stored.BodyObject], cancellationToken);
        }

        // For a group, whoever had room has it now, and will not get it twice when the sender retries.
        return full ? DeliveryResult.Full : delivered ? DeliveryResult.Delivered : spam ? DeliveryResult.Spam : DeliveryResult.Duplicate;
    }

    /// <summary>Puts a message of the server itself into one inbox, whatever the mailbox's rules, lists and room say.</summary>
    public async Task TellAsync(Guid mailboxId, byte[] content, CancellationToken cancellationToken)
    {
        var message = MessageReader.Read(new MemoryStream(content, writable: false)) with { Checks = SenderChecks.OwnServer };
        var stored = await SaveAsync(content, SHA256.HashData(content), message, cancellationToken);
        await writer.ChangeAsync(mailboxId, async mailbox =>
        {
            var inbox = await db.Folders.Where(f => f.MailboxId == mailboxId && f.Kind == FolderKinds.Inbox).Select(f => f.Id).SingleAsync(cancellationToken);
            await AddAsync(mailbox, message, stored, new SpamVerdict(false, 0, []), new Placement(inbox, null, IsRead: false, IsStarred: false), [], cancellationToken);
            return true;
        }, cancellationToken);
        push.Wake();
    }

    private async Task<StoredForm> SaveAsync(byte[] content, byte[] hash, ReadMessage message, CancellationToken cancellationToken) => new(
        hash,
        content.Length,
        await files.SaveAsync(content, cancellationToken),
        await files.SaveAsync(JsonSerializer.SerializeToUtf8Bytes(new StoredBody(message.Text, message.Html)), cancellationToken));

    private async Task AddAsync(
        Mailbox mailbox, ReadMessage message, StoredForm stored, SpamVerdict verdict, Placement placement, IReadOnlyCollection<Guid> labels, CancellationToken cancellationToken)
    {
        mailbox.UsedBytes += stored.Size;
        var thread = await Threads.FindAsync(db, mailbox.Id, message, writer.Now, mailbox.Revision, cancellationToken);
        var row = MessageMapper.ToRow(new IncomingMessage(message, verdict, stored, placement), mailbox.Id, thread, mailbox.Revision, writer.Now, writer.Now);
        await writer.AddAsync(row, message, labels, cancellationToken);
        // What a rule puts away or marks as read, and spam, is nothing to ring for.
        if (!placement.IsRead && await db.Folders.AnyAsync(f => f.Id == placement.FolderId && f.Kind == FolderKinds.Inbox, cancellationToken))
        {
            await PushRunner.NoteAsync(db, mailbox.UserId, row.Id, writer.Now, cancellationToken);
        }
    }

    /// <summary>The whole message, or null as soon as it is past the limit.</summary>
    private static async Task<byte[]?> ReadAsync(Stream raw, CancellationToken cancellationToken)
    {
        using var content = new MemoryStream();
        var buffer = new byte[64 * 1024];
        while (await raw.ReadAsync(buffer, cancellationToken) is > 0 and var read)
        {
            if (content.Length + read > MaxMessageBytes)
            {
                return null;
            }

            content.Write(buffer, 0, read);
        }

        return content.ToArray();
    }

    /// <summary><see cref="DeliveryResult.Delivered"/> when the mailbox would take it.</summary>
    private async Task<DeliveryResult> CheckAsync(Guid mailboxId, byte[] hash, long size, CancellationToken cancellationToken)
    {
        var since = time.GetUtcNow().Subtract(_duplicateWindow).ToUnixTimeMilliseconds();
        if (await db.Messages.AnyAsync(m => m.MailboxId == mailboxId && m.ContentHash == hash && m.ReceivedAt > since, cancellationToken))
        {
            return DeliveryResult.Duplicate;
        }

        var mailbox = await db.Mailboxes.AsNoTracking().SingleAsync(m => m.Id == mailboxId, cancellationToken);
        return mailbox.UsedBytes + size > (mailbox.QuotaBytes ?? DefaultQuotaBytes) ? DeliveryResult.Full : DeliveryResult.Delivered;
    }

    private async Task<DeliveryResult> StoreAsync(Guid mailboxId, ReadMessage message, StoredForm stored, CancellationToken cancellationToken)
    {
        var verdict = SpamFilter.Judge(message, await WordsAsync(mailboxId, message, cancellationToken), await ListedAsync(mailboxId, message.From, cancellationToken));

        var refused = DeliveryResult.Delivered;
        var stays = await writer.ChangeAsync<Outcome<Mailbox>>(mailboxId, async mailbox =>
        {
            // Again, now that nobody else can write: two copies may have come at the same moment.
            refused = await CheckAsync(mailboxId, stored.ContentHash, stored.Size, cancellationToken);
            if (refused is not DeliveryResult.Delivered)
            {
                return Problems.Of(Problems.Conflict, "The mailbox does not take this message.");
            }

            var (placement, labels) = await PlaceAsync(mailboxId, message, verdict, cancellationToken);
            await AddAsync(mailbox, message, stored, verdict, placement, labels, cancellationToken);
            return mailbox;
        }, cancellationToken);
        push.Wake();
        return stays.IsRefused ? refused : verdict.IsSpam ? DeliveryResult.Spam : DeliveryResult.Delivered;
    }

    private async Task<SenderList> ListedAsync(Guid mailboxId, Person from, CancellationToken cancellationToken)
    {
        var domain = from.Address[(from.Address.LastIndexOf('@') + 1)..];
        var rules = await db.SenderRules.AsNoTracking()
            .Where(r => r.MailboxId == mailboxId && (r.Sender == from.Address || r.Sender == domain))
            .ToListAsync(cancellationToken);
        // The address itself says more than its domain.
        var rule = rules.FirstOrDefault(r => r.Sender == from.Address) ?? rules.FirstOrDefault();
        return rule is null ? SenderList.None : rule.Allow ? SenderList.Allowed : SenderList.Blocked;
    }

    private async Task<WordCounts> WordsAsync(Guid mailboxId, ReadMessage message, CancellationToken cancellationToken)
    {
        var mailbox = await db.Mailboxes.AsNoTracking().SingleAsync(m => m.Id == mailboxId, cancellationToken);
        if (mailbox.LearnedSpam < SpamFilter.MinTrained || mailbox.LearnedHam < SpamFilter.MinTrained)
        {
            return WordCounts.Empty;
        }

        var words = SpamWords.Of(message).ToList();
        var counts = await db.SpamWords.AsNoTracking()
            .Where(w => w.MailboxId == mailboxId && words.Contains(w.Word))
            .ToDictionaryAsync(w => w.Word, w => (w.Spam, w.Ham), cancellationToken);
        return new WordCounts(mailbox.LearnedSpam, mailbox.LearnedHam, counts);
    }

    /// <summary>
    /// Spam goes to spam and no rule gets to see it. Anything else starts in the inbox, and each rule
    /// that matches has its say, the first one to name a folder deciding where it ends up.
    /// </summary>
    private async Task<(Placement Placement, IReadOnlyCollection<Guid> Labels)> PlaceAsync(
        Guid mailboxId, ReadMessage message, SpamVerdict verdict, CancellationToken cancellationToken)
    {
        var folders = await db.Folders.AsNoTracking()
            .Where(f => f.MailboxId == mailboxId && (f.Kind == FolderKinds.Inbox || f.Kind == FolderKinds.Spam))
            .ToDictionaryAsync(f => f.Kind, f => f.Id, cancellationToken);
        var inbox = folders[FolderKinds.Inbox];
        if (verdict.IsSpam)
        {
            return (new Placement(folders[FolderKinds.Spam], inbox, IsRead: false, IsStarred: false), []);
        }

        Guid? folder = null;
        var read = false;
        var starred = false;
        var labels = new HashSet<Guid>();
        foreach (var rule in await db.Rules.AsNoTracking().Where(r => r.MailboxId == mailboxId).OrderBy(r => r.Position).ToListAsync(cancellationToken))
        {
            if (!Matches(rule, message))
            {
                continue;
            }

            folder ??= rule.MoveToFolderId;
            read |= rule.MarkRead;
            starred |= rule.Star;
            if (rule.AddLabelId is { } label)
            {
                labels.Add(label);
            }
        }

        return (new Placement(folder ?? inbox, null, read, starred), labels);
    }

    private static bool Matches(MailRule rule, ReadMessage message)
    {
        static bool Has(string? text, string wanted) => text?.Contains(wanted, StringComparison.OrdinalIgnoreCase) == true;
        static bool Names(Person person, string wanted) => Has(person.Address, wanted) || Has(person.Name, wanted);
        var asksNothing = rule is { FromContains: null, ToContains: null, SubjectContains: null, HasAttachment: null };
        return !asksNothing
            && (rule.FromContains is not { } from || Names(message.From, from))
            && (rule.ToContains is not { } to || message.To.Concat(message.Cc).Any(person => Names(person, to)))
            && (rule.SubjectContains is not { } subject || Has(message.Subject, subject))
            && (rule.HasAttachment is not { } wants || message.Attachments.Any(file => !file.Inline) == wants);
    }
}
