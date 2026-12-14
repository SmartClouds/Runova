using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;

namespace Runova.Mail.Api;

/// <summary>Which conversations a list shows. Every part that is set narrows it.</summary>
internal sealed record ThreadFilter(Guid? FolderId, Guid? LabelId, bool UnreadOnly, bool StarredOnly, SearchQuery? Search);

/// <summary>Reads one mailbox. Every query starts at its id, so nothing of another one can come out.</summary>
internal sealed class MailReading(MailDbContext db)
{
    private const int MaxContacts = 8;

    /// <summary>How far back people are looked for.</summary>
    private const int ContactsFrom = 500;

    public async Task<MailboxDto> MailboxAsync(Guid mailboxId, CancellationToken cancellationToken)
    {
        var mailbox = await db.Mailboxes.AsNoTracking().SingleAsync(m => m.Id == mailboxId, cancellationToken);
        return new MailboxDto(
            mailbox.Revision,
            mailbox.UsedBytes,
            mailbox.QuotaBytes ?? Deliverer.DefaultQuotaBytes,
            await FoldersAsync(mailboxId, since: 0, cancellationToken),
            await LabelsAsync(mailboxId, since: 0, cancellationToken));
    }

    public async Task<IReadOnlyList<FolderDto>> FoldersAsync(Guid mailboxId, long since, CancellationToken cancellationToken)
    {
        var folders = await db.Folders.AsNoTracking()
            .Where(f => f.MailboxId == mailboxId && f.Revision > since)
            .OrderBy(f => f.Position)
            .ToListAsync(cancellationToken);
        var counts = await db.Messages.AsNoTracking()
            .Where(m => m.MailboxId == mailboxId)
            .GroupBy(m => m.FolderId)
            .Select(g => new { g.Key, Total = g.Count(), Unread = g.Count(m => !m.IsRead) })
            .ToDictionaryAsync(c => c.Key, cancellationToken);
        return [.. folders.Select(f => counts.TryGetValue(f.Id, out var count)
            ? MailMapper.ToDto(f, count.Total, count.Unread)
            : MailMapper.ToDto(f, 0, 0))];
    }

    public async Task<IReadOnlyList<LabelDto>> LabelsAsync(Guid mailboxId, long since, CancellationToken cancellationToken) =>
        [.. (await db.Labels.AsNoTracking()
            .Where(l => l.MailboxId == mailboxId && l.Revision > since)
            .OrderBy(l => l.Name)
            .ToListAsync(cancellationToken)).Select(MailMapper.ToDto)];

    /// <summary>
    /// Conversations by their newest matching message. The page goes by the order messages were stored
    /// in, which only grows, so mail that comes in while somebody scrolls never shifts a page.
    /// </summary>
    public async Task<ThreadPageDto> ThreadsAsync(Guid mailboxId, ThreadFilter filter, long? before, int limit, CancellationToken cancellationToken)
    {
        if (await MatchingAsync(mailboxId, filter, cancellationToken) is not var (matching, hidden))
        {
            return new ThreadPageDto([], null);
        }

        var threads = await matching
            .GroupBy(m => m.ThreadId)
            .Select(g => new { Id = g.Key, Newest = g.Max(m => m.Seq) })
            .Where(t => before == null || t.Newest < before)
            .OrderByDescending(t => t.Newest)
            .Take(limit + 1)
            .ToListAsync(cancellationToken);
        var page = threads.Take(limit).ToList();
        var ids = page.Select(t => t.Id).ToList();

        // The whole conversation, and not only what matched, apart from what is in spam or trash.
        var messages = await db.Messages.AsNoTracking()
            .Where(m => m.MailboxId == mailboxId && ids.Contains(m.ThreadId) && !hidden.Contains(m.FolderId))
            .OrderBy(m => m.Seq)
            .ToListAsync(cancellationToken);
        var labels = await LabelsOfAsync(messages, cancellationToken);
        var byThread = messages.ToLookup(m => m.ThreadId);
        return new ThreadPageDto(
            [.. page.Select(t => ToThread(t.Id, [.. byThread[t.Id]], labels))],
            threads.Count > limit ? page[^1].Newest.ToString(CultureInfo.InvariantCulture) : null);
    }

