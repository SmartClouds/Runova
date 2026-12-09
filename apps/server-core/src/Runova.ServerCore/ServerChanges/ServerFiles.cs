using System.Runtime.InteropServices;
using Runova.ServerCore.MalwareScan;

namespace Runova.ServerCore.ServerChanges;

/// <summary>
/// What lstat says about a path: enough to tell a file moved without reading it (size, times and
/// inode), and the owner and mode an undo has to keep. Times are nanoseconds since 1970.
/// </summary>
internal sealed record ServerFileStat(
    long Size,
    long ModifiedNs,
    long ChangedNs,
    long Inode,
    int Mode,
    int Uid,
    int Gid,
    ServerFileType Type)
{
    public const int SetUid = 0b100_000_000_000;
    public const int SetGid = 0b010_000_000_000;

    /// <summary>The permission bits with SUID, SGID and sticky, without the file type.</summary>
    public int Permissions => Mode & 0b111_111_111_111;

    public bool IsSetId => Type == ServerFileType.File && (Mode & (SetUid | SetGid)) != 0;

    /// <summary>One string that changes whenever the file is written, renamed over or given another owner or mode.</summary>
    public string Stamp => FormattableString.Invariant($"{Type}:{Size}:{ModifiedNs}:{ChangedNs}:{Inode}:{Mode}:{Uid}:{Gid}");
}

internal enum ServerFileType
{
    File,
    Directory,
    Link,
    Other,
}

/// <summary>
/// The server's files as the Server changes check reads them (T037). Rooted, so tests use a folder
/// of fixtures; the DevHost keeps a pretend server in memory.
/// </summary>
internal interface IServerFiles
{
    /// <summary>lstat: a link is described, not followed. Null when nothing is there.</summary>
    ServerFileStat? Stat(string path);

    /// <summary>The file's bytes, or null when it is missing, unreadable or bigger than <paramref name="maxBytes"/> (then <paramref name="tooBig"/>).</summary>
    byte[]? Read(string path, int maxBytes, out bool tooBig);

    /// <summary>The names in a folder, sorted; empty when it is missing or unreadable.</summary>
    IReadOnlyList<string> List(string folder);

    /// <summary>Where a link points, or null.</summary>
    string? LinkTarget(string path);

    /// <summary>
    /// Replaces a regular file in one step and keeps its owner, group and mode: a temporary file in
    /// the same folder, flushed to disk, given the old owner and mode, then renamed over it. Refused
    /// when the file or its folder is a link, or when the file no longer matches <paramref name="expected"/>.
    /// </summary>
    void Replace(string path, byte[] content, ServerFileStat expected);
}

/// <summary>The real server. The core runs as root, so it reads /etc/shadow and every home folder.</summary>
internal sealed partial class LinuxServerFiles(IFileOwners owners, string root = "/") : IServerFiles
{
    private const int AtFdCwd = -100;
    private const int AtSymlinkNoFollow = 0x100;
    private const uint StatxBasicStats = 0x7ff;
    private const int TypeMask = 0xF000;

    public ServerFileStat? Stat(string path)
    {
        var mapped = Map(path);
        return OperatingSystem.IsWindows() ? StatPortable(mapped) : StatLinux(mapped);
    }

