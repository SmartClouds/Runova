using Microsoft.EntityFrameworkCore;

namespace Runova.ServerCore.Data;

// Shared blocklists (T039): which sources are on, their sealed keys, and each feed's last good copy.

/// <summary>
/// A source someone turned on, or gave a key, at some point; a source with no row is off. The key
/// is sealed with Data Protection and only ever unsealed to download the list.
/// </summary>
internal sealed class BlocklistSourceRecord
{
    public required string Id { get; set; }

    public bool Enabled { get; set; }

    public string? ProtectedKey { get; set; }

    public string? EnabledBy { get; set; }

    public long? EnabledAt { get; set; }

    /// <summary>When the feeds were last asked for, whatever came of it.</summary>
    public long? CheckedAt { get; set; }

    /// <summary>When a download last worked, a 304 included.</summary>
    public long? UpdatedAt { get; set; }

    public string? Error { get; set; }

    public long? FailingSince { get; set; }
}

/// <summary>
/// The last good copy of one feed of a source, as parsed: canonical networks, one per line, with
/// the validators its server sent, so the next download can be a 304. Gone when the source is off.
/// </summary>
internal sealed class BlocklistFeedRecord
{
    public required string Id { get; set; }

    public required string SourceId { get; set; }

    public string? ETag { get; set; }

    public string? LastModified { get; set; }

    public string Entries { get; set; } = string.Empty;

    public int Count { get; set; }

    public long UpdatedAt { get; set; }
}

internal static class BlocklistModel
{
    public const int MaxError = 500;

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<BlocklistSourceRecord>(source =>
        {
            source.HasKey(s => s.Id);
            source.Property(s => s.Id).HasMaxLength(64);
            source.Property(s => s.ProtectedKey).HasMaxLength(4096);
            source.Property(s => s.EnabledBy).HasMaxLength(256);
            source.Property(s => s.Error).HasMaxLength(MaxError);
        });
        builder.Entity<BlocklistFeedRecord>(feed =>
        {
            feed.HasKey(f => f.Id);
            feed.Property(f => f.Id).HasMaxLength(64);
            feed.Property(f => f.SourceId).HasMaxLength(64);
            feed.Property(f => f.ETag).HasMaxLength(512);
            feed.Property(f => f.LastModified).HasMaxLength(64);
            feed.HasIndex(f => f.SourceId);
        });
    }
}
