using System.Globalization;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Platform;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>
/// The real /proc (T038, D020): one walk over every numeric folder. A process that ends during the
/// walk is skipped. Connections are read once per network namespace and matched to each process by
/// its socket inodes. User names come from the host's passwd, or the container's own one for a
/// container process. Reading another process's fd and root needs root, which the core is.
/// </summary>
internal sealed class LinuxProcReader(ProcessWatchOptions options) : IProcReader
{
    private const string Root = "/proc";

    public Task<ProcTable> ReadAsync(CancellationToken cancellationToken)
    {
        if (!OperatingSystem.IsLinux() || !File.Exists("/proc/stat"))
        {
            return Task.FromResult(ProcTable.Unavailable("Process watch needs Linux: this system has no /proc."));
        }

        long bootMs;
        try
        {
            bootMs = ProcParsers.ParseBootTime(File.ReadAllText("/proc/stat")) * 1000;
        }
        catch (Exception error) when (error is IOException or FormatException or UnauthorizedAccessException)
        {
            return Task.FromResult(ProcTable.Unavailable("Process watch could not read /proc/stat."));
        }

        var raw = new List<(ProcEntry Entry, long? NetNs, List<long> Sockets)>();
        foreach (var folder in Directory.EnumerateDirectories(Root))
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (raw.Count >= options.MaxProcesses)
            {
                break;
            }

            if (!int.TryParse(Path.GetFileName(folder), NumberStyles.None, CultureInfo.InvariantCulture, out var pid)
                || ReadProcess(pid) is not { } read)
            {
                continue;
            }

            raw.Add(read);
        }

        // net/tcp and tcp6 once per network namespace, read through any process in it.
        var connections = new Dictionary<long, Dictionary<long, TcpEntry>>();
        foreach (var (entry, netNs, sockets) in raw)
        {
            if (netNs is { } ns && sockets.Count > 0 && !connections.ContainsKey(ns))
            {
                var root = Path.Combine(Root, entry.Pid.ToString(CultureInfo.InvariantCulture), "net");
                var table = new Dictionary<long, TcpEntry>();
                foreach (var line in ProcNet.ParseTcp(Read(Path.Combine(root, "tcp"))).Concat(ProcNet.ParseTcp(Read(Path.Combine(root, "tcp6")))))
                {
                    table.TryAdd(line.Inode, line);
                }

                connections[ns] = table;
            }
        }

        var users = new Dictionary<string, IReadOnlyDictionary<int, string>>(StringComparer.Ordinal)
        {
            [string.Empty] = ProcFormats.ParsePasswd(Read("/etc/passwd")),
        };
        var processes = new List<ProcEntry>(raw.Count);
        foreach (var (entry, netNs, sockets) in raw)
        {
            var scope = entry.ContainerId ?? string.Empty;
            if (!users.TryGetValue(scope, out var names))
            {
                users[scope] = names = ProcFormats.ParsePasswd(Read(Path.Combine(Root, entry.Pid.ToString(CultureInfo.InvariantCulture), "root/etc/passwd")));
            }

            var own = netNs is { } ns && connections.TryGetValue(ns, out var table)
                ? sockets.Where(table.ContainsKey).Select(inode => table[inode]).Select(t => new ProcConnection(t.Local, t.Remote, t.Established)).ToList()
                : [];
            processes.Add(entry with
            {
                User = entry.Uid is { } uid && names.TryGetValue(uid, out var name) ? name : entry.User,
                Connections = own,
            });
        }

        return Task.FromResult(new ProcTable(processes, bootMs));
    }

    private static (ProcEntry Entry, long? NetNs, List<long> Sockets)? ReadProcess(int pid)
    {
        var folder = Path.Combine(Root, pid.ToString(CultureInfo.InvariantCulture));
        if (ProcFormats.ParseStat(Read(Path.Combine(folder, "stat"))) is not { } stat)
        {
            return null;
        }

        var (argv, truncated) = ReadCmdline(Path.Combine(folder, "cmdline"));
        string? exe = null;
        var deleted = false;
        if (Link(Path.Combine(folder, "exe")) is { } link)
        {
            (exe, deleted) = ProcFormats.ParseExe(link);
        }

        long? netNs = null;
        if (Link(Path.Combine(folder, "ns/net")) is { } ns
            && ns.StartsWith("net:[", StringComparison.Ordinal)
            && long.TryParse(ns["net:[".Length..^1], NumberStyles.None, CultureInfo.InvariantCulture, out var nsInode))
        {
            netNs = nsInode;
        }

        var sockets = new List<long>();
        try
        {
            foreach (var fd in Directory.EnumerateFileSystemEntries(Path.Combine(folder, "fd")))
            {
                if (Link(fd) is { } target
                    && target.StartsWith("socket:[", StringComparison.Ordinal)
                    && long.TryParse(target["socket:[".Length..^1], NumberStyles.None, CultureInfo.InvariantCulture, out var inode))
                {
                    sockets.Add(inode);
                }
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // The process ended, or it is not ours to look into.
        }

        var uid = ProcFormats.ParseUid(Read(Path.Combine(folder, "status")));
        var entry = new ProcEntry(
            pid,
            stat.Parent,
            stat.Comm,
            argv,
            exe,
            deleted,
            uid,
            uid?.ToString(CultureInfo.InvariantCulture),
            stat.StartTicks,
            stat.CpuTicks,
            ProcNet.ContainerId(Read(Path.Combine(folder, "cgroup"))),
            [],
            truncated);
        return (entry, netNs, sockets);
    }

    private static (string[] Argv, bool Truncated) ReadCmdline(string path)
    {
        try
        {
            using var stream = File.OpenRead(path);
            var buffer = new byte[ProcFormats.MaxArgv * 4];
            var length = stream.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
            var (argv, truncated) = ProcFormats.ParseCmdline(buffer.AsSpan(0, length));
            return (argv, truncated || length == buffer.Length);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return ([], false);
        }
    }

    private static string? Link(string path)
    {
        try
        {
            return new FileInfo(path).LinkTarget;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    private static string? Read(string path)
    {
        try
        {
            return File.ReadAllText(path);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
