using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Data;

/// <summary>
/// One automatic block, nginx or SSH (T034), kept after the block itself is pruned or let go, so
/// a returning address is blocked for longer. Rows that began before the ladder's lookback are
/// pruned. A forgiven row no longer counts toward the next offence.
/// </summary>
internal sealed class BlockHistory
{
    public long Id { get; set; }

    /// <summary>The network as the block named it ("198.51.100.7", "2001:db8:1:2::/64", or "203.0.113.7/32" for SSH).</summary>
    public required string Network { get; set; }

    public BlockSource Source { get; set; }

    /// <summary>The attack that set off an nginx block; null for SSH.</summary>
    public AttackKind? Kind { get; set; }

    public required string Reason { get; set; }

    /// <summary>Which offence this was when it began.</summary>
    public int Offence { get; set; }

    public long StartedAt { get; set; }

    /// <summary>When the block ended or is to end; null while it is for good. Set to the moment it was let in early.</summary>
    public long? EndedAt { get; set; }

    public long? ForgivenAt { get; set; }
}

internal static class BlockHistoryModel
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<BlockHistory>(history =>
        {
            history.HasKey(h => h.Id);
            history.Property(h => h.Network).HasMaxLength(64);
            history.Property(h => h.Source).HasConversion<string>().HasMaxLength(8);
            history.Property(h => h.Kind).HasConversion<string>().HasMaxLength(16);
            history.Property(h => h.Reason).HasMaxLength(200);
            history.HasIndex(h => new { h.Network, h.Source, h.StartedAt });
            history.HasIndex(h => h.StartedAt);
        });
    }
}
