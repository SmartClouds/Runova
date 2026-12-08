using Tapper;

namespace Runova.ServerCore.Contracts;

// Files changed since the deployed release (T032). Every release deploy saves a manifest of its
// folder; a check compares the folder with it, and the site's containers with their images
// (docker diff). A site's release is the live revision of the app that publishes its port.

/// <summary>Where a changed file is: the release folder on the server's disk, or a container's own layer.</summary>
[TranspilationSource]
public enum SiteFileSource
{
    Disk,
    Container,
}

[TranspilationSource]
public enum SiteFileChangeKind
{
    Added,
    Changed,
    Deleted,

    /// <summary>The same content under another name: OldPath is where it was.</summary>
    Renamed,

    /// <summary>Only the permissions changed.</summary>
    ModeChanged,
}

/// <summary>What a check of the site can see.</summary>
[TranspilationSource]
public enum SiteFilesCoverage
{
    /// <summary>The release folder against its manifest, and the containers' changes.</summary>
    ReleaseAndContainers,

    /// <summary>Only the containers' changes: the release has no project files, or no manifest yet.</summary>
    ContainersOnly,

    /// <summary>The site is not served by an app Runova deployed (a URL, a redirect, a port nothing deployed publishes).</summary>
    None,
}

/// <summary>
/// One change. A disk path is relative to the release folder ("files/index.php"); a container path
/// is absolute inside the container. Script is set for a script or an executable (by extension,
/// shebang or the exec bit). Mode is the permission bits. LinkOutside is set for a link whose
/// target leaves the release folder; links are never followed.
/// </summary>
[TranspilationSource]
public sealed record SiteFileChangeInfo(
    SiteFileSource Source,
    SiteFileChangeKind Kind,
    string Path,
    bool Script,
    string? Container = null,
    string? OldPath = null,
    long? Size = null,
    int? Mode = null,
    int? OldMode = null,
    string? LinkTarget = null,
    bool LinkOutside = false);

/// <summary>A check that is running: Done of Total in the named phase.</summary>
[TranspilationSource]
public sealed record SiteFilesProgress(string Phase, int Done, int Total);

/// <summary>A path someone said is expected, with why. A folder hides what changes inside it, but never a new script.</summary>
[TranspilationSource]
public sealed record SiteFileExpectationInfo(
    long Id,
    SiteFileSource Source,
    string Path,
    bool Folder,
    string Reason,
    string CreatedBy,
    long CreatedAtUnixMs);

/// <summary>
/// The site's Files card. Release is the live revision number of App, deployed at
/// DeployedAtUnixMs. HasManifest is false for a release deployed before manifests were kept.
/// Changes are what the last check found, less what is expected; CheckedRelease is the release it
/// compared with. Running is set while a check runs. Problem says why the last check failed.
/// ReleaseFolder is the release's folder on the server, for opening a disk path in Files.
/// </summary>
[TranspilationSource]
public sealed record SiteFilesInfo(
    string SiteId,
    SiteFilesCoverage Coverage,
    bool HasManifest,
    SiteFileChangeInfo[] Changes,
    SiteFileExpectationInfo[] Expected,
    int? Release = null,
    string? App = null,
    long? DeployedAtUnixMs = null,
    long? CheckedAtUnixMs = null,
    int? CheckedRelease = null,
    SiteFilesProgress? Running = null,
    string? Problem = null,
    string? ReleaseFolder = null);

/// <summary>A changed file to read. Container names the container for a container path.</summary>
[TranspilationSource]
public sealed record SiteFilePreviewRequest(string SiteId, SiteFileSource Source, string Path, string? Container = null);

/// <summary>
/// The start of a file as text, read-only. Text is null for a binary file or one that is gone.
/// Truncated when the file is larger than the cap. Original is the release's copy of a changed
/// disk file when the core kept one (small text files only).
/// </summary>
[TranspilationSource]
public sealed record SiteFilePreview(
    string Path,
    long Size,
    bool Binary,
    bool Truncated,
    string? Text = null,
    string? Original = null,
    bool OriginalKept = false,
    string? Problem = null);

/// <summary>
/// A path to mark as expected. Folder for a folder, whose changes then stop showing (new scripts
/// excepted). A container path counts in every container of the site.
/// </summary>
[TranspilationSource]
public sealed record SiteFileExpectItem(SiteFileSource Source, string Path, bool Folder = false);

/// <summary>Marks paths as expected. The reason is required and lands in the audit trail.</summary>
[TranspilationSource]
public sealed record ExpectSiteFilesRequest(string SiteId, SiteFileExpectItem[] Items, string Reason);

/// <summary>Saved when Problems is empty.</summary>
[TranspilationSource]
public sealed record ExpectSiteFilesResult(string[] Problems, SiteFilesInfo? Files = null);
