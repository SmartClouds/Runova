using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Data;

// Files changed since the deployed release (T032): a manifest per release, the last check of each
// site, and the paths people marked as expected.

/// <summary>
/// The files of one release (a stack revision) as it was deployed: the entries as one gzipped JSON
/// array (<see cref="FileIntegrity.ManifestCodec"/>), so a big tree is one row.
/// </summary>
internal sealed class FileManifestRecord
{
    public Guid StackId { get; set; }

    public int Number { get; set; }

    public long CreatedAt { get; set; }

    public int Files { get; set; }

    public long Bytes { get; set; }

    /// <summary>Small text files whose content was kept for diffs.</summary>
    public int OriginalsKept { get; set; }

    public required byte[] Data { get; set; }
}

/// <summary>
/// The last check of a site: what it found before expectations are applied (gzipped JSON of
/// <see cref="FileIntegrity.FoundChange"/>), so marking a path as expected shows at once. One row per site.
/// </summary>
internal sealed class FileCheckRecord
{
    public required string SiteId { get; set; }

    public long CheckedAt { get; set; }

    public Guid? StackId { get; set; }

    public int? Release { get; set; }

    public required byte[] Changes { get; set; }

    /// <summary>The new scripts the open alert already names, as a JSON array of "source:path".</summary>
    public required string AlertedScripts { get; set; }

    public string? Problem { get; set; }
}

/// <summary>A path someone marked as expected for a site, with why.</summary>
internal sealed class FileExpectationRecord
{
    public long Id { get; set; }

    public required string SiteId { get; set; }

    public SiteFileSource Source { get; set; }

    public required string Path { get; set; }

    public bool Folder { get; set; }

    /// <summary>A disk file's content when it was marked; the file shows again once it changes.</summary>
    public string? Sha256 { get; set; }

    public required string Reason { get; set; }

    public required string CreatedBy { get; set; }

    public long CreatedAt { get; set; }
}

internal static class FileIntegrityModel
{
    public const int MaxReason = 200;

    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<FileManifestRecord>(manifest => manifest.HasKey(m => new { m.StackId, m.Number }));
        builder.Entity<FileCheckRecord>(check =>
        {
            check.HasKey(c => c.SiteId);
            check.Property(c => c.SiteId).HasMaxLength(63);
            check.Property(c => c.AlertedScripts).HasMaxLength(20_000);
            check.Property(c => c.Problem).HasMaxLength(1000);
        });
        builder.Entity<FileExpectationRecord>(expectation =>
        {
            expectation.HasKey(e => e.Id);
            expectation.Property(e => e.SiteId).HasMaxLength(63);
            expectation.Property(e => e.Source).HasConversion<string>().HasMaxLength(20);
            expectation.Property(e => e.Path).HasMaxLength(4096);
            expectation.Property(e => e.Sha256).HasMaxLength(64);
            expectation.Property(e => e.Reason).HasMaxLength(MaxReason);
            expectation.Property(e => e.CreatedBy).HasMaxLength(256);
            expectation.HasIndex(e => new { e.SiteId, e.Source, e.Path }).IsUnique();
        });
    }
}
