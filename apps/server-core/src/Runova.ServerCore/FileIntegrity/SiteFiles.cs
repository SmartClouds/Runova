using System.Text;
using System.Text.Unicode;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Files;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// What the Files card reads and changes (T032): the site's status with the last check's changes
/// less what is expected, read-only previews of a changed file, and the expected list. A preview
/// is only of a path the last check listed: a disk path resolved under the release folder without
/// following a link, never the .env, or a container path read through the archive API, which
/// refuses a link. At most <see cref="PreviewBytes"/> bytes, returned as text for the app to show
/// escaped, or flagged as binary.
/// </summary>
internal sealed class SiteFiles(
    IDbContextFactory<CoreDbContext> contexts,
    SiteReleases sites,
    ReleaseManifests manifests,
    FileChecker checker,
    IDockerEngine engine,
    TimeProvider time)
{
    public const int PreviewBytes = 64 * 1024;

    public const int MaxExpectItems = 500;

    public async Task<SiteFilesInfo> StatusAsync(string siteId, CancellationToken cancellationToken)
    {
        var lookup = await LookupAsync(siteId, cancellationToken);
        var release = lookup.Release;
        var hasManifest = release is not null && await manifests.ExistsAsync(release.StackId, release.Number, cancellationToken);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var check = await db.FileChecks.AsNoTracking().FirstOrDefaultAsync(c => c.SiteId == siteId, cancellationToken);
        var rows = await db.FileExpectations.AsNoTracking().Where(e => e.SiteId == siteId).OrderBy(e => e.Path).ToListAsync(cancellationToken);
        var expected = rows.Select(FileIntegrityMapper.ToExpectation).ToList();
        var changes = Current(check, release)
            .Where(change => !ChangeFilter.Hidden(change.Source, change.Path, change.Script, change.Sha256, expected))
            .Select(FileIntegrityMapper.ToInfo)
            .ToArray();
        var coverage = release is null ? SiteFilesCoverage.None : hasManifest ? SiteFilesCoverage.ReleaseAndContainers : SiteFilesCoverage.ContainersOnly;
        return new SiteFilesInfo(
            siteId,
            coverage,
            hasManifest,
            changes,
            [.. rows.Select(FileIntegrityMapper.ToInfo)],
            release?.Number,
            release?.App,
            release?.DeployedAt,
            check?.CheckedAt,
            check?.Release,
            checker.Progress(siteId),
            check?.Problem,
            release is null ? null : manifests.RevisionFolder(release.StackId, release.Number));
    }

    public async Task<SiteFilePreview> PreviewAsync(SiteFilePreviewRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var lookup = await LookupAsync(request.SiteId, cancellationToken);
        if (lookup.Release is not { } release)
        {
            throw new FileCheckException("This website is not served by an app Runova deployed.");
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var check = await db.FileChecks.AsNoTracking().FirstOrDefaultAsync(c => c.SiteId == request.SiteId, cancellationToken);
        var change = Current(check, release).FirstOrDefault(c => c.Source == request.Source && c.Path == request.Path && (c.Source == SiteFileSource.Disk || c.Container == request.Container))
            ?? throw new FileCheckException("That file is not in the website's changes. Check the files again first.");
        return change.Source == SiteFileSource.Disk
            ? await PreviewDiskAsync(release, change, cancellationToken)
            : await PreviewContainerAsync(change, cancellationToken);
    }

    public async Task<ExpectSiteFilesResult> ExpectAsync(ExpectSiteFilesRequest request, string createdBy, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var problems = new List<string>();
        var reason = request.Reason?.Trim() ?? string.Empty;
        if (reason.Length == 0)
        {
            problems.Add("Say why these files are expected.");
        }
        else if (reason.Length > FileIntegrityModel.MaxReason || reason.Any(char.IsControl))
        {
            problems.Add($"The reason must be one line of at most {FileIntegrityModel.MaxReason} characters.");
        }

        var items = request.Items ?? [];
        if (items.Length == 0 || items.Length > MaxExpectItems)
        {
            problems.Add($"Pick between 1 and {MaxExpectItems} paths.");
        }

        foreach (var item in items)
        {
            if (item is null || !Enum.IsDefined(item.Source) || !ValidPath(item))
            {
                problems.Add($"\"{Clip(item?.Path)}\" is not a path of this website.");
            }
        }

        var lookup = await LookupAsync(request.SiteId, cancellationToken);
        if (problems.Count > 0)
        {
            return new ExpectSiteFilesResult([.. problems.Distinct()]);
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var check = await db.FileChecks.AsNoTracking().FirstOrDefaultAsync(c => c.SiteId == request.SiteId, cancellationToken);
        var found = Current(check, lookup.Release);
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        foreach (var item in items.DistinctBy(i => (i.Source, i.Path)))
        {
            // A disk file is expected with the content it has now, and shows again once that changes.
            var sha = item is { Source: SiteFileSource.Disk, Folder: false }
                ? found.FirstOrDefault(c => c.Source == SiteFileSource.Disk && c.Path == item.Path)?.Sha256
                : null;
            await db.FileExpectations.Where(e => e.SiteId == request.SiteId && e.Source == item.Source && e.Path == item.Path).ExecuteDeleteAsync(cancellationToken);
            db.FileExpectations.Add(FileIntegrityMapper.ToRecord(item, request.SiteId, sha, reason, createdBy, now));
        }

        await db.SaveChangesAsync(cancellationToken);
        return new ExpectSiteFilesResult([], await StatusAsync(request.SiteId, cancellationToken));
    }

    /// <summary>The path the expectation named, or null when there is no such expectation for the site.</summary>
    public async Task<string?> RemoveExpectationAsync(string siteId, long id, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var row = await db.FileExpectations.FirstOrDefaultAsync(e => e.SiteId == siteId && e.Id == id, cancellationToken);
        if (row is null)
        {
            return null;
        }

        db.FileExpectations.Remove(row);
        await db.SaveChangesAsync(cancellationToken);
        return row.Path;
    }

    /// <summary>Expectations and last checks of sites that are gone.</summary>
    public async Task SweepAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await db.FileChecks.Where(c => !db.Sites.Any(s => s.Id == c.SiteId)).ExecuteDeleteAsync(cancellationToken);
        await db.FileExpectations.Where(e => !db.Sites.Any(s => s.Id == e.SiteId)).ExecuteDeleteAsync(cancellationToken);
    }

    public static bool ValidPath(SiteFileExpectItem item) => item.Source == SiteFileSource.Disk
        ? SiteFilePaths.TryParse(item.Path, out _)
        : FilePaths.TryNormalize(item.Path, out var normalized) && normalized == item.Path;

    private async Task<SiteLookup> LookupAsync(string siteId, CancellationToken cancellationToken)
    {
        var lookup = await sites.FindAsync(siteId ?? string.Empty, cancellationToken);
        return lookup.Exists ? lookup : throw new FileCheckException("There is no such website.");
    }

    /// <summary>The last check's changes, when it compared the release the site serves now.</summary>
    private static IReadOnlyList<FoundChange> Current(FileCheckRecord? check, SiteRelease? release) =>
        check is not null && release is not null && check.StackId == release.StackId && check.Release == release.Number
            ? ManifestCodec.Read<FoundChange>(check.Changes)
            : [];

    private async Task<SiteFilePreview> PreviewDiskAsync(SiteRelease release, FoundChange change, CancellationToken cancellationToken)
    {
        if (change.Path == StackOperations.EnvFileName)
        {
            return new SiteFilePreview(change.Path, 0, false, false, Problem: "The .env holds the app's secrets, so it is not shown here.");
        }

        var manifest = await manifests.LoadAsync(release.StackId, release.Number, cancellationToken) ?? [];
        var before = manifest.FirstOrDefault(entry => entry.Path == (change.OldPath ?? change.Path));
        var original = change.Kind is SiteFileChangeKind.Changed or SiteFileChangeKind.Deleted && before?.Sha256 is { } sha
            ? manifests.ReadOriginal(release.StackId, sha)
            : null;
        if (change.Kind == SiteFileChangeKind.Deleted)
        {
            return new SiteFilePreview(change.Path, before?.Size ?? 0, false, false, Original: original, OriginalKept: original is not null, Problem: "The file is gone.");
        }

        var folder = manifests.RevisionFolder(release.StackId, release.Number);
        if (change.LinkTarget is not null || SiteFilePaths.ResolveFile(folder, change.Path) is not { } full)
        {
            return new SiteFilePreview(change.Path, 0, false, false, Problem: "This is a link or no longer a file; links are never followed.");
        }

        await using var stream = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        return await ReadAsync(change.Path, stream, stream.Length, original, cancellationToken);
    }

    private async Task<SiteFilePreview> PreviewContainerAsync(FoundChange change, CancellationToken cancellationToken)
    {
        if (change.Kind == SiteFileChangeKind.Deleted || change.Container is null)
        {
            return new SiteFilePreview(change.Path, 0, false, false, Problem: "The file is gone.");
        }

        try
        {
            await using var archive = await engine.GetArchiveAsync(change.Container, change.Path, cancellationToken);
            var file = await ArchiveUnwrap.ReadFirstFileAsync(archive, cancellationToken);
            await using var body = file.Body;
            return await ReadAsync(change.Path, body, file.Header.Size, null, cancellationToken);
        }
        catch (Exception error) when (error is FileOperationException or DockerPathNotFoundException or DockerNotFoundException or DockerRequestException or InvalidDataException)
        {
            return new SiteFilePreview(change.Path, 0, false, false, Problem: error is FileOperationException ? "This is a folder, a link or a special file, so it has no text to show." : "The container could not give the file.");
        }
    }

    private static async Task<SiteFilePreview> ReadAsync(string path, Stream stream, long size, string? original, CancellationToken cancellationToken)
    {
        var buffer = new byte[PreviewBytes];
        var read = await stream.ReadAtLeastAsync(buffer, buffer.Length, throwOnEndOfStream: false, cancellationToken);
        var bytes = buffer.AsSpan(0, read);
        var truncated = size > read;
        // A cut can end inside a character: only a whole one that is not UTF-8 makes it binary.
        var whole = truncated ? bytes[..Math.Max(0, read - 3)] : bytes;
        if (bytes.Contains((byte)0) || !Utf8.IsValid(whole))
        {
            return new SiteFilePreview(path, size, true, truncated, Original: original, OriginalKept: original is not null);
        }

        return new SiteFilePreview(path, size, false, truncated, Encoding.UTF8.GetString(bytes), original, original is not null);
    }

    private static string Clip(string? path) => path is null ? string.Empty : path.Length > 80 ? path[..80] + "..." : path;
}
