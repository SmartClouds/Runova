using System.Text;
using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.DevHost.Fakes;

/// <summary>
/// The pretend server's files for the Server changes check (T037), in memory: users, groups,
/// sudoers, cron, units, sshd's config, root's authorized_keys and a few SUID binaries, like a
/// fresh Ubuntu server. Every write moves the file's change time to the clock's now and gives it a
/// new inode, as a rename would. Folders exist when something is inside them.
/// </summary>
internal sealed class FakeServerFiles : IServerFiles
{
    /// <summary>The key the app signs in to the pretend server with; it is in root's authorized_keys from the start.</summary>
    public const string AppKeyComment = "runova-dev-app";

    private readonly Lock _gate = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);
    private readonly HashSet<string> _folders = new(StringComparer.Ordinal);
    private readonly Dictionary<string, long> _folderChanged = new(StringComparer.Ordinal);
    private readonly List<string> _replaced = [];
    private readonly TimeProvider _time;
    private long _inode = 1000;

    public FakeServerFiles(TimeProvider time, bool seed = true)
    {
        _time = time;
        if (seed)
        {
            Seed();
        }
    }

    /// <summary>The base64 blob of the app's key, so a test can compute its fingerprint.</summary>
    public static string AppKeyBlob { get; } = Blob(7);

    public static string AppKeyFingerprint => AuthorizedKeys.FingerprintOf(AppKeyBlob)!;

    /// <summary>The paths Replace wrote, in order.</summary>
    public IReadOnlyList<string> Replaced
    {
        get
        {
            lock (_gate)
            {
                return [.. _replaced];
            }
        }
    }

    /// <summary>An ed25519 public key's base64 blob made from a seed: the same seed, the same key.</summary>
    public static string Blob(int seed)
    {
        var key = new byte[32];
        new Random(seed).NextBytes(key);
        var type = Encoding.ASCII.GetBytes("ssh-ed25519");
        var blob = new byte[4 + type.Length + 4 + key.Length];
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(blob, type.Length);
        type.CopyTo(blob, 4);
        System.Buffers.Binary.BinaryPrimitives.WriteInt32BigEndian(blob.AsSpan(4 + type.Length), key.Length);
        key.CopyTo(blob, 8 + type.Length);
        return Convert.ToBase64String(blob);
    }

    public void Write(string path, string text, int mode = 0b110_100_100, int uid = 0, int gid = 0) =>
        WriteBytes(path, Encoding.UTF8.GetBytes(text), mode, uid, gid);

    public void WriteBytes(string path, byte[] content, int mode = 0b110_100_100, int uid = 0, int gid = 0)
    {
        lock (_gate)
        {
            _entries[path] = new Entry(content, null, 0x8000 | mode, uid, gid, Now, ++_inode);
            AddFolders(path);
        }
    }

    public void Append(string path, string line)
    {
        lock (_gate)
        {
            var old = _entries.TryGetValue(path, out var entry) && entry.Content is { } bytes ? Encoding.UTF8.GetString(bytes) : string.Empty;
            var text = old.Length == 0 || old.EndsWith('\n') ? old + line + "\n" : old + "\n" + line + "\n";
            var mode = entry?.Mode & 0xFFF ?? 0b110_000_000;
            _entries[path] = new Entry(Encoding.UTF8.GetBytes(text), null, 0x8000 | mode, entry?.Uid ?? 0, entry?.Gid ?? 0, Now, entry?.Inode ?? ++_inode);
            AddFolders(path);
        }
    }

    public void Link(string path, string target)
    {
        lock (_gate)
        {
            _entries[path] = new Entry(null, target, 0xA000 | 0b111_111_111, 0, 0, Now, ++_inode);
            AddFolders(path);
        }
    }

    public void Folder(string path)
    {
        lock (_gate)
        {
            AddFolders(path + "/x");
        }
    }

    public void Delete(string path)
    {
        lock (_gate)
        {
            if (_entries.Remove(path))
            {
                _folderChanged[Parent(path)] = Now;
            }
        }
    }

    public void Chmod(string path, int mode)
    {
        lock (_gate)
        {
            if (_entries.TryGetValue(path, out var entry))
            {
                _entries[path] = entry with { Mode = (entry.Mode & 0xF000) | mode, ChangedNs = Now };
            }
        }
    }

    public string? Text(string path)
    {
        lock (_gate)
        {
            return _entries.TryGetValue(path, out var entry) && entry.Content is { } bytes ? Encoding.UTF8.GetString(bytes) : null;
        }
    }

    public ServerFileStat? Stat(string path)
    {
        lock (_gate)
        {
            if (_entries.TryGetValue(path, out var entry))
            {
                var type = entry.LinkTarget is not null ? ServerFileType.Link : ServerFileType.File;
                return new ServerFileStat(entry.Content?.Length ?? 0, entry.ChangedNs, entry.ChangedNs, entry.Inode, entry.Mode, entry.Uid, entry.Gid, type);
            }

            if (_folders.Contains(path))
            {
                var newest = _folderChanged.GetValueOrDefault(path);
                return new ServerFileStat(0, newest, newest, path.GetHashCode(StringComparison.Ordinal), 0x4000 | 0b111_101_101, 0, 0, ServerFileType.Directory);
            }

            return null;
        }
    }

    public byte[]? Read(string path, int maxBytes, out bool tooBig)
    {
        lock (_gate)
        {
            tooBig = false;
            if (!_entries.TryGetValue(path, out var entry) || entry.Content is not { } bytes)
            {
                return null;
            }

            if (bytes.Length > maxBytes)
            {
                tooBig = true;
                return null;
            }

            return [.. bytes];
        }
    }

    public IReadOnlyList<string> List(string folder)
    {
        lock (_gate)
        {
            var names = _entries.Keys.Concat(_folders)
                .Where(path => Parent(path) == folder)
                .Select(path => path[(folder.Length + 1)..])
                .Distinct(StringComparer.Ordinal)
                .ToList();
            names.Sort(StringComparer.Ordinal);
            return names;
        }
    }

    public string? LinkTarget(string path)
    {
        lock (_gate)
        {
            return _entries.TryGetValue(path, out var entry) ? entry.LinkTarget : null;
        }
    }

    public void Replace(string path, byte[] content, ServerFileStat expected)
    {
        ArgumentNullException.ThrowIfNull(expected);
        lock (_gate)
        {
            if (!_entries.TryGetValue(path, out var entry) || entry.LinkTarget is not null)
            {
                throw new IOException($"{path} is no longer a plain file, so the core leaves it alone.");
            }

            var now = new ServerFileStat(entry.Content?.Length ?? 0, entry.ChangedNs, entry.ChangedNs, entry.Inode, entry.Mode, entry.Uid, entry.Gid, ServerFileType.File);
            if (now.Stamp != expected.Stamp)
            {
                throw new IOException($"{path} changed while the core was reading it. Try again.");
            }

            _entries[path] = entry with { Content = [.. content], ChangedNs = Now, Inode = ++_inode };
            _replaced.Add(path);
        }
    }

    private long Now => _time.GetUtcNow().ToUnixTimeMilliseconds() * 1_000_000;

    private static string Parent(string path) => path[..Math.Max(path.LastIndexOf('/'), 0)];

    private void AddFolders(string path)
    {
        _folderChanged[Parent(path)] = Now;
        for (var parent = Parent(path); parent.Length > 0; parent = Parent(parent))
        {
            _folders.Add(parent);
        }
    }

    private void Seed()
    {
        const int Suid = 0b100_111_101_101;
        Write("/etc/passwd", "root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\nwww-data:x:33:33:www-data:/var/www:/usr/sbin/nologin\nsshd:x:110:65534::/run/sshd:/usr/sbin/nologin\nubuntu:x:1000:1000:Ubuntu:/home/ubuntu:/bin/bash\n");
        Write("/etc/group", "root:x:0:\nadm:x:4:syslog,ubuntu\nsudo:x:27:ubuntu\nwww-data:x:33:\nrunova:x:998:\nubuntu:x:1000:\n");
        Write("/etc/shadow", "root:*:19000:0:99999:7:::\nubuntu:!:19000:0:99999:7:::\n", 0b110_100_000, 0, 42);
        Write("/etc/sudoers", "Defaults env_reset\nDefaults secure_path=\"/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin\"\nroot ALL=(ALL:ALL) ALL\n%sudo ALL=(ALL:ALL) ALL\n@includedir /etc/sudoers.d\n", 0b100_100_000);
        Write("/etc/sudoers.d/90-cloud-init-users", "ubuntu ALL=(ALL) NOPASSWD:ALL\n", 0b100_100_000);
        Write("/etc/crontab", "SHELL=/bin/sh\n17 * * * * root cd / && run-parts --report /etc/cron.hourly\n25 6 * * * root test -x /usr/sbin/anacron || run-parts --report /etc/cron.daily\n");
        Write("/etc/cron.d/e2scrub_all", "30 3 * * 0 root test -e /run/systemd/system || SERVICE_MODE=1 /usr/lib/x86_64-linux-gnu/e2fsprogs/e2scrub_all_cron\n");
        Write("/etc/cron.daily/apt-compat", "#!/bin/sh\nset -e\nexec /usr/lib/apt/apt.systemd.daily\n", 0b111_101_101);
        Folder("/etc/cron.hourly");
        Folder("/var/spool/cron/crontabs");
        Link("/etc/systemd/system/multi-user.target.wants/ssh.service", "/usr/lib/systemd/system/ssh.service");
        Link("/etc/systemd/system/sshd.service", "/usr/lib/systemd/system/ssh.service");
        Write("/etc/systemd/system/runova-core.service", "[Unit]\nDescription=Runova server core\n\n[Service]\nExecStart=/opt/runova-core/current/runova-core serve\n");
        Write("/etc/ssh/sshd_config", "Include /etc/ssh/sshd_config.d/*.conf\nKbdInteractiveAuthentication no\nUsePAM yes\nX11Forwarding yes\nSubsystem sftp /usr/lib/openssh/sftp-server\n");
        Folder("/etc/ssh/sshd_config.d");
        Write("/root/.ssh/authorized_keys", $"ssh-ed25519 {AppKeyBlob} {AppKeyComment}\n", 0b110_000_000);
        Write("/home/ubuntu/.ssh/authorized_keys", $"ssh-ed25519 {Blob(8)} ubuntu@workstation\n", 0b110_000_000, 1000, 1000);
        Write("/usr/bin/sudo", "ELF", Suid);
        Write("/usr/bin/passwd", "ELF", Suid);
        Write("/usr/bin/ls", "ELF", 0b111_101_101);
        Folder("/tmp");
    }

    private sealed record Entry(byte[]? Content, string? LinkTarget, int Mode, int Uid, int Gid, long ChangedNs, long Inode);
}
