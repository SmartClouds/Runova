using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.FileIntegrity;

internal enum ManifestEntryKind
{
    File,

    /// <summary>A symbolic link, recorded with its target as written and never followed.</summary>
    Link,
}

/// <summary>
/// One file or link of a release folder. Path is relative to the folder with '/' between names,
/// exactly as on disk. Sha256 is lowercase hex, null for a link. Mode is the permission bits, null
/// where the platform has none. MtimeMs is the last write time, used to skip hashing what did not move.
/// </summary>
internal sealed record ManifestEntry(string Path, ManifestEntryKind Kind, long Size, string? Sha256, int? Mode, long MtimeMs, string? LinkTarget = null);

/// <summary>A difference between the release and now. Before and After are the entries on each side, when there is one.</summary>
internal sealed record FileDiff(SiteFileChangeKind Kind, string Path, ManifestEntry? Before, ManifestEntry? After, string? OldPath = null);

/// <summary>
/// Compares two manifests (T032). Paths compare ordinally, as data: a name that looks like a
/// traversal is only ever that name. The same content under a new name is a rename when exactly
/// one file left with that hash and exactly one arrived with it; otherwise they stay a deletion and
/// an addition. Empty files never pair, since every empty file has the same hash.
/// </summary>
internal static class ManifestDiff
{
    private const int PermissionBits = 0xFFF;

    public static IReadOnlyList<FileDiff> Compare(IEnumerable<ManifestEntry> release, IEnumerable<ManifestEntry> now)
    {
        ArgumentNullException.ThrowIfNull(release);
        ArgumentNullException.ThrowIfNull(now);
        var before = ByPath(release);
        var after = ByPath(now);
        var diffs = new List<FileDiff>();
        var deleted = new List<ManifestEntry>();
        foreach (var (path, old) in before)
        {
            if (!after.TryGetValue(path, out var current))
            {
                deleted.Add(old);
            }
            else if (old.Kind != current.Kind || old.Sha256 != current.Sha256 || old.LinkTarget != current.LinkTarget || old.Size != current.Size)
            {
                diffs.Add(new FileDiff(SiteFileChangeKind.Changed, path, old, current));
            }
            else if (old.Mode is int was && current.Mode is int @is && (was & PermissionBits) != (@is & PermissionBits))
            {
                diffs.Add(new FileDiff(SiteFileChangeKind.ModeChanged, path, old, current));
            }
        }

        var added = after.Values.Where(entry => !before.ContainsKey(entry.Path)).ToList();
        var left = Unique(deleted);
        var arrived = Unique(added);
        foreach (var (hash, from) in left)
        {
            if (arrived.TryGetValue(hash, out var to))
            {
                diffs.Add(new FileDiff(SiteFileChangeKind.Renamed, to.Path, from, to, from.Path));
                deleted.Remove(from);
                added.Remove(to);
            }
        }

        diffs.AddRange(deleted.Select(entry => new FileDiff(SiteFileChangeKind.Deleted, entry.Path, entry, null)));
        diffs.AddRange(added.Select(entry => new FileDiff(SiteFileChangeKind.Added, entry.Path, null, entry)));
        diffs.Sort((a, b) => string.CompareOrdinal(a.Path, b.Path));
        return diffs;
    }

    /// <summary>
    /// Whether a link at Path (relative to the release folder) points outside it. An absolute or
    /// empty target always does; a relative one is walked from the link's folder, and leaves once a
    /// ".." climbs above the root. Only '/' separates names, as on Linux. Another link on the way
    /// is not looked at: links are never followed, so this only names where the link points.
    /// </summary>
    public static bool LeavesRoot(string path, string target)
    {
        ArgumentNullException.ThrowIfNull(path);
        // A Windows drive or share path is absolute too wherever the folder came from.
        if (string.IsNullOrEmpty(target) || target[0] is '/' or '\\' || (target.Length >= 2 && char.IsAsciiLetter(target[0]) && target[1] == ':' && (target.Length == 2 || target[2] is '/' or '\\')))
        {
            return true;
        }

        var depth = path.Split('/').Length - 1;
        foreach (var name in target.Split('/'))
        {
            if (name == "..")
            {
                depth--;
                if (depth < 0)
                {
                    return true;
                }
            }
            else if (name.Length > 0 && name != ".")
            {
                depth++;
            }
        }

        return false;
    }

    private static Dictionary<string, ManifestEntry> ByPath(IEnumerable<ManifestEntry> entries)
    {
        var map = new Dictionary<string, ManifestEntry>(StringComparer.Ordinal);
        foreach (var entry in entries)
        {
            map[entry.Path] = entry;
        }

        return map;
    }

    /// <summary>Files whose hash no other file on the same side shares, by hash.</summary>
    private static Dictionary<string, ManifestEntry> Unique(IEnumerable<ManifestEntry> entries) =>
        entries
            .Where(entry => entry is { Kind: ManifestEntryKind.File, Sha256: not null, Size: > 0 })
            .GroupBy(entry => entry.Sha256!, StringComparer.Ordinal)
            .Where(group => group.Count() == 1)
            .ToDictionary(group => group.Key, group => group.Single(), StringComparer.Ordinal);
}
