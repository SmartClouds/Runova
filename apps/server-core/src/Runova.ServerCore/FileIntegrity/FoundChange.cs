using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// A change a check found, as kept with the site's last check: the wire's
/// <see cref="SiteFileChangeInfo"/> plus the content's hash (a disk file's, for expectations that
/// hold only while the content does).
/// </summary>
internal sealed record FoundChange(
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
    bool LinkOutside = false,
    string? Sha256 = null);
