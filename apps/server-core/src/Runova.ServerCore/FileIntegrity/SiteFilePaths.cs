namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// Disk paths of a release folder (T032). A path from the app is relative, '/' between names, with
/// no empty, "." or ".." name, no control character, backslash or colon. It is resolved one name at
/// a time and refused at the first link, so no name and no link reaches outside the folder: a link
/// is never followed, even one that points inside.
/// </summary>
internal static class SiteFilePaths
{
    public const int MaxLength = 4096;

    public static bool TryParse(string? path, out string parsed)
    {
        parsed = string.Empty;
        if (string.IsNullOrEmpty(path) || path.Length > MaxLength)
        {
            return false;
        }

        foreach (var name in path.Split('/'))
        {
            if (name.Length == 0 || name == "." || name == ".." || name.Any(c => char.IsControl(c) || c == '\\' || c == ':'))
            {
                return false;
            }
        }

        parsed = path;
        return true;
    }

    /// <summary>The full path of a regular file inside the root, or null: a bad path, a missing file, a folder, or a link anywhere on the way.</summary>
    public static string? ResolveFile(string root, string path)
    {
        ArgumentNullException.ThrowIfNull(root);
        if (!TryParse(path, out var parsed) || IsLink(root) || !Directory.Exists(root))
        {
            return null;
        }

        var full = Path.GetFullPath(root);
        var current = full;
        var names = parsed.Split('/');
        for (var i = 0; i < names.Length; i++)
        {
            current = Path.Combine(current, names[i]);
            if (IsLink(current))
            {
                return null;
            }

            var last = i == names.Length - 1;
            if (last ? !File.Exists(current) : !Directory.Exists(current))
            {
                return null;
            }
        }

        // A backstop: nothing above lets a name climb, but the answer must stay inside whatever happens.
        return Path.GetFullPath(current).StartsWith(Path.TrimEndingDirectorySeparator(full) + Path.DirectorySeparatorChar, StringComparison.Ordinal) ? current : null;
    }

    /// <summary>
    /// The full path of the folder a file would go in, inside the root, or null: a bad path, a
    /// missing folder, or a link anywhere on the way (T036, to put a quarantined file back).
    /// </summary>
    public static string? ResolveParent(string root, string path)
    {
        ArgumentNullException.ThrowIfNull(root);
        if (!TryParse(path, out var parsed) || IsLink(root) || !Directory.Exists(root))
        {
            return null;
        }

        var full = Path.GetFullPath(root);
        var current = full;
        var names = parsed.Split('/');
        for (var i = 0; i < names.Length - 1; i++)
        {
            current = Path.Combine(current, names[i]);
            if (IsLink(current) || !Directory.Exists(current))
            {
                return null;
            }
        }

        var inside = Path.TrimEndingDirectorySeparator(full) + Path.DirectorySeparatorChar;
        var parent = Path.GetFullPath(current);
        return parent == full || parent.StartsWith(inside, StringComparison.Ordinal) ? current : null;
    }

    private static bool IsLink(string path)
    {
        try
        {
            var info = new FileInfo(path);
            return info.LinkTarget is not null || ((info.Exists || Directory.Exists(path)) && info.Attributes.HasFlag(FileAttributes.ReparsePoint));
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return true;
        }
    }
}
