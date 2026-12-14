using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Spam;
using Runova.Mail.Storage;

namespace Runova.Mail.Api;

/// <summary>Does things to messages: flags, folders, labels, spam and deleting.</summary>
internal sealed class MailActions(MailDbContext db, MailboxWriter writer, MailFiles files)
{
    public const int MaxIds = 1_000;

    /// <summary>Learning reads each message's words from the store, so a huge selection only teaches with its start.</summary>
    private const int MaxLearned = 50;

    /// <summary>On a whole conversation, these leave the messages in spam and trash where they are.</summary>
    private static readonly HashSet<string> _onMail = new(StringComparer.Ordinal)
    {
        "read", "unread", "star", "unstar", "archive", "move", "trash", "spam", "label", "unlabel",
    };

    /// <summary>And these are only about the ones in spam and trash.</summary>
    private static readonly HashSet<string> _onSpamAndTrash = new(StringComparer.Ordinal) { "notSpam", "restore", "delete" };

    public async Task<Outcome<ActionResultDto>> RunAsync(Guid mailboxId, ActionRequest request, CancellationToken cancellationToken)
    {
        if (request.Action is not { } action || !(_onMail.Contains(action) || _onSpamAndTrash.Contains(action)))
        {
            return Problems.Invalid("action", "There is no such action.");
        }

        var messageIds = request.MessageIds ?? [];
        var threadIds = request.ThreadIds ?? [];
        if (messageIds.Count + threadIds.Count is 0 or > MaxIds)
        {
            return Problems.Invalid("messageIds", $"Name between 1 and {MaxIds} messages or conversations.");
        }

        var folders = await db.Folders.AsNoTracking().Where(f => f.MailboxId == mailboxId).ToListAsync(cancellationToken);
        MailFolder? target = null;
        if (action == "move")
        {
            if (request.FolderId is null)
            {
                return Problems.Invalid("folderId", "Name the folder to move to.");
            }

            target = folders.SingleOrDefault(f => f.Id == request.FolderId);
            switch (target?.Kind)
            {
                case null:
                    return Problems.Of(Problems.NotFound, "That folder is not there.");
                case FolderKinds.Drafts or FolderKinds.Sent:
                    return Problems.Of(Problems.Conflict, "Only the server puts mail into Drafts and Sent.");
                // Dragging something onto Spam or Trash means the same as pressing the button.
                case FolderKinds.Spam:
                    action = "spam";
                    break;
                case FolderKinds.Trash:
                    action = "trash";
                    break;
            }
        }

        if (action is "label" or "unlabel")
        {
            if (request.LabelId is null)
            {
                return Problems.Invalid("labelId", "Name the label.");
            }

            if (!await db.Labels.AnyAsync(l => l.Id == request.LabelId && l.MailboxId == mailboxId, cancellationToken))
            {
                return Problems.Of(Problems.NotFound, "That label is not there.");
            }
        }

        var away = folders.Where(f => f.Kind is FolderKinds.Spam or FolderKinds.Trash).Select(f => f.Id).ToList();
        var inThreads = _onSpamAndTrash.Contains(action);
        // Sorting a conversation away is about what came in. Only the trash takes the answers too.
        var stays = action is "archive" or "move" or "spam" ? folders.Single(f => f.Kind == FolderKinds.Sent).Id : Guid.Empty;
        var selected = db.Messages.Where(m => m.MailboxId == mailboxId
            && (messageIds.Contains(m.Id)
                || (threadIds.Contains(m.ThreadId)
                    && (request.InFolderId == null
                        ? away.Contains(m.FolderId) == inThreads && m.FolderId != stays
                        : m.FolderId == request.InFolderId))));
        if (!await selected.AnyAsync(cancellationToken))
        {
            return new ActionResultDto(0, []);
        }

        var lessons = action is "spam" or "notSpam" ? await ReadWordsAsync(selected, action == "spam", cancellationToken) : [];
        return await writer.ChangeAsync<Outcome<ActionResultDto>>(mailboxId, async mailbox =>
        {
            var messages = await selected.ToListAsync(cancellationToken);
            var before = messages.ToDictionary(m => m.Id, m => m.FolderId);
            var changed = action switch
            {
                "read" or "unread" => Flag(messages, m => m.IsRead, (m, on) => m.IsRead = on, action == "read"),
                "star" or "unstar" => Flag(messages, m => m.IsStarred, (m, on) => m.IsStarred = on, action == "star"),
                "label" or "unlabel" => await LabelAsync(messages, request.LabelId!.Value, action == "label", cancellationToken),
                "delete" => await DeleteAsync(mailbox, [.. messages.Where(m => away.Contains(m.FolderId))], cancellationToken),
                _ => Move(messages, folders, action, target),
            };
            if (action is "trash")
            {
                // Thrown away while it waited to go, so it does not go.
                var stopped = changed.Where(m => m.SendState == SendStates.Draft).Select(m => m.Id).ToList();
                await db.Outgoing.Where(o => stopped.Contains(o.Id)).ExecuteDeleteAsync(cancellationToken);
            }

            foreach (var message in changed)
            {
                message.Revision = mailbox.Revision;
            }

            await LearnAsync(mailbox, messages, lessons, action == "spam", cancellationToken);
            return new ActionResultDto(changed.Count, [.. changed.Select(m => new ChangedMessageDto(m.Id, before[m.Id]))]);
        }, cancellationToken);
    }

