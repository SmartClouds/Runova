using System.Diagnostics.CodeAnalysis;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Mailboxes;

/// <summary>
/// The one way a mailbox changes. Each change runs alone, under SQLite's write lock, and takes the
/// next revision, which it puts on everything it touches. Open clients hear about it afterwards.
/// </summary>
internal sealed class MailboxWriter(MailDbContext db, IHubContext<MailHub> hub, TimeProvider time)
{
    public long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    /// <summary>
    /// Runs a change. The mailbox it gets is tracked and has the new revision already. A change that
    /// throws, or gives back a <see cref="Refused{T}"/>, leaves nothing behind.
    /// </summary>
    public async Task<T> ChangeAsync<T>(Guid mailboxId, Func<Mailbox, Task<T>> change, CancellationToken cancellationToken)
    {
        db.ChangeTracker.Clear();
        Mailbox mailbox;
        T result;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            mailbox = await db.Mailboxes.SingleAsync(m => m.Id == mailboxId, cancellationToken);
            mailbox.Revision++;
            result = await change(mailbox);
            if (result is IRefused { IsRefused: true })
            {
                db.ChangeTracker.Clear();
                return result;
            }

            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        db.ChangeTracker.Clear();
        // After the commit, so whoever asks at once finds the change. It carries no content.
        await hub.Clients.User(mailbox.UserId.ToString("D")).SendAsync(MailHub.Changed, mailbox.Revision, CancellationToken.None);
        return result;
    }

    /// <summary>Remembers that something is gone, for clients that still have it.</summary>
    public void Forget(Mailbox mailbox, IEnumerable<Guid> items) =>
        db.Deletions.AddRange(items.Select(item => new MailDeletion { MailboxId = mailbox.Id, ItemId = item, Revision = mailbox.Revision, At = Now }));

    /// <summary>Takes messages out for good. Their files go with the next sweep, if nobody else has them.</summary>
    public async Task DeleteAsync(Mailbox mailbox, IReadOnlyList<MailMessage> messages, CancellationToken cancellationToken)
    {
        Forget(mailbox, messages.Select(m => m.Id));
        mailbox.UsedBytes = Math.Max(0, mailbox.UsedBytes - messages.Sum(m => m.Size));
        foreach (var batch in messages.Chunk(500))
        {
            var seqs = batch.Select(m => m.Seq).ToList();
            await db.Messages.Where(m => seqs.Contains(m.Seq)).ExecuteDeleteAsync(cancellationToken);
            var written = batch.Where(m => m.SendState is not null).Select(m => m.Id).ToList();
            if (written.Count > 0)
            {
                await db.Drafts.Where(d => written.Contains(d.Id)).ExecuteDeleteAsync(cancellationToken);
                await db.Outgoing.Where(o => written.Contains(o.Id)).ExecuteUpdateAsync(set => set.SetProperty(o => o.DueAt, (long?)null), cancellationToken);
            }
        }
    }

    /// <summary>
    /// Puts a message in the place of one with the same id, or of none. It counts as the newest one
    /// then, and keeps its labels.
    /// </summary>
    public async Task ReplaceAsync(Mailbox mailbox, MailMessage? old, MailMessage row, ReadMessage message, CancellationToken cancellationToken)
    {
        var labels = new List<Guid>();
        if (old is not null)
        {
            labels = await db.MessageLabels.Where(l => l.MessageSeq == old.Seq).Select(l => l.LabelId).ToListAsync(cancellationToken);
            await db.Messages.Where(m => m.Seq == old.Seq).ExecuteDeleteAsync(cancellationToken);
        }

        mailbox.UsedBytes = Math.Max(0, mailbox.UsedBytes - (old?.Size ?? 0) + row.Size);
        await AddAsync(row, message, labels, cancellationToken);
    }

    /// <summary>Stores a message with all that belongs to it: the ids it names, its labels and its words.</summary>
    public async Task AddAsync(MailMessage row, ReadMessage message, IEnumerable<Guid> labels, CancellationToken cancellationToken)
    {
        db.Messages.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        string[] named = message.InReplyTo is { } answered ? [.. message.References, answered] : [.. message.References];
        db.References.AddRange(named.Distinct(StringComparer.Ordinal)
            .Select(id => new MessageReference { MessageSeq = row.Seq, MailboxId = row.MailboxId, HeaderId = id }));
        db.MessageLabels.AddRange(labels.Select(label => new MessageLabel { MessageSeq = row.Seq, LabelId = label }));
        await SearchIndex.AddAsync(db, row.Seq, message, cancellationToken);
    }
}

internal interface IRefused
{
    bool IsRefused { get; }
}

/// <summary>What a change gives back, or the problem that kept it from happening.</summary>
internal sealed record Outcome<T>(T? Value, Microsoft.AspNetCore.Http.HttpResults.ProblemHttpResult? Problem) : IRefused
{
    [MemberNotNullWhen(true, nameof(Problem))]
    [MemberNotNullWhen(false, nameof(Value))]
    public bool IsRefused => Problem is not null;

    public static implicit operator Outcome<T>(T value) => new(value, null);

    public static implicit operator Outcome<T>(Microsoft.AspNetCore.Http.HttpResults.ProblemHttpResult problem) => new(default, problem);
}
