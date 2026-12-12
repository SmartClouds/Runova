using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Dependencies;
using Runova.Website.Data.Identity;

namespace Runova.Website.Data.Boards;

/// <summary>The tables behind Boards (E138). Everything on a board goes with it, and a board with its team.</summary>
internal static class BoardsModel
{
    public static void ConfigureBoards(this ModelBuilder builder)
    {
        builder.Entity<Board>(board =>
        {
            board.Property(b => b.Name).HasMaxLength(BoardLimits.BoardName);
            board.Property(b => b.Description).HasMaxLength(BoardLimits.BoardDescription);
            board.Property(b => b.Background).HasMaxLength(32);
            board.Property(b => b.Visibility).HasMaxLength(16);
            board.HasIndex(b => b.TeamId);
            board.HasOne<Team>().WithMany().HasForeignKey(b => b.TeamId).OnDelete(DeleteBehavior.Cascade);
            board.HasOne<AppUser>().WithMany().HasForeignKey(b => b.CreatedBy).OnDelete(DeleteBehavior.SetNull);
            board.HasOne<BoardAttachment>().WithMany().HasForeignKey(b => b.BackgroundFileId).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<BoardMember>(member =>
        {
            member.HasKey(m => new { m.BoardId, m.UserId });
            member.Property(m => m.Role).HasMaxLength(16);
            member.HasIndex(m => m.UserId);
            member.HasOne<Board>().WithMany().HasForeignKey(m => m.BoardId).OnDelete(DeleteBehavior.Cascade);
            member.HasOne<AppUser>().WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardUserState>(state =>
        {
            state.HasKey(s => new { s.BoardId, s.UserId });
            state.HasIndex(s => s.UserId);
            state.HasOne<Board>().WithMany().HasForeignKey(s => s.BoardId).OnDelete(DeleteBehavior.Cascade);
            state.HasOne<AppUser>().WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardList>(list =>
        {
            list.Property(l => l.Name).HasMaxLength(BoardLimits.ListName);
            list.Property(l => l.Color).HasMaxLength(16);
            list.HasIndex(l => new { l.BoardId, l.Revision });
            list.HasOne<Board>().WithMany().HasForeignKey(l => l.BoardId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardLabel>(label =>
        {
            label.Property(l => l.Name).HasMaxLength(BoardLimits.LabelName);
            label.Property(l => l.Color).HasMaxLength(16);
            label.HasIndex(l => new { l.BoardId, l.Revision });
            label.HasOne<Board>().WithMany().HasForeignKey(l => l.BoardId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<Card>(card =>
        {
            card.Property(c => c.Title).HasMaxLength(BoardLimits.CardTitle);
            card.Property(c => c.Description).HasMaxLength(BoardLimits.CardDescription);
            card.Property(c => c.CoverColor).HasMaxLength(16);
            card.Property(c => c.Location).HasMaxLength(BoardLimits.Location);
            card.Property(c => c.RepeatUnit).HasMaxLength(16);
            card.HasIndex(c => c.RemindAt).HasFilter("\"RemindAt\" IS NOT NULL");
            card.HasOne<BoardAttachment>().WithMany().HasForeignKey(c => c.CoverFileId).OnDelete(DeleteBehavior.SetNull);
            card.HasOne<BoardList>().WithMany().HasForeignKey(c => c.RepeatListId).OnDelete(DeleteBehavior.SetNull);
            card.HasIndex(c => new { c.BoardId, c.Revision });
            card.HasIndex(c => new { c.BoardId, c.Number }).IsUnique();
            card.HasIndex(c => c.ListId);
            card.HasIndex(c => c.DueAt).HasFilter("\"DueAt\" IS NOT NULL AND \"ArchivedAt\" IS NULL AND \"CompletedAt\" IS NULL");
            card.HasOne<Board>().WithMany().HasForeignKey(c => c.BoardId).OnDelete(DeleteBehavior.Cascade);
            card.HasOne<BoardList>().WithMany().HasForeignKey(c => c.ListId).OnDelete(DeleteBehavior.Cascade);
            card.HasOne<AppUser>().WithMany().HasForeignKey(c => c.CreatedBy).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<CardLabel>(link =>
        {
            link.HasKey(l => new { l.CardId, l.LabelId });
            link.HasIndex(l => l.LabelId);
            link.HasOne<Card>().WithMany().HasForeignKey(l => l.CardId).OnDelete(DeleteBehavior.Cascade);
            link.HasOne<BoardLabel>().WithMany().HasForeignKey(l => l.LabelId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<CardMember>(member =>
        {
            member.HasKey(m => new { m.CardId, m.UserId });
            member.HasIndex(m => m.UserId);
            member.HasOne<Card>().WithMany().HasForeignKey(m => m.CardId).OnDelete(DeleteBehavior.Cascade);
            member.HasOne<AppUser>().WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardTombstone>(tombstone =>
        {
            tombstone.HasKey(t => new { t.BoardId, t.Kind, t.ItemId });
            tombstone.Property(t => t.Kind).HasMaxLength(16);
            tombstone.HasIndex(t => new { t.BoardId, t.Revision });
            tombstone.HasOne<Board>().WithMany().HasForeignKey(t => t.BoardId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardActivity>(activity =>
        {
            activity.Property(a => a.Action).HasMaxLength(48);
            activity.Property(a => a.Rule).HasMaxLength(BoardLimits.RuleName);
            activity.Property(a => a.Details).HasColumnType("jsonb");
            activity.HasIndex(a => new { a.BoardId, a.Id });
            activity.HasIndex(a => new { a.CardId, a.Id });
            activity.HasOne<Board>().WithMany().HasForeignKey(a => a.BoardId).OnDelete(DeleteBehavior.Cascade);
            activity.HasOne<AppUser>().WithMany().HasForeignKey(a => a.ActorId).OnDelete(DeleteBehavior.SetNull);
        });

        builder.ConfigureCards();
        builder.ConfigureRules();
    }

    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingDefault,
    };

    /// <summary>Rules and the share link (E140). They go with the board.</summary>
    private static void ConfigureRules(this ModelBuilder builder)
    {
        builder.Entity<BoardRule>(rule =>
        {
            rule.Property(r => r.Name).HasMaxLength(BoardLimits.RuleName);
            rule.Property(r => r.Trigger).HasMaxLength(32);
            rule.Property(r => r.Definition).HasColumnType("jsonb")
                .HasConversion(d => JsonSerializer.Serialize(d, _json), json => JsonSerializer.Deserialize<RuleDefinition>(json, _json)!);
            rule.HasIndex(r => r.BoardId);
            rule.HasIndex(r => r.NextRunAt).HasFilter("\"NextRunAt\" IS NOT NULL");
            rule.HasIndex(r => r.CheckedAt).HasFilter("\"CheckedAt\" IS NOT NULL");
            rule.HasOne<Board>().WithMany().HasForeignKey(r => r.BoardId).OnDelete(DeleteBehavior.Cascade);
            rule.HasOne<AppUser>().WithMany().HasForeignKey(r => r.CreatedBy).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<BoardRuleRun>(run =>
        {
            run.Property(r => r.CardTitle).HasMaxLength(BoardLimits.CardTitle);
            run.Property(r => r.Problem).HasMaxLength(500);
            run.HasIndex(r => new { r.RuleId, r.Id });
            run.HasIndex(r => r.At);
            run.HasOne<BoardRule>().WithMany().HasForeignKey(r => r.RuleId).OnDelete(DeleteBehavior.Cascade);
            run.HasOne<AppUser>().WithMany().HasForeignKey(r => r.ActorId).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<BoardShare>(share =>
        {
            share.HasKey(s => s.BoardId);
            share.Property(s => s.BoardId).ValueGeneratedNever();
            share.Property(s => s.TokenHash).HasMaxLength(32);
            share.HasIndex(s => s.TokenHash).IsUnique();
            share.HasOne<Board>().WithMany().HasForeignKey(s => s.BoardId).OnDelete(DeleteBehavior.Cascade);
            share.HasOne<AppUser>().WithMany().HasForeignKey(s => s.CreatedBy).OnDelete(DeleteBehavior.SetNull);
        });
    }

    /// <summary>What a card holds (E139). All of it goes with the card.</summary>
    private static void ConfigureCards(this ModelBuilder builder)
    {
        builder.Entity<Checklist>(checklist =>
        {
            checklist.Property(c => c.Name).HasMaxLength(BoardLimits.ChecklistName);
            checklist.HasOne<Card>().WithMany().HasForeignKey(c => c.CardId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<ChecklistItem>(item =>
        {
            item.Property(i => i.Text).HasMaxLength(BoardLimits.ItemText);
            item.HasOne<Checklist>().WithMany().HasForeignKey(i => i.ChecklistId).OnDelete(DeleteBehavior.Cascade);
            item.HasOne<Card>().WithMany().HasForeignKey(i => i.CardId).OnDelete(DeleteBehavior.Cascade);
            item.HasOne<AppUser>().WithMany().HasForeignKey(i => i.AssigneeId).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<CardComment>(comment =>
        {
            comment.Property(c => c.Text).HasMaxLength(BoardLimits.Comment);
            comment.Property(c => c.Via).HasMaxLength(16);
            comment.Property(c => c.ByName).HasMaxLength(BoardLimits.RuleName);
            comment.HasIndex(c => new { c.CardId, c.Id });
            comment.HasOne<Card>().WithMany().HasForeignKey(c => c.CardId).OnDelete(DeleteBehavior.Cascade);
            comment.HasOne<AppUser>().WithMany().HasForeignKey(c => c.AuthorId).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<CommentReaction>(reaction =>
        {
            reaction.HasKey(r => new { r.CommentId, r.UserId, r.Name });
            reaction.Property(r => r.Name).HasMaxLength(16);
            reaction.HasOne<CardComment>().WithMany().HasForeignKey(r => r.CommentId).OnDelete(DeleteBehavior.Cascade);
            reaction.HasOne<AppUser>().WithMany().HasForeignKey(r => r.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardAttachment>(attachment =>
        {
            attachment.Property(a => a.Name).HasMaxLength(BoardLimits.FileName);
            attachment.Property(a => a.Url).HasMaxLength(BoardLimits.LinkUrl);
            attachment.Property(a => a.Path).HasMaxLength(100);
            attachment.Property(a => a.PreviewPath).HasMaxLength(100);
            attachment.HasIndex(a => a.Path);
            attachment.HasOne<Board>().WithMany().HasForeignKey(a => a.BoardId).OnDelete(DeleteBehavior.Cascade);
            attachment.HasOne<Card>().WithMany().HasForeignKey(a => a.CardId).OnDelete(DeleteBehavior.Cascade);
            attachment.HasOne<AppUser>().WithMany().HasForeignKey(a => a.CreatedBy).OnDelete(DeleteBehavior.SetNull);
        });

        builder.Entity<CardVote>(vote =>
        {
            vote.HasKey(v => new { v.CardId, v.UserId });
            vote.HasOne<Card>().WithMany().HasForeignKey(v => v.CardId).OnDelete(DeleteBehavior.Cascade);
            vote.HasOne<AppUser>().WithMany().HasForeignKey(v => v.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<CardWatcher>(watcher =>
        {
            watcher.HasKey(w => new { w.CardId, w.UserId });
            watcher.HasOne<Card>().WithMany().HasForeignKey(w => w.CardId).OnDelete(DeleteBehavior.Cascade);
            watcher.HasOne<AppUser>().WithMany().HasForeignKey(w => w.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<CardRelation>(relation =>
        {
            relation.HasKey(r => new { r.CardId, r.OtherId });
            relation.Property(r => r.Kind).HasMaxLength(16);
            relation.HasOne<Card>().WithMany().HasForeignKey(r => r.CardId).OnDelete(DeleteBehavior.Cascade);
            relation.HasOne<Card>().WithMany().HasForeignKey(r => r.OtherId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardField>(field =>
        {
            field.Property(f => f.Name).HasMaxLength(BoardLimits.FieldName);
            field.Property(f => f.Type).HasMaxLength(16);
            field.OwnsMany(f => f.Options, options => options.ToJson());
            field.HasIndex(f => new { f.BoardId, f.Revision });
            field.HasOne<Board>().WithMany().HasForeignKey(f => f.BoardId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<CardFieldValue>(value =>
        {
            value.HasKey(v => new { v.CardId, v.FieldId });
            value.Property(v => v.Value).HasMaxLength(BoardLimits.FieldText);
            value.HasOne<Card>().WithMany().HasForeignKey(v => v.CardId).OnDelete(DeleteBehavior.Cascade);
            value.HasOne<BoardField>().WithMany().HasForeignKey(v => v.FieldId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardNoticeEmail>(email =>
        {
            email.HasKey(e => e.NotificationId);
            email.Property(e => e.NotificationId).ValueGeneratedNever();
            email.HasIndex(e => new { e.UserId, e.CreatedAt });
            email.HasOne<UserNotification>().WithMany().HasForeignKey(e => e.NotificationId).OnDelete(DeleteBehavior.Cascade);
            email.HasOne<Card>().WithMany().HasForeignKey(e => e.CardId).OnDelete(DeleteBehavior.Cascade);
            email.HasOne<AppUser>().WithMany().HasForeignKey(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<BoardEmailPreference>(preference =>
        {
            preference.HasKey(p => p.UserId);
            preference.Property(p => p.UserId).ValueGeneratedNever();
            preference.Property(p => p.Frequency).HasMaxLength(16);
            preference.HasOne<AppUser>().WithMany().HasForeignKey(p => p.UserId).OnDelete(DeleteBehavior.Cascade);
        });
    }
}