    /// <summary>Deletes everything in spam or trash.</summary>
    public async Task<Outcome<ActionResultDto>> EmptyAsync(Guid mailboxId, Guid folderId, CancellationToken cancellationToken)
    {
        var folder = await db.Folders.AsNoTracking().SingleOrDefaultAsync(f => f.Id == folderId && f.MailboxId == mailboxId, cancellationToken);
        if (folder is null)
        {
            return Problems.Of(Problems.NotFound, "That folder is not there.");
        }

        if (folder.Kind is not (FolderKinds.Spam or FolderKinds.Trash))
        {
            return Problems.Of(Problems.Conflict, "Only Spam and Trash can be emptied.");
        }

        return await writer.ChangeAsync<Outcome<ActionResultDto>>(mailboxId, async mailbox =>
        {
            var messages = await db.Messages.AsNoTracking().Where(m => m.FolderId == folderId).ToListAsync(cancellationToken);
            await writer.DeleteAsync(mailbox, messages, cancellationToken);
            return new ActionResultDto(messages.Count, []);
        }, cancellationToken);
    }

    private static List<MailMessage> Flag(List<MailMessage> messages, Func<MailMessage, bool> get, Action<MailMessage, bool> set, bool on)
    {
        var changed = messages.Where(m => get(m) != on).ToList();
        changed.ForEach(m => set(m, on));
        return changed;
    }

    private List<MailMessage> Move(List<MailMessage> messages, List<MailFolder> folders, string action, MailFolder? target)
    {
        var kinds = folders.ToDictionary(f => f.Id, f => f.Kind);
        Guid Of(string kind) => folders.Single(f => f.Kind == kind).Id;
        var changed = new List<MailMessage>();
        foreach (var message in messages)
        {
            var from = kinds[message.FolderId];
            var isAway = from is FolderKinds.Spam or FolderKinds.Trash;
            // A draft can be thrown away and got back, and is nowhere else.
            if (from == FolderKinds.Drafts && (action != "trash" || message.SendState == SendStates.Sending))
            {
                continue;
            }

            if (message.SendState == SendStates.Scheduled)
            {
                (message.SendState, message.SendAt) = (SendStates.Draft, null);
            }

            var to = action switch
            {
                "archive" => Of(FolderKinds.Archive),
                "trash" => Of(FolderKinds.Trash),
                "spam" => Of(FolderKinds.Spam),
                "move" => target!.Id,
                // Not spam, or back from the trash: where it was, if that is still there.
                _ when !isAway => message.FolderId,
                _ => message.PreviousFolderId is { } previous && kinds.GetValueOrDefault(previous) is not (null or FolderKinds.Spam or FolderKinds.Trash)
                    ? previous
                    : Of(FolderKinds.Inbox),
            };
            if (to == message.FolderId)
            {
                continue;
            }

            var goesAway = kinds[to] is FolderKinds.Spam or FolderKinds.Trash;
            message.PreviousFolderId = !goesAway ? null : isAway ? message.PreviousFolderId : message.FolderId;
            message.FolderId = to;
            message.MovedAt = writer.Now;
            changed.Add(message);
        }

        return changed;
    }

