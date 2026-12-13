using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Api;

/// <summary>A person's own folders, labels, sender lists and rules.</summary>
internal sealed class MailOrganizing(MailDbContext db, MailboxWriter writer)
{
    public const int MaxFolders = 200;
    public const int MaxLabels = 200;
    public const int MaxRules = 200;
    public const int MaxSenders = 1_000;
    public const int MaxNameLength = 100;
    private const int MaxConditionLength = 200;

    /// <summary>The colors every client has a light and a dark shade for.</summary>
    public static readonly string[] Colors = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink", "brown"];

    public async Task<Outcome<FolderDto>> AddFolderAsync(Guid mailboxId, FolderRequest request, CancellationToken cancellationToken)
    {
        if (CleanName(request.Name) is not { } name)
        {
            return Problems.Invalid("name", $"A folder's name has 1 to {MaxNameLength} characters.");
        }

        return await writer.ChangeAsync<Outcome<FolderDto>>(mailboxId, async mailbox =>
        {
            var folders = await db.Folders.Where(f => f.MailboxId == mailboxId).ToListAsync(cancellationToken);
            if (request.ParentId is { } parentId)
            {
                if (folders.SingleOrDefault(f => f.Id == parentId) is not { } parent)
                {
                    return Problems.Of(Problems.NotFound, "The folder to put it in is not there.");
                }

                if (parent.Kind != FolderKinds.Custom || parent.ParentId is not null)
                {
                    return Problems.Of(Problems.Conflict, "A folder can only be inside one of your own top folders.");
                }
            }

            if (folders.Count >= MaxFolders)
            {
                return Problems.Of(Problems.Conflict, $"A mailbox can have {MaxFolders} folders.");
            }

            if (IsTaken(folders, name, request.ParentId, except: null))
            {
                return Problems.Of(Problems.Conflict, $"There is already a folder called {name}.");
            }

            var folder = new MailFolder
            {
                MailboxId = mailboxId,
                Kind = FolderKinds.Custom,
                Name = name,
                ParentId = request.ParentId,
                Position = folders.Max(f => f.Position) + 1,
                Revision = mailbox.Revision,
            };
            db.Folders.Add(folder);
            return MailMapper.ToDto(folder, 0, 0);
        }, cancellationToken);
    }

    public async Task<Outcome<FolderDto>> RenameFolderAsync(Guid mailboxId, Guid id, RenameFolderRequest request, CancellationToken cancellationToken)
    {
        if (CleanName(request.Name) is not { } name)
        {
            return Problems.Invalid("name", $"A folder's name has 1 to {MaxNameLength} characters.");
        }

        return await writer.ChangeAsync<Outcome<FolderDto>>(mailboxId, async mailbox =>
        {
            var folders = await db.Folders.Where(f => f.MailboxId == mailboxId).ToListAsync(cancellationToken);
            if (folders.SingleOrDefault(f => f.Id == id) is not { } folder)
            {
                return Problems.Of(Problems.NotFound, "That folder is not there.");
            }

            if (folder.Kind != FolderKinds.Custom)
            {
                return Problems.Of(Problems.Conflict, "The built-in folders keep their names.");
            }

            if (IsTaken(folders, name, folder.ParentId, except: id))
            {
                return Problems.Of(Problems.Conflict, $"There is already a folder called {name}.");
            }

            folder.Name = name;
            folder.Revision = mailbox.Revision;
            return MailMapper.ToDto(
                folder,
                await db.Messages.CountAsync(m => m.FolderId == id, cancellationToken),
                await db.Messages.CountAsync(m => m.FolderId == id && !m.IsRead, cancellationToken));
        }, cancellationToken);
    }

    /// <summary>Deletes a folder and the ones inside it. Their mail goes to the trash.</summary>
    public Task<Outcome<bool>> DeleteFolderAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        writer.ChangeAsync<Outcome<bool>>(mailboxId, async mailbox =>
        {
            var folders = await db.Folders.AsNoTracking().Where(f => f.MailboxId == mailboxId).ToListAsync(cancellationToken);
            if (folders.SingleOrDefault(f => f.Id == id) is not { } folder)
            {
                return Problems.Of(Problems.NotFound, "That folder is not there.");
            }

            if (folder.Kind != FolderKinds.Custom)
            {
                return Problems.Of(Problems.Conflict, "The built-in folders can not be deleted.");
            }

            var going = folders.Where(f => f.Id == id || f.ParentId == id).Select(f => f.Id).ToList();
            var trash = folders.Single(f => f.Kind == FolderKinds.Trash).Id;
            await db.Messages.Where(m => going.Contains(m.FolderId)).ExecuteUpdateAsync(
                set => set
                    .SetProperty(m => m.PreviousFolderId, (Guid?)null)
                    .SetProperty(m => m.FolderId, trash)
                    .SetProperty(m => m.MovedAt, writer.Now)
                    .SetProperty(m => m.Revision, mailbox.Revision),
                cancellationToken);
            await db.Folders.Where(f => f.ParentId == id).ExecuteDeleteAsync(cancellationToken);
            await db.Folders.Where(f => f.Id == id).ExecuteDeleteAsync(cancellationToken);
            writer.Forget(mailbox, going);
            return true;
        }, cancellationToken);

