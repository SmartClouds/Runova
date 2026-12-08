using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>One line of the Docker changes API (docker diff): a path in the container and what happened to it.</summary>
internal sealed record ContainerChange(string Path, SiteFileChangeKind Kind);

/// <summary>A path marked as expected. Sha256 is the content a disk file had when it was marked; it shows again once that changes.</summary>
internal sealed record Expectation(SiteFileSource Source, string Path, bool Folder, string? Sha256);

/// <summary>
/// What a check leaves out (T032): folders Docker lists only because something inside them changed,
/// container noise and what someone marked as expected. A folder and the noise list never hide a
/// new script; only that exact path marked as expected does.
/// </summary>
internal static class ChangeFilter
{
    /// <summary>Container folders that change on their own while an app runs.</summary>
    public static readonly string[] NoiseFolders =
    [
        "/tmp", "/var/tmp", "/run", "/var/run", "/var/log", "/var/cache", "/root/.cache", "/proc", "/dev", "/sys",
    ];

    /// <summary>Endings of files that come and go while an app runs.</summary>
    public static readonly string[] NoiseEndings = [".pid", ".sock"];

    /// <summary>The changes left once the folders above another change are dropped.</summary>
    public static IReadOnlyList<ContainerChange> Files(IEnumerable<ContainerChange> changes)
    {
        ArgumentNullException.ThrowIfNull(changes);
        var all = changes.ToList();
        var paths = all.Select(change => change.Path).ToHashSet(StringComparer.Ordinal);
        var folders = new HashSet<string>(StringComparer.Ordinal);
        foreach (var path in paths)
        {
            for (var cut = path.LastIndexOf('/'); cut > 0; cut = path.LastIndexOf('/', cut - 1))
            {
                var parent = path[..cut];
                if (paths.Contains(parent) && !folders.Add(parent))
                {
                    break;
                }
            }
        }

        return [.. all.Where(change => !folders.Contains(change.Path))];
    }

    public static bool IsNoise(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        if (NoiseFolders.Any(folder => Under(path, folder)) || NoiseEndings.Any(ending => path.EndsWith(ending, StringComparison.Ordinal)))
        {
            return true;
        }

        // Anyone's cache: /home/<user>/.cache.
        var parts = path.Split('/');
        return parts is ["", "home", _, ".cache", ..];
    }

    /// <summary>Whether a change stays out of the list.</summary>
    /// <param name="sha">The content now, for a disk file; null when it is gone.</param>
    public static bool Hidden(SiteFileSource source, string path, bool script, string? sha, IReadOnlyList<Expectation> expected)
    {
        ArgumentNullException.ThrowIfNull(path);
        ArgumentNullException.ThrowIfNull(expected);
        foreach (var expectation in expected)
        {
            if (expectation.Source != source)
            {
                continue;
            }

            if (!expectation.Folder && expectation.Path == path)
            {
                return source == SiteFileSource.Container || expectation.Sha256 == sha;
            }
        }

        if (script)
        {
            return false;
        }

        return expected.Any(expectation => expectation.Source == source && expectation.Folder && Under(path, expectation.Path))
            || (source == SiteFileSource.Container && IsNoise(path));
    }

    /// <summary>The folder itself or anything below it. "/" holds every absolute path.</summary>
    public static bool Under(string path, string folder)
    {
        ArgumentNullException.ThrowIfNull(path);
        ArgumentNullException.ThrowIfNull(folder);
        if (folder == "/")
        {
            return path.StartsWith('/');
        }

        return path == folder || (path.Length > folder.Length && path[folder.Length] == '/' && path.StartsWith(folder, StringComparison.Ordinal));
    }
}
