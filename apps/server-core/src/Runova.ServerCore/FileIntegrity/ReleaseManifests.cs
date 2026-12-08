using System.IO.Compression;
using System.Text;
using System.Text.Unicode;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hosting;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// The manifest of each release (T032), written when a deploy makes it live: every file and link of
/// the revision folder, one gzipped row per release. The content of small text files is kept too,
/// gzipped under the stack's folder by hash (<c>originals/&lt;sha&gt;.gz</c>), so a changed file can
/// be shown as a diff against the release. Never the .env, whose values are secrets; never more
/// than <see cref="MaxOriginalsPerRelease"/> bytes a release. The originals go with the stack's folder.
/// </summary>
internal sealed partial class ReleaseManifests(
    IDbContextFactory<CoreDbContext> contexts,
    CoreDirectories directories,
    TimeProvider time,
    ILogger<ReleaseManifests> logger)
{
    public const int MaxOriginalBytes = 256 * 1024;

    public const long MaxOriginalsPerRelease = 32L * 1024 * 1024;

    public const string OriginalsFolder = "originals";

    public string StackFolder(Guid stackId) => StackOperations.StackFolderIn(directories.Stacks, stackId);

    public string RevisionFolder(Guid stackId, int number) => StackOperations.RevisionFolderIn(directories.Stacks, stackId, number);

    public async Task<FileManifestRecord> SaveAsync(Guid stackId, int number, string revisionFolder, CancellationToken cancellationToken)
    {
        var scan = await Task.Run(() => DiskScanner.Scan(revisionFolder, null, null, cancellationToken), cancellationToken);
        var kept = await Task.Run(() => KeepOriginals(stackId, revisionFolder, scan.Entries), cancellationToken);
        var row = new FileManifestRecord
        {
            StackId = stackId,
            Number = number,
            CreatedAt = time.GetUtcNow().ToUnixTimeMilliseconds(),
            Files = scan.Entries.Count,
            Bytes = scan.Bytes,
            OriginalsKept = kept,
            Data = ManifestCodec.Write(scan.Entries),
        };
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await db.FileManifests.Where(m => m.StackId == stackId && m.Number == number).ExecuteDeleteAsync(cancellationToken);
        db.FileManifests.Add(row);
        await db.SaveChangesAsync(cancellationToken);
        return row;
    }

    /// <summary>The release's entries, or null when it has no manifest (deployed before T032).</summary>
    public async Task<IReadOnlyList<ManifestEntry>?> LoadAsync(Guid stackId, int number, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var data = await db.FileManifests.AsNoTracking()
            .Where(m => m.StackId == stackId && m.Number == number)
            .Select(m => m.Data)
            .FirstOrDefaultAsync(cancellationToken);
        return data is null ? null : ManifestCodec.Read(data);
    }

    public async Task<bool> ExistsAsync(Guid stackId, int number, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await db.FileManifests.AnyAsync(m => m.StackId == stackId && m.Number == number, cancellationToken);
    }

    /// <summary>The release's copy of a file by its hash, when it was kept; null otherwise.</summary>
    public string? ReadOriginal(Guid stackId, string sha256)
    {
        if (!IsHash(sha256))
        {
            return null;
        }

        var path = Path.Combine(StackFolder(stackId), OriginalsFolder, sha256 + ".gz");
        try
        {
            using var gzip = new GZipStream(File.OpenRead(path), CompressionMode.Decompress);
            using var reader = new StreamReader(gzip, Encoding.UTF8);
            return reader.ReadToEnd();
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or InvalidDataException)
        {
            return null;
        }
    }

    /// <summary>Manifests whose release is gone (a deleted app or revision). Returns how many went.</summary>
    public async Task<int> SweepAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await db.FileManifests
            .Where(m => !db.StackRevisions.Any(r => r.StackId == m.StackId && r.Number == m.Number))
            .ExecuteDeleteAsync(cancellationToken);
    }

    private int KeepOriginals(Guid stackId, string revisionFolder, IReadOnlyList<ManifestEntry> entries)
    {
        var folder = Path.Combine(StackFolder(stackId), OriginalsFolder);
        long total = 0;
        var kept = 0;
        foreach (var entry in entries)
        {
            if (entry is not { Kind: ManifestEntryKind.File, Sha256: { } sha } || entry.Size > MaxOriginalBytes || entry.Path == StackOperations.EnvFileName)
            {
                continue;
            }

            if (total + entry.Size > MaxOriginalsPerRelease)
            {
                break;
            }

            try
            {
                // Read through the safe resolver: a link that appeared since the walk is not followed.
                if (SiteFilePaths.ResolveFile(revisionFolder, entry.Path) is not { } path)
                {
                    continue;
                }

                var bytes = File.ReadAllBytes(path);
                if (bytes.Length > MaxOriginalBytes || !IsText(bytes))
                {
                    continue;
                }

                Directory.CreateDirectory(folder);
                var target = Path.Combine(folder, sha + ".gz");
                if (!File.Exists(target))
                {
                    var part = target + ".part";
                    using (var gzip = new GZipStream(File.Create(part), CompressionLevel.Optimal))
                    {
                        gzip.Write(bytes);
                    }

                    File.Move(part, target, overwrite: true);
                }

                total += bytes.Length;
                kept++;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                LogOriginalSkipped(logger, entry.Path, error.Message);
            }
        }

        return kept;
    }

    /// <summary>UTF-8 with no NUL byte: what a diff can show.</summary>
    public static bool IsText(ReadOnlySpan<byte> bytes) => !bytes.Contains((byte)0) && Utf8.IsValid(bytes);

    private static bool IsHash(string value) => value is { Length: 64 } && value.All(char.IsAsciiHexDigitLower);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Could not keep the release copy of {Path}: {Reason}")]
    private static partial void LogOriginalSkipped(ILogger logger, string path, string reason);
}
