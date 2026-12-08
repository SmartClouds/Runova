using System.Security.Cryptography;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>A check that could not run, with the words to show.</summary>
internal sealed class FileCheckException(string message) : Exception(message);

/// <summary>A release folder as it is: its entries sorted by path, how many files were read to hash them, and their total size.</summary>
internal sealed record ScanResult(IReadOnlyList<ManifestEntry> Entries, int Hashed, long Bytes);

/// <summary>
/// Walks a release folder (T032): files with their size, SHA-256, mode and last write time, links
/// with their target. A link is never followed, into a folder or to a file. The core's own files at
/// the top (the loopback override, a release image being downloaded) are left out. Given what was
/// known before, a file whose size and time did not move keeps its known hash and is not read: that
/// keeps the hourly check cheap, at the price of missing content changed with both put back.
/// An empty file is never opened, so a FIFO or a device (which stat as empty) cannot stall the walk.
/// </summary>
internal static class DiskScanner
{
    public const int DefaultMaxEntries = 200_000;

    /// <summary>The core's own files at the top of a release folder, never part of the app.</summary>
    public static readonly IReadOnlyCollection<string> SkippedAtTop = [LoopbackOverride.FileName, StackOperations.ReleaseDownloadFileName];

    private static readonly string _emptySha = Convert.ToHexStringLower(SHA256.HashData([]));

    /// <param name="progress">Told the number of files done after each one.</param>
    public static ScanResult Scan(
        string root,
        IReadOnlyDictionary<string, ManifestEntry>? known,
        Action<int>? progress,
        CancellationToken cancellationToken,
        int maxEntries = DefaultMaxEntries)
    {
        ArgumentNullException.ThrowIfNull(root);
        var top = new DirectoryInfo(root);
        if (!top.Exists || top.LinkTarget is not null)
        {
            throw new FileCheckException("The release folder is missing.");
        }

        var entries = new List<ManifestEntry>();
        var hashed = 0;
        foreach (var (path, info) in FolderWalker.Walk(top, SkippedAtTop, cancellationToken))
        {
            if (info.LinkTarget is { } target)
            {
                Add(entries, new ManifestEntry(path, ManifestEntryKind.Link, 0, null, null, Mtime(info), target), maxEntries);
            }
            else if (info is FileInfo file)
            {
                var size = file.Length;
                var mtime = Mtime(file);
                string sha;
                if (known is not null && known.TryGetValue(path, out var before) && before is { Kind: ManifestEntryKind.File, Sha256: not null } && before.Size == size && before.MtimeMs == mtime)
                {
                    sha = before.Sha256;
                }
                else
                {
                    sha = size == 0 ? _emptySha : Hash(file.FullName, cancellationToken);
                    hashed++;
                }

                Add(entries, new ManifestEntry(path, ManifestEntryKind.File, size, sha, FileModes.Of(file.FullName), mtime), maxEntries);
                progress?.Invoke(entries.Count);
            }
        }

        entries.Sort((a, b) => string.CompareOrdinal(a.Path, b.Path));
        return new ScanResult(entries, hashed, entries.Sum(entry => entry.Size));
    }

    public static string Hash(string path, CancellationToken cancellationToken)
    {
        using var stream = new FileStream(path, new FileStreamOptions { Mode = FileMode.Open, Access = FileAccess.Read, Share = FileShare.ReadWrite | FileShare.Delete, BufferSize = 0 });
        using var hash = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[81920];
        int read;
        while ((read = stream.Read(buffer)) > 0)
        {
            cancellationToken.ThrowIfCancellationRequested();
            hash.AppendData(buffer, 0, read);
        }

        return Convert.ToHexStringLower(hash.GetHashAndReset());
    }

    private static void Add(List<ManifestEntry> entries, ManifestEntry entry, int maxEntries)
    {
        if (entries.Count >= maxEntries)
        {
            throw new FileCheckException($"The release folder holds more than {maxEntries} files, too many to check.");
        }

        entries.Add(entry);
    }

    private static long Mtime(FileSystemInfo info) => new DateTimeOffset(info.LastWriteTimeUtc).ToUnixTimeMilliseconds();
}

/// <summary>
/// Walks a folder one level at a time (T032, T036): every file and link under it with its path
/// relative to the root, '/' between names. A link is reported and never followed, into a folder
/// or to a file, so the walk cannot leave the root. Names in skippedAtTop are left out at the top.
/// </summary>
internal static class FolderWalker
{
    private static readonly EnumerationOptions _oneLevel = new()
    {
        RecurseSubdirectories = false,
        IgnoreInaccessible = true,
        AttributesToSkip = 0,
        ReturnSpecialDirectories = false,
    };

    public static IEnumerable<(string Path, FileSystemInfo Info)> Walk(DirectoryInfo top, IReadOnlyCollection<string> skippedAtTop, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(top);
        ArgumentNullException.ThrowIfNull(skippedAtTop);
        var pending = new Stack<(DirectoryInfo Folder, string Prefix)>();
        pending.Push((top, string.Empty));
        while (pending.TryPop(out var item))
        {
            foreach (var info in item.Folder.EnumerateFileSystemInfos("*", _oneLevel))
            {
                cancellationToken.ThrowIfCancellationRequested();
                if (item.Prefix.Length == 0 && skippedAtTop.Contains(info.Name, StringComparer.Ordinal))
                {
                    continue;
                }

                var path = item.Prefix + info.Name;
                if (info.LinkTarget is null && info is DirectoryInfo folder)
                {
                    pending.Push((folder, path + "/"));
                }
                else
                {
                    yield return (path, info);
                }
            }
        }
    }
}

/// <summary>Permission bits of a file, where the platform has them (not on Windows). A link's own mode is not read.</summary>
internal static class FileModes
{
    public static int? Of(string path)
    {
        if (OperatingSystem.IsWindows())
        {
            return null;
        }

        try
        {
            return (int)File.GetUnixFileMode(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
