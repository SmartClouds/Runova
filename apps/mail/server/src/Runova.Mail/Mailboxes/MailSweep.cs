using Microsoft.EntityFrameworkCore;
using Runova.Mail.Admin;
using Runova.Mail.Data;
using Runova.Mail.Storage;

namespace Runova.Mail.Mailboxes;

/// <summary>
/// What happens once a day: old spam and trash go, deletions long past are forgotten, and files no
/// message points at are deleted from the store.
/// </summary>
internal sealed class MailSweep(MailDbContext db, MailboxWriter writer, MailFiles files, MailLog log, TimeProvider time)
{
    public static readonly TimeSpan KeepSpamAndTrash = TimeSpan.FromDays(30);

    /// <summary>How long a client can be away and still catch up instead of starting over.</summary>
    public static readonly TimeSpan KeepDeletions = TimeSpan.FromDays(90);

    /// <summary>A file this young may belong to a message that is being delivered right now.</summary>
    public static readonly TimeSpan KeepNewFiles = TimeSpan.FromDays(1);

    private const int Batch = 500;

    public async Task RunAsync(CancellationToken cancellationToken)
    {
        foreach (var mailboxId in await db.Mailboxes.AsNoTracking().Select(m => m.Id).ToListAsync(cancellationToken))
        {
            await DropOldSpamAndTrashAsync(mailboxId, cancellationToken);
            await ForgetDeletionsAsync(mailboxId, cancellationToken);
        }

        await ForgetOutgoingAsync(cancellationToken);
        await log.PruneAsync(cancellationToken);
        await DeleteUnusedFilesAsync(cancellationToken);
    }

    /// <summary>What became of messages nobody has any more. A day's worth stays, to count what somebody sends a day.</summary>
    private async Task ForgetOutgoingAsync(CancellationToken cancellationToken)
    {
        var before = (time.GetUtcNow() - TimeSpan.FromDays(2)).ToUnixTimeMilliseconds();
        await db.Outgoing.Where(o => o.CreatedAt < before && o.DueAt == null && !db.Messages.Any(m => m.Id == o.Id)).ExecuteDeleteAsync(cancellationToken);
    }

    private async Task DropOldSpamAndTrashAsync(Guid mailboxId, CancellationToken cancellationToken)
    {
        var before = (time.GetUtcNow() - KeepSpamAndTrash).ToUnixTimeMilliseconds();
        var old = db.Messages.AsNoTracking().Where(m => m.MailboxId == mailboxId && m.MovedAt < before
            && db.Folders.Any(f => f.Id == m.FolderId && (f.Kind == FolderKinds.Spam || f.Kind == FolderKinds.Trash)));
        if (await old.AnyAsync(cancellationToken))
        {
            await writer.ChangeAsync(mailboxId, async mailbox =>
            {
                await writer.DeleteAsync(mailbox, await old.ToListAsync(cancellationToken), cancellationToken);
                return true;
            }, cancellationToken);
        }
    }

    private async Task ForgetDeletionsAsync(Guid mailboxId, CancellationToken cancellationToken)
    {
        var before = (time.GetUtcNow() - KeepDeletions).ToUnixTimeMilliseconds();
        var old = db.Deletions.Where(d => d.MailboxId == mailboxId && d.At < before);
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (await old.MaxAsync(d => (long?)d.Revision, cancellationToken) is { } last)
        {
            await db.Mailboxes.Where(m => m.Id == mailboxId).ExecuteUpdateAsync(set => set.SetProperty(m => m.ForgottenBefore, last), cancellationToken);
            await old.ExecuteDeleteAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
    }

    private async Task DeleteUnusedFilesAsync(CancellationToken cancellationToken)
    {
        var before = time.GetUtcNow() - KeepNewFiles;
        var names = new List<string>();
        await foreach (var file in files.ListAsync(cancellationToken))
        {
            if (file.ModifiedAt >= before)
            {
                continue;
            }

            names.Add(file.Name);
            if (names.Count == Batch)
            {
                await DeleteUnusedAsync(names, cancellationToken);
                names.Clear();
            }
        }

        await DeleteUnusedAsync(names, cancellationToken);
    }

    /// <summary>Deletes those of these files that nothing points at.</summary>
    public async Task DeleteUnusedAsync(IReadOnlyCollection<string> all, CancellationToken cancellationToken)
    {
        foreach (var names in all.Chunk(Batch))
        {
            await DeleteUnusedBatchAsync(names, cancellationToken);
        }
    }

    private async Task DeleteUnusedBatchAsync(string[] names, CancellationToken cancellationToken)
    {
        var used = await db.Messages.AsNoTracking().Where(m => names.Contains(m.RawObject)).Select(m => m.RawObject)
            .Union(db.Messages.Where(m => names.Contains(m.BodyObject)).Select(m => m.BodyObject))
            .ToListAsync(cancellationToken);
        // Drafts are few, and their files are in one column.
        var drafts = await db.Drafts.AsNoTracking().Select(d => d.Files).ToListAsync(cancellationToken);
        used.AddRange(drafts.SelectMany(list => list).Select(file => file.Object));
        await files.DeleteAsync([.. names.Except(used, StringComparer.Ordinal)], cancellationToken);
    }
}
