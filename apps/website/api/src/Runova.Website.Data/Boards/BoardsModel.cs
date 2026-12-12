using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Accounts;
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
            activity.Property(a => a.Details).HasColumnType("jsonb");
            activity.HasIndex(a => new { a.BoardId, a.Id });
            activity.HasIndex(a => new { a.CardId, a.Id });
            activity.HasOne<Board>().WithMany().HasForeignKey(a => a.BoardId).OnDelete(DeleteBehavior.Cascade);
            activity.HasOne<AppUser>().WithMany().HasForeignKey(a => a.ActorId).OnDelete(DeleteBehavior.SetNull);
        });
    }
}