    /// <summary>Every message of a conversation, oldest first, or none when there is no such one.</summary>
    public async Task<IReadOnlyList<MessageSummaryDto>> ThreadAsync(Guid mailboxId, Guid threadId, CancellationToken cancellationToken) =>
        await SummariesAsync(
            await db.Messages.AsNoTracking().Where(m => m.MailboxId == mailboxId && m.ThreadId == threadId).OrderBy(m => m.Seq).ToListAsync(cancellationToken),
            cancellationToken);

    /// <summary>
    /// Who somebody may mean: first the people they wrote to, then the ones who wrote to them, newest
    /// first. Nobody from spam or the trash.
    /// </summary>
    public async Task<IReadOnlyList<Person>> ContactsAsync(Guid mailboxId, string words, CancellationToken cancellationToken)
    {
        var text = words.Trim();
        var away = await db.Folders.AsNoTracking()
            .Where(f => f.MailboxId == mailboxId && (f.Kind == FolderKinds.Spam || f.Kind == FolderKinds.Trash))
            .Select(f => f.Id)
            .ToListAsync(cancellationToken);
        var messages = db.Messages.AsNoTracking().Where(m => m.MailboxId == mailboxId && !away.Contains(m.FolderId));
        var written = await messages
            .Where(m => m.SendState == SendStates.Sent)
            .OrderByDescending(m => m.Seq)
            .Take(ContactsFrom)
            .Select(m => m.Recipients)
            .ToListAsync(cancellationToken);
        var pattern = LikePattern.Containing(text);
        var heard = await messages
            .Where(m => m.SendState == null
                && (EF.Functions.Like(m.FromAddress, pattern, LikePattern.Escape) || EF.Functions.Like(m.FromName!, pattern, LikePattern.Escape)))
            .OrderByDescending(m => m.Seq)
            .Take(ContactsFrom)
            .Select(m => new { m.FromName, m.FromAddress })
            .ToListAsync(cancellationToken);
        return
        [
            .. written.SelectMany(r => r.To.Concat(r.Cc).Concat(r.Bcc))
                .Where(p => p.Address.Contains(text, StringComparison.OrdinalIgnoreCase) || p.Name?.Contains(text, StringComparison.OrdinalIgnoreCase) == true)
                .Concat(heard.Select(h => new Person(h.FromName, h.FromAddress)))
                // The same person with a name is worth more than without.
                .GroupBy(p => p.Address, StringComparer.OrdinalIgnoreCase)
                .Take(MaxContacts)
                .Select(g => g.FirstOrDefault(p => p.Name is not null) ?? g.First()),
        ];
    }

