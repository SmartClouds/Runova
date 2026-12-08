using Microsoft.EntityFrameworkCore;

namespace Runova.ServerCore.Data;

// Trap paths (T035): paths no real visitor of a site asks for, and the per-path count of real
// visitors that keeps a trap from being put where they go.

/// <summary>One trap of one site. Path is stored the way it is matched (lowercase, served, no trailing slash).</summary>
internal sealed class TrapPath
{
    public long Id { get; set; }

    public required string SiteId { get; set; }

    public required string Path { get; set; }

    /// <summary>The path and everything under it, rather than the path alone.</summary>
    public bool Prefix { get; set; }

    public required string CreatedBy { get; set; }

    public long CreatedAt { get; set; }
}

/// <summary>
/// Answers in 2xx to people (not bots) on one path of one site on one UTC day. Visitors is the
/// distinct visitors that day, up to a cap. Kept 8 days, written with the statistics' flush.
/// </summary>
internal sealed class TrafficPathDay
{
    public required string SiteId { get; set; }

    /// <summary>Days since the Unix epoch, in UTC.</summary>
    public int Day { get; set; }

    public required string Path { get; set; }

    public long Requests { get; set; }

    public int Visitors { get; set; }
}

internal static class TrapModel
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<TrapPath>(trap =>
        {
            trap.HasKey(t => t.Id);
            trap.Property(t => t.SiteId).HasMaxLength(63);
            trap.Property(t => t.Path).HasMaxLength(Traffic.TrapPaths.MaxLength);
            trap.Property(t => t.CreatedBy).HasMaxLength(200);
            trap.HasIndex(t => new { t.SiteId, t.Path, t.Prefix }).IsUnique();
            trap.HasOne<Site>().WithMany().HasForeignKey(t => t.SiteId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<TrafficPathDay>(path =>
        {
            path.HasKey(p => new { p.SiteId, p.Day, p.Path });
            path.Property(p => p.SiteId).HasMaxLength(63);
            path.Property(p => p.Path).HasMaxLength(Traffic.TrafficSites.MaxValueLength);
            path.HasIndex(p => p.Day);
        });
    }
}