    public Task<Outcome<LabelDto>> AddLabelAsync(Guid mailboxId, LabelRequest request, CancellationToken cancellationToken) =>
        SaveLabelAsync(mailboxId, id: null, request, cancellationToken);

    public Task<Outcome<LabelDto>> ChangeLabelAsync(Guid mailboxId, Guid id, LabelRequest request, CancellationToken cancellationToken) =>
        SaveLabelAsync(mailboxId, id, request, cancellationToken);

    public Task<Outcome<bool>> DeleteLabelAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        writer.ChangeAsync<Outcome<bool>>(mailboxId, async mailbox =>
        {
            if (!await db.Labels.AnyAsync(l => l.Id == id && l.MailboxId == mailboxId, cancellationToken))
            {
                return Problems.Of(Problems.NotFound, "That label is not there.");
            }

            // The messages that had it are changed too.
            await db.Messages
                .Where(m => db.MessageLabels.Any(l => l.MessageSeq == m.Seq && l.LabelId == id))
                .ExecuteUpdateAsync(set => set.SetProperty(m => m.Revision, mailbox.Revision), cancellationToken);
            await db.Labels.Where(l => l.Id == id).ExecuteDeleteAsync(cancellationToken);
            writer.Forget(mailbox, [id]);
            return true;
        }, cancellationToken);

    public async Task<IReadOnlyList<SenderDto>> SendersAsync(Guid mailboxId, CancellationToken cancellationToken) =>
        [.. (await db.SenderRules.AsNoTracking().Where(r => r.MailboxId == mailboxId).OrderBy(r => r.Sender).ToListAsync(cancellationToken))
            .Select(MailMapper.ToDto)];

    /// <summary>Allows or blocks an address or a whole domain. One that is on a list already changes over.</summary>
    public async Task<Outcome<SenderDto>> SaveSenderAsync(Guid mailboxId, SenderRequest request, CancellationToken cancellationToken)
    {
        if ((EmailAddress.Parse(request.Sender)?.ToString() ?? EmailAddress.NormalizeDomain(request.Sender)) is not { } sender)
        {
            return Problems.Invalid("sender", "Enter an address or a domain, such as example.com.");
        }

        return await writer.ChangeAsync<Outcome<SenderDto>>(mailboxId, async _ =>
        {
            var rule = await db.SenderRules.SingleOrDefaultAsync(r => r.MailboxId == mailboxId && r.Sender == sender, cancellationToken);
            if (rule is null)
            {
                if (await db.SenderRules.CountAsync(r => r.MailboxId == mailboxId, cancellationToken) >= MaxSenders)
                {
                    return Problems.Of(Problems.Conflict, $"The lists can hold {MaxSenders} senders.");
                }

                rule = new SenderRule { MailboxId = mailboxId, Sender = sender };
                db.SenderRules.Add(rule);
            }

            rule.Allow = request.Allow;
            return MailMapper.ToDto(rule);
        }, cancellationToken);
    }

    public async Task<bool> DeleteSenderAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        await db.SenderRules.Where(r => r.Id == id && r.MailboxId == mailboxId).ExecuteDeleteAsync(cancellationToken) == 1;

    public async Task<IReadOnlyList<RuleDto>> RulesAsync(Guid mailboxId, CancellationToken cancellationToken) =>
        [.. (await db.Rules.AsNoTracking().Where(r => r.MailboxId == mailboxId).OrderBy(r => r.Position).ToListAsync(cancellationToken))
            .Select(MailMapper.ToDto)];