    public Task<MailMessage?> FindAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == id, cancellationToken);

    /// <summary>What became of a message written here, for each person it was for.</summary>
    public async Task<IReadOnlyList<DeliveryDto>> DeliveriesAsync(Guid id, CancellationToken cancellationToken) =>
        await db.Outgoing.AsNoTracking().Where(o => o.Id == id).Select(o => o.Recipients).SingleOrDefaultAsync(cancellationToken) is { } recipients
            ? [.. recipients.Select(MailMapper.ToDto)]
            : [];

    public async Task<IReadOnlyList<MessageSummaryDto>> SummariesAsync(IReadOnlyList<MailMessage> messages, CancellationToken cancellationToken)
    {
        var labels = await LabelsOfAsync(messages, cancellationToken);
        return [.. messages.Select(m => MailMapper.ToSummary(m, [.. labels[m.Seq]]))];
    }

    private async Task<ILookup<long, Guid>> LabelsOfAsync(IReadOnlyList<MailMessage> messages, CancellationToken cancellationToken)
    {
        var seqs = messages.Select(m => m.Seq).ToList();
        return (await db.MessageLabels.AsNoTracking().Where(l => seqs.Contains(l.MessageSeq)).OrderBy(l => l.LabelId).ToListAsync(cancellationToken))
            .ToLookup(l => l.MessageSeq, l => l.LabelId);
    }

    private static ThreadDto ToThread(Guid id, MailMessage[] messages, ILookup<long, Guid> labels)
    {
        // What somebody is still writing is not the latest news of a conversation.
        var newest = messages.LastOrDefault(m => !IsWaiting(m)) ?? messages[^1];
        return new ThreadDto(
            id,
            newest.Subject,
            newest.Snippet,
            [.. messages.Select(m => new Person(m.FromName, m.FromAddress)).DistinctBy(p => p.Address)],
            newest.Recipients.To,
            messages.Length,
            messages.Count(m => !m.IsRead),
            newest.ReceivedAt,
            messages.Any(m => m.IsStarred),
            messages.Any(m => m.HasFiles),
            messages.LastOrDefault(IsWaiting)?.SendState,
            [.. messages.SelectMany(m => labels[m.Seq]).Distinct()]);
    }

    private static bool IsWaiting(MailMessage message) => message.SendState is not (null or SendStates.Sent or SendStates.Bounced);

    /// <summary>
    /// The messages a filter means, and the folders whose messages stay out of sight: spam and trash,
    /// unless the filter is for one of them. Null when it names something that is not there.
    /// </summary>
    private async Task<(IQueryable<MailMessage> Messages, List<Guid> Hidden)?> MatchingAsync(
        Guid mailboxId, ThreadFilter filter, CancellationToken cancellationToken)
    {
        var search = filter.Search;
        if (search is { FindsNothing: true })
        {
            return null;
        }

        var folders = await db.Folders.AsNoTracking().Where(f => f.MailboxId == mailboxId).ToListAsync(cancellationToken);
        var wanted = new List<Guid>();
        if (filter.FolderId is { } folderId)
        {
            wanted.Add(folderId);
        }

        if (search?.Folder is { } folderName)
        {
            if (folders.FirstOrDefault(f => string.Equals(f.Name, folderName, StringComparison.OrdinalIgnoreCase)) is not { } named)
            {
                return null;
            }

            wanted.Add(named.Id);
        }

        var messages = db.Messages.AsNoTracking().Where(m => m.MailboxId == mailboxId);
        foreach (var id in wanted)
        {
            messages = messages.Where(m => m.FolderId == id);
        }

        var away = folders.Where(f => f.Kind is FolderKinds.Spam or FolderKinds.Trash).Select(f => f.Id).ToList();
        // Looking into the trash shows what is in the trash, and not the rest of the conversation.
        var hidden = away.Any(wanted.Contains) ? folders.Select(f => f.Id).Except(wanted).ToList() : away;
        messages = messages.Where(m => !hidden.Contains(m.FolderId));

        if (filter.LabelId is { } labelId)
        {
            messages = messages.Where(m => db.MessageLabels.Any(l => l.MessageSeq == m.Seq && l.LabelId == labelId));
        }

        if (search?.Label is { } labelName)
        {
            var labels = await db.Labels.AsNoTracking().Where(l => l.MailboxId == mailboxId).ToListAsync(cancellationToken);
            if (labels.FirstOrDefault(l => string.Equals(l.Name, labelName, StringComparison.OrdinalIgnoreCase)) is not { } label)
            {
                return null;
            }

            messages = messages.Where(m => db.MessageLabels.Any(l => l.MessageSeq == m.Seq && l.LabelId == label.Id));
        }

        if (filter.UnreadOnly)
        {
            messages = messages.Where(m => !m.IsRead);
        }

        if (filter.StarredOnly || search is { Starred: true })
        {
            messages = messages.Where(m => m.IsStarred);
        }

        if (search is not null)
        {
            messages = Narrow(messages, search);
        }

        return (messages, hidden);
    }

    private IQueryable<MailMessage> Narrow(IQueryable<MailMessage> messages, SearchQuery search)
    {
        if (search.Match is { } match)
        {
            var found = SearchIndex.Find(db, match);
            messages = messages.Where(m => found.Contains(m.Seq));
        }

        if (search.Read is { } read)
        {
            messages = messages.Where(m => m.IsRead == read);
        }

        if (search.HasAttachment)
        {
            messages = messages.Where(m => m.HasFiles);
        }

        if (search.After is { } after)
        {
            messages = messages.Where(m => m.ReceivedAt >= after);
        }

        if (search.Before is { } before)
        {
            messages = messages.Where(m => m.ReceivedAt < before);
        }

        return messages;
    }
}