    public byte[]? Read(string path, int maxBytes, out bool tooBig)
    {
        tooBig = false;
        try
        {
            using var file = new FileStream(Map(path), FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            if (file.Length > maxBytes)
            {
                tooBig = true;
                return null;
            }

            var buffer = new byte[maxBytes + 1];
            var total = 0;
            int read;
            while (total < buffer.Length && (read = file.Read(buffer, total, buffer.Length - total)) > 0)
            {
                total += read;
            }

            if (total > maxBytes)
            {
                tooBig = true;
                return null;
            }

            return buffer[..total];
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public IReadOnlyList<string> List(string folder)
    {
        try
        {
            var names = new DirectoryInfo(Map(folder)).EnumerateFileSystemInfos().Select(entry => entry.Name).ToList();
            names.Sort(StringComparer.Ordinal);
            return names;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    public string? LinkTarget(string path)
    {
        try
        {
            return new FileInfo(Map(path)).LinkTarget;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public void Replace(string path, byte[] content, ServerFileStat expected)
    {
        ArgumentNullException.ThrowIfNull(content);
        ArgumentNullException.ThrowIfNull(expected);
        var folderPath = path[..path.LastIndexOf('/')];
        if (folderPath.Length > 0 && Stat(folderPath) is not { Type: ServerFileType.Directory })
        {
            throw new IOException($"The folder of {path} is a link or missing, so the core leaves it alone.");
        }

        var now = Stat(path);
        if (now is not { Type: ServerFileType.File })
        {
            throw new IOException($"{path} is no longer a plain file, so the core leaves it alone.");
        }

        if (now.Stamp != expected.Stamp)
        {
            throw new IOException($"{path} changed while the core was reading it. Try again.");
        }

        var target = Map(path);
        var temporary = Path.Combine(Path.GetDirectoryName(target)!, $".{Path.GetFileName(target)}.runova-{Guid.NewGuid():N}");
        try
        {
            var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
            if (!OperatingSystem.IsWindows())
            {
                options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
            }

            using (var stream = new FileStream(temporary, options))
            {
                stream.Write(content);
                stream.Flush(flushToDisk: true);
            }

            // The owner first: chown clears SUID and SGID, so the mode goes on after it.
            owners.Change(temporary, now.Uid, now.Gid);
            if (!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(temporary, (UnixFileMode)now.Permissions);
            }

            File.Move(temporary, target, overwrite: true);
        }
        catch
        {
            File.Delete(temporary);
            throw;
        }
    }

    private static ServerFileStat? StatPortable(string mapped)
    {
        FileSystemInfo info = Directory.Exists(mapped) ? new DirectoryInfo(mapped) : new FileInfo(mapped);
        if (!info.Exists)
        {
            return null;
        }

        var type = info.LinkTarget is not null ? ServerFileType.Link
            : info is DirectoryInfo ? ServerFileType.Directory
            : ServerFileType.File;
        var modified = (info.LastWriteTimeUtc - DateTime.UnixEpoch).Ticks * 100;
        var size = info is FileInfo file && type == ServerFileType.File ? file.Length : 0;
        var mode = type == ServerFileType.Directory ? 0x4000 | 0b111_101_101 : 0x8000 | 0b110_100_100;
        return new ServerFileStat(size, modified, modified, 0, mode, 0, 0, type);
    }

    private static ServerFileStat? StatLinux(string mapped)
    {
        if (Statx(AtFdCwd, mapped, AtSymlinkNoFollow, StatxBasicStats, out var stat) != 0)
        {
            return null;
        }

        var type = (stat.Mode & TypeMask) switch
        {
            0x8000 => ServerFileType.File,
            0x4000 => ServerFileType.Directory,
            0xA000 => ServerFileType.Link,
            _ => ServerFileType.Other,
        };
        return new ServerFileStat(
            (long)stat.Size,
            (stat.ModifiedSeconds * 1_000_000_000) + stat.ModifiedNanoseconds,
            (stat.ChangedSeconds * 1_000_000_000) + stat.ChangedNanoseconds,
            unchecked((long)stat.Inode),
            stat.Mode,
            unchecked((int)stat.Uid),
            unchecked((int)stat.Gid),
            type);
    }

    private string Map(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        if (!path.StartsWith('/') || path.Split('/').Contains(".."))
        {
            throw new ArgumentException("Server paths are absolute, without '..'.", nameof(path));
        }

        return root == "/" ? path : Path.Combine(root, path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar));
    }

    // statx(2): the same layout on every architecture, unlike struct stat. glibc 2.28 and later.
    [LibraryImport("libc", EntryPoint = "statx", SetLastError = true, StringMarshalling = StringMarshalling.Utf8)]
    private static partial int Statx(int directory, string path, int flags, uint mask, out StatxBuffer buffer);

    [StructLayout(LayoutKind.Explicit, Size = 256)]
    private struct StatxBuffer
    {
        [FieldOffset(20)]
        public uint Uid;

        [FieldOffset(24)]
        public uint Gid;

        [FieldOffset(28)]
        public ushort Mode;

        [FieldOffset(32)]
        public ulong Inode;

        [FieldOffset(40)]
        public ulong Size;

        [FieldOffset(96)]
        public long ChangedSeconds;

        [FieldOffset(104)]
        public uint ChangedNanoseconds;

        [FieldOffset(112)]
        public long ModifiedSeconds;

        [FieldOffset(120)]
        public uint ModifiedNanoseconds;
    }
}