    /// <summary>A new rule at the end of the list, or other contents for one there is.</summary>
    public async Task<Outcome<RuleDto>> SaveRuleAsync(Guid mailboxId, Guid? id, RuleRequest request, CancellationToken cancellationToken)
    {
        if (CleanName(request.Name) is null)
        {
            return Problems.Invalid("name", $"A rule's name has 1 to {MaxNameLength} characters.");
        }

        if (new[] { request.FromContains, request.ToContains, request.SubjectContains }.Any(text => text?.Length > MaxConditionLength))
        {
            return Problems.Invalid("fromContains", $"A condition has at most {MaxConditionLength} characters.");
        }

        if (string.IsNullOrWhiteSpace(request.FromContains) && string.IsNullOrWhiteSpace(request.ToContains)
            && string.IsNullOrWhiteSpace(request.SubjectContains) && request.HasAttachment is null)
        {
            return Problems.Invalid("fromContains", "Say which mail the rule is for. Without that it would be for all of it.");
        }

        if (request is { MoveToFolderId: null, AddLabelId: null, MarkRead: false, Star: false })
        {
            return Problems.Invalid("moveToFolderId", "Say what the rule does.");
        }

        return await writer.ChangeAsync<Outcome<RuleDto>>(mailboxId, async _ =>
        {
            if (request.MoveToFolderId is { } folderId
                && !await db.Folders.AnyAsync(
                    f => f.Id == folderId && f.MailboxId == mailboxId && f.Kind != FolderKinds.Drafts && f.Kind != FolderKinds.Sent && f.Kind != FolderKinds.Spam,
                    cancellationToken))
            {
                return Problems.Of(Problems.NotFound, "A rule can not move mail there.");
            }

            if (request.AddLabelId is { } labelId && !await db.Labels.AnyAsync(l => l.Id == labelId && l.MailboxId == mailboxId, cancellationToken))
            {
                return Problems.Of(Problems.NotFound, "That label is not there.");
            }

            MailRule? rule;
            if (id is null)
            {
                var last = await db.Rules.Where(r => r.MailboxId == mailboxId).MaxAsync(r => (int?)r.Position, cancellationToken) ?? -1;
                if (last + 1 >= MaxRules)
                {
                    return Problems.Of(Problems.Conflict, $"A mailbox can have {MaxRules} rules.");
                }

                rule = new MailRule { MailboxId = mailboxId, Position = last + 1 };
                db.Rules.Add(rule);
            }
            else if ((rule = await db.Rules.SingleOrDefaultAsync(r => r.Id == id && r.MailboxId == mailboxId, cancellationToken)) is null)
            {
                return Problems.Of(Problems.NotFound, "That rule is not there.");
            }

            MailMapper.Apply(request, rule);
            return MailMapper.ToDto(rule);
        }, cancellationToken);
    }

    public async Task<bool> DeleteRuleAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken) =>
        await db.Rules.Where(r => r.Id == id && r.MailboxId == mailboxId).ExecuteDeleteAsync(cancellationToken) == 1;

    private async Task<Outcome<LabelDto>> SaveLabelAsync(Guid mailboxId, Guid? id, LabelRequest request, CancellationToken cancellationToken)
    {
        if (CleanName(request.Name) is not { } name)
        {
            return Problems.Invalid("name", $"A label's name has 1 to {MaxNameLength} characters.");
        }

        if (!Colors.Contains(request.Color))
        {
            return Problems.Invalid("color", $"The color is one of {string.Join(", ", Colors)}.");
        }

        return await writer.ChangeAsync<Outcome<LabelDto>>(mailboxId, async mailbox =>
        {
            var labels = await db.Labels.Where(l => l.MailboxId == mailboxId).ToListAsync(cancellationToken);
            if (labels.Any(l => l.Id != id && string.Equals(l.Name, name, StringComparison.OrdinalIgnoreCase)))
            {
                // Whether the label being changed exists comes first, or the answer would say what others have.
                return id is null || labels.Any(l => l.Id == id)
                    ? Problems.Of(Problems.Conflict, $"There is already a label called {name}.")
                    : Problems.Of(Problems.NotFound, "That label is not there.");
            }

            MailLabel? label;
            if (id is null)
            {
                if (labels.Count >= MaxLabels)
                {
                    return Problems.Of(Problems.Conflict, $"A mailbox can have {MaxLabels} labels.");
                }

                label = new MailLabel { MailboxId = mailboxId };
                db.Labels.Add(label);
            }
            else if ((label = labels.SingleOrDefault(l => l.Id == id)) is null)
            {
                return Problems.Of(Problems.NotFound, "That label is not there.");
            }

            label.Name = name;
            label.Color = request.Color!;
            label.Revision = mailbox.Revision;
            return MailMapper.ToDto(label);
        }, cancellationToken);
    }

    /// <summary>The same name next to it, in any case. The built-in ones count at the top, so there is no second Inbox.</summary>
    private static bool IsTaken(List<MailFolder> folders, string name, Guid? parentId, Guid? except) =>
        folders.Any(f => f.Id != except && f.ParentId == parentId && string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase));

    private static string? CleanName(string? name)
    {
        var clean = new string([.. (name ?? string.Empty).Where(c => !char.IsControl(c))]).Trim();
        return clean.Length is > 0 and <= MaxNameLength ? clean : null;
    }
}
