using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Delivery;

/// <summary>
/// Finds the conversation a message belongs to. The ids it names decide. The subject is only asked
/// when they say nothing, and then only for a reply from somebody who is in that conversation.
/// </summary>
internal static partial class Threads
{
    /// <summary>How long after its last message a conversation can still be joined by subject.</summary>
    public static readonly TimeSpan SubjectWindow = TimeSpan.FromDays(30);

    private const int SubjectCandidates = 20;

    /// <summary>
    /// The thread for a new message, found or new. A message that ties several together makes them one,
    /// and the messages that move get <paramref name="revision"/>. Runs inside the delivery's transaction.
    /// </summary>
    public static async Task<Guid> FindAsync(
        MailDbContext db, Guid mailboxId, ReadMessage message, long now, long revision, CancellationToken cancellationToken)
    {
        // Its own id too: somebody who writes to themselves has the sent copy already.
        string[] named = [.. message.References, .. new[] { message.InReplyTo, message.MessageId }.OfType<string>()];
        var found = await db.Messages.AsNoTracking()
            .Where(m => m.MailboxId == mailboxId
                && ((m.HeaderId != null && named.Contains(m.HeaderId)) || (m.OtherHeaderId != null && named.Contains(m.OtherHeaderId))))
            .OrderBy(m => m.Seq)
            .Select(m => m.ThreadId)
            .ToListAsync(cancellationToken);
        if (message.MessageId is { } own)
        {
            // Replies that came before what they answer.
            found.AddRange(await db.References.AsNoTracking()
                .Where(r => r.MailboxId == mailboxId && r.HeaderId == own)
                .Join(db.Messages, r => r.MessageSeq, m => m.Seq, (_, m) => m)
                .OrderBy(m => m.Seq)
                .Select(m => m.ThreadId)
                .ToListAsync(cancellationToken));
        }

        var threads = found.Distinct().ToList();
        if (threads.Count == 0)
        {
            return await FindBySubjectAsync(db, mailboxId, message, now, cancellationToken) ?? Guid.CreateVersion7();
        }

        var kept = threads[0];
        if (threads.Count > 1)
        {
            var moved = threads[1..];
            await db.Messages
                .Where(m => m.MailboxId == mailboxId && moved.Contains(m.ThreadId))
                .ExecuteUpdateAsync(set => set.SetProperty(m => m.ThreadId, kept).SetProperty(m => m.Revision, revision), cancellationToken);
        }

        return kept;
    }

    /// <summary>
    /// The subject in lower case without the marks programs put in front of replies and forwards, and
    /// whether there were any.
    /// </summary>
    public static (string Subject, bool IsReply) BaseSubject(string subject)
    {
        var bare = ReplyMarks().Replace(subject, string.Empty);
        var isReply = bare.Length != subject.Length && ReplyMarks().IsMatch(subject);
        return (Spaces().Replace(bare, " ").Trim().ToLowerInvariant(), isReply);
    }

    private static async Task<Guid?> FindBySubjectAsync(
        MailDbContext db, Guid mailboxId, ReadMessage message, long now, CancellationToken cancellationToken)
    {
        var (subject, isReply) = BaseSubject(message.Subject);
        if (!isReply || subject.Length == 0)
        {
            return null;
        }

        var since = now - (long)SubjectWindow.TotalMilliseconds;
        var candidates = await db.Messages.AsNoTracking()
            .Where(m => m.MailboxId == mailboxId && m.BaseSubject == subject && m.ReceivedAt >= since)
            .OrderByDescending(m => m.ReceivedAt)
            .Take(SubjectCandidates)
            .Select(m => new { m.ThreadId, m.FromAddress, m.Recipients })
            .ToListAsync(cancellationToken);
        return candidates
            .FirstOrDefault(m => m.FromAddress == message.From.Address
                || m.Recipients.To.Concat(m.Recipients.Cc).Any(person => person.Address == message.From.Address))
            ?.ThreadId;
    }

    // Re, Fwd and FW, with the words other languages' programs use: German, Nordic, Dutch, French,
    // Spanish, Portuguese, Italian, Polish, Turkish, Persian, Arabic, Hebrew, Russian, Chinese, Japanese.
    [GeneratedRegex(
        @"^(\s*(re|fwd?|aw|wg|sv|vs|vb|vl|antw|doorst|tr|rv|res|enc|rif|i|odp|pd|ynt|ilt|پاسخ|ارسال|رد|إعادة توجيه|השב|הועבר|отв|ответ|пересл|回复|回覆|转发|轉寄|返信|転送)\s*(\[\d+\]|\(\d+\))?\s*[:：])+\s*",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ReplyMarks();

    [GeneratedRegex(@"\s+", RegexOptions.CultureInvariant)]
    private static partial Regex Spaces();
}