    private async Task<List<MailMessage>> LabelAsync(List<MailMessage> messages, Guid labelId, bool on, CancellationToken cancellationToken)
    {
        var seqs = messages.Select(m => m.Seq).ToList();
        var links = await db.MessageLabels.Where(l => l.LabelId == labelId && seqs.Contains(l.MessageSeq)).ToListAsync(cancellationToken);
        var have = links.Select(l => l.MessageSeq).ToHashSet();
        if (on)
        {
            var changed = messages.Where(m => !have.Contains(m.Seq)).ToList();
            db.MessageLabels.AddRange(changed.Select(m => new MessageLabel { MessageSeq = m.Seq, LabelId = labelId }));
            return changed;
        }

        db.MessageLabels.RemoveRange(links);
        return [.. messages.Where(m => have.Contains(m.Seq))];
    }

    private async Task<List<MailMessage>> DeleteAsync(Mailbox mailbox, List<MailMessage> messages, CancellationToken cancellationToken)
    {
        await writer.DeleteAsync(mailbox, messages, cancellationToken);
        foreach (var message in messages)
        {
            db.Entry(message).State = EntityState.Detached;
        }

        return messages;
    }

    /// <summary>
    /// The words of the messages that still have something to teach. Read before the change begins, so
    /// the store is not waited for while nobody else can write. Without the store nothing is learned,
    /// and the message still goes where the person wants it.
    /// </summary>
    private async Task<Dictionary<long, IReadOnlySet<long>>> ReadWordsAsync(IQueryable<MailMessage> selected, bool spam, CancellationToken cancellationToken)
    {
        var words = new Dictionary<long, IReadOnlySet<long>>();
        var rows = await selected.AsNoTracking()
            .Where(m => m.LearnedAsSpam != spam)
            .OrderBy(m => m.Seq)
            .Take(MaxLearned)
            .Select(m => new { m.Seq, m.Subject, m.BodyObject })
            .ToListAsync(cancellationToken);
        try
        {
            foreach (var row in rows)
            {
                await using var stored = await files.OpenAsync(row.BodyObject, cancellationToken);
                var body = stored is null ? null : await JsonSerializer.DeserializeAsync<StoredBody>(stored, cancellationToken: cancellationToken);
                words[row.Seq] = SpamWords.Of(row.Subject, body?.Text);
            }
        }
        catch (Exception error) when (error is ObjectStoreUnavailableException or ObjectDamagedException)
        {
            return [];
        }

        return words;
    }

    private async Task LearnAsync(
        Mailbox mailbox, List<MailMessage> messages, Dictionary<long, IReadOnlySet<long>> lessons, bool spam, CancellationToken cancellationToken)
    {
        if (lessons.Count == 0)
        {
            return;
        }

        var all = lessons.Values.SelectMany(words => words).Distinct().ToList();
        var counts = await db.SpamWords.Where(w => w.MailboxId == mailbox.Id && all.Contains(w.Word)).ToDictionaryAsync(w => w.Word, cancellationToken);
        foreach (var message in messages)
        {
            if (!lessons.TryGetValue(message.Seq, out var words) || message.LearnedAsSpam == spam)
            {
                continue;
            }

            // Marked the other way before: that lesson was wrong, so it is taken back first.
            if (message.LearnedAsSpam is { } before)
            {
                Count(mailbox, counts, words, before, -1);
            }

            Count(mailbox, counts, words, spam, 1);
            message.LearnedAsSpam = spam;
        }

        db.SpamWords.RemoveRange(counts.Values.Where(w => w is { Spam: 0, Ham: 0 } && db.Entry(w).State != EntityState.Detached));
    }

    private void Count(Mailbox mailbox, Dictionary<long, SpamWord> counts, IReadOnlySet<long> words, bool spam, int by)
    {
        if (spam)
        {
            mailbox.LearnedSpam += by;
        }
        else
        {
            mailbox.LearnedHam += by;
        }

        foreach (var word in words)
        {
            if (!counts.TryGetValue(word, out var count))
            {
                count = new SpamWord { MailboxId = mailbox.Id, Word = word };
                counts[word] = count;
                db.SpamWords.Add(count);
            }

            if (spam)
            {
                count.Spam = Math.Max(0, count.Spam + by);
            }
            else
            {
                count.Ham = Math.Max(0, count.Ham + by);
            }
        }
    }
}