/// <summary>
/// A place in the change feed. A client holds it as a string it does not look into: a revision once
/// it has everything, and in between also where the page ended.
/// </summary>
/// <param name="Since">The revision the client had when it started to catch up.</param>
/// <param name="Until">The mailbox's revision at that moment. What changes after it comes the next time.</param>
internal sealed record FeedPlace(long Since, long? Until, long Revision, long Seq)
{
    public static FeedPlace? Parse(string? text)
    {
        var parts = (text ?? "0").Split('.');
        var numbers = new List<long>();
        foreach (var part in parts)
        {
            if (!long.TryParse(part, NumberStyles.None, CultureInfo.InvariantCulture, out var number))
            {
                return null;
            }

            numbers.Add(number);
        }

        return numbers switch
        {
            [var since] => new FeedPlace(since, null, since, long.MaxValue),
            [var since, var until, var revision, var seq] => new FeedPlace(since, until, revision, seq),
            _ => null,
        };
    }

    public override string ToString() => Until is { } until
        ? string.Create(CultureInfo.InvariantCulture, $"{Since}.{until}.{Revision}.{Seq}")
        : Since.ToString(CultureInfo.InvariantCulture);
}

/// <summary>What changed in a mailbox since a place in its feed.</summary>
internal sealed class MailChanges(MailDbContext db, MailReading reading)
{
    /// <summary>Null when the client has to start over: it is too far behind, or ahead of this server.</summary>
    public async Task<ChangesDto?> ReadAsync(Guid mailboxId, FeedPlace place, int limit, CancellationToken cancellationToken)
    {
        // One snapshot for the whole page, so a change in the middle is either in it or after it.
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var mailbox = await db.Mailboxes.AsNoTracking().SingleAsync(m => m.Id == mailboxId, cancellationToken);
        // What a first pass has to hear about starts where it began, as there was nothing before it.
        var isFirstPass = place.Since == 0;
        var known = isFirstPass ? place.Until ?? mailbox.Revision : place.Since;
        if (known > mailbox.Revision || (place.Until ?? 0) > mailbox.Revision || known < mailbox.ForgottenBefore)
        {
            return null;
        }

        var until = place.Until ?? mailbox.Revision;
        var all = db.Messages.AsNoTracking().Where(m => m.MailboxId == mailboxId && m.Revision <= until);
        // From nothing it goes from new to old, so there is something to read after the first page.
        var messages = await (isFirstPass
                ? all.Where(m => m.Seq < place.Seq).OrderByDescending(m => m.Seq)
                : all.Where(m => m.Revision > place.Revision || (m.Revision == place.Revision && m.Seq > place.Seq))
                    .OrderBy(m => m.Revision).ThenBy(m => m.Seq))
            .Take(limit + 1)
            .ToListAsync(cancellationToken);
        var page = messages.Take(limit).ToList();
        var more = messages.Count > limit;

        // Folders and labels are few and come first, so no message names one the client has not seen.
        // What is gone is said on every page, up to now: it costs little and nothing comes back.
        var first = place.Until is null;
        return new ChangesDto(
            (more ? new FeedPlace(place.Since, until, page[^1].Revision, page[^1].Seq) : new FeedPlace(until, null, until, 0)).ToString(),
            more,
            first ? await reading.FoldersAsync(mailboxId, place.Since, cancellationToken) : [],
            first ? await reading.LabelsAsync(mailboxId, place.Since, cancellationToken) : [],
            await reading.SummariesAsync(page, cancellationToken),
            await db.Deletions.AsNoTracking()
                .Where(d => d.MailboxId == mailboxId && d.Revision > known)
                .Select(d => d.ItemId)
                .ToListAsync(cancellationToken));
    }
}
