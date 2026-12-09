using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Data;

// Server changes (T037): the baseline of every watched source, and each change found since.

/// <summary>
/// The baseline of one watched source: its items as gzipped JSON, the stamps of its files at the
/// last check (to skip reading what did not move), and what it could not read then.
/// </summary>
internal sealed class ServerBaselineRecord
{
    public required string Source { get; set; }

    /// <summary>Gzipped JSON array of the source's items. Never a key, never anything from /etc/shadow but its hash.</summary>
    public required byte[] Items { get; set; }

    /// <summary>Gzipped JSON object of path to stamp, as the last check saw them.</summary>
    public required byte[] Stamps { get; set; }

    /// <summary>JSON array of what the last check could not read.</summary>
    public required string Problems { get; set; }

    public long TakenAt { get; set; }

    public long UpdatedAt { get; set; }

    public long CheckedAt { get; set; }
}

/// <summary>One change found on the server, waiting or settled.</summary>
internal sealed class ServerChangeRecord
{
    public long Id { get; set; }

    public required string Source { get; set; }

    public ServerChangeKind Kind { get; set; }

    public ServerChangeAction Action { get; set; }

    /// <summary>The item's key within its source.</summary>
    public required string ItemKey { get; set; }

    public AlertSeverity Severity { get; set; }

    public ServerChangeStatus Status { get; set; }

    public required string Summary { get; set; }

    public string? File { get; set; }

    /// <summary>Gzipped JSON of the item before and after, as the sources keep them (redacted, no keys).</summary>
    public required byte[] Detail { get; set; }

    public long DetectedAt { get; set; }

    public long LastSeenAt { get; set; }

    public long? ResolvedAt { get; set; }

    public string? ResolvedBy { get; set; }

    public string? Note { get; set; }

    /// <summary>Whether the open alert already names it.</summary>
    public bool Alerted { get; set; }
}

internal static class ServerChangesModel
{
    public const int MaxNote = 500;
    public const int MaxSummary = 2000;

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<ServerBaselineRecord>(baseline =>
        {
            baseline.HasKey(b => b.Source);
            baseline.Property(b => b.Source).HasMaxLength(40);
            baseline.Property(b => b.Problems).HasMaxLength(20_000);
        });
        builder.Entity<ServerChangeRecord>(change =>
        {
            change.HasKey(c => c.Id);
            change.Property(c => c.Source).HasMaxLength(40);
            change.Property(c => c.Kind).HasConversion<string>().HasMaxLength(20);
            change.Property(c => c.Action).HasConversion<string>().HasMaxLength(20);
            change.Property(c => c.ItemKey).HasMaxLength(8192);
            change.Property(c => c.Severity).HasConversion<string>().HasMaxLength(20);
            change.Property(c => c.Status).HasConversion<string>().HasMaxLength(20);
            change.Property(c => c.Summary).HasMaxLength(MaxSummary);
            change.Property(c => c.File).HasMaxLength(4096);
            change.Property(c => c.ResolvedBy).HasMaxLength(256);
            change.Property(c => c.Note).HasMaxLength(MaxNote);
            change.HasIndex(c => c.Status);
            change.HasIndex(c => new { c.Source, c.Status });
        });
    }
}
