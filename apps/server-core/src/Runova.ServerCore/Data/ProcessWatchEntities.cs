using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Data;

// Suspicious processes (T038, D022): what the watch saw when it flagged a process.

/// <summary>
/// One flagged process, or the same command line coming back from new processes. ReasonsJson is a
/// JSON array of reason chips; SnapshotJson is the gzipped JSON of its container's tree at that
/// moment, command lines included as argument arrays.
/// </summary>
internal sealed class ProcessEvidenceRecord
{
    public long Id { get; set; }

    /// <summary>The alert's resource: process:&lt;container name&gt; or process:host.</summary>
    public required string Resource { get; set; }

    public string? ContainerId { get; set; }

    public string? ContainerName { get; set; }

    public string? Stack { get; set; }

    /// <summary>The latest process with this line.</summary>
    public int Pid { get; set; }

    public long StartTicks { get; set; }

    public required string ProcessName { get; set; }

    /// <summary>A hash of the scope, the rules, the program file and the arguments: the same line coming back.</summary>
    public required string Signature { get; set; }

    public required string ReasonsJson { get; set; }

    public required byte[] SnapshotJson { get; set; }

    public long FirstSeenAt { get; set; }

    public long LastSeenAt { get; set; }

    public int Occurrences { get; set; }

    public ProcessEvidenceStatus Status { get; set; }

    public string? ReviewedBy { get; set; }

    public long? ReviewedAt { get; set; }

    public string? Note { get; set; }

    /// <summary>Whether the open alert already names it.</summary>
    public bool Alerted { get; set; }
}

internal static class ProcessWatchModel
{
    public const int MaxNote = 500;

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<ProcessEvidenceRecord>(evidence =>
        {
            evidence.HasKey(e => e.Id);
            evidence.Property(e => e.Resource).HasMaxLength(300);
            evidence.Property(e => e.ContainerId).HasMaxLength(64);
            evidence.Property(e => e.ContainerName).HasMaxLength(256);
            evidence.Property(e => e.Stack).HasMaxLength(256);
            evidence.Property(e => e.ProcessName).HasMaxLength(64);
            evidence.Property(e => e.Signature).HasMaxLength(64);
            evidence.Property(e => e.ReasonsJson).HasMaxLength(4000);
            evidence.Property(e => e.Status).HasConversion<string>().HasMaxLength(20);
            evidence.Property(e => e.ReviewedBy).HasMaxLength(256);
            evidence.Property(e => e.Note).HasMaxLength(MaxNote);
            evidence.HasIndex(e => new { e.Resource, e.Status });
            evidence.HasIndex(e => e.Signature);
        });
    }
}
