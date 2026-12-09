using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.ServerChanges;

/// <summary>What the check keeps about a key line: never the key, only what tells it apart.</summary>
internal sealed record ServerKeyFacts(
    string User,
    string? Type,
    string? Fingerprint,
    string? Comment,
    string[] Options,
    string LineHash,
    int LineNumber,
    bool Unreadable);

/// <summary>
/// One watched item: a key line, a user, a sudo member, a sudoers or cron line, a unit, a SUID
/// file. Key tells items apart within their source; Value changes when the item changes (a hash,
/// a uid, a mode). Line and Content are redacted before they are kept, and never come from
/// authorized_keys or /etc/shadow.
/// </summary>
internal sealed record WatchedItem
{
    public required string Key { get; init; }

    public string Value { get; init; } = string.Empty;

    /// <summary>The file the item lives in, which an expected-change marker names.</summary>
    public string? File { get; init; }

    /// <summary>A user name, a group member, a unit's path below /etc/systemd/system, a library.</summary>
    public string? Name { get; init; }

    public string? Group { get; init; }

    /// <summary>A sudoers, cron or sshd line, redacted.</summary>
    public string? Line { get; init; }

    /// <summary>The text of a file that changes as a whole (a unit, a cron script), redacted, for a diff.</summary>
    public string[]? Content { get; init; }

    public ServerKeyFacts? SshKey { get; init; }

    public PasswdEntry? Account { get; init; }

    public int? Mode { get; init; }

    public int? Uid { get; init; }

    public string? Owner { get; init; }

    public string? LinkTarget { get; init; }
}

/// <summary>
/// What one source holds now: its items, a stamp per file it read (to tell next time whether
/// anything moved without reading it again), when each file last changed (ctime, for markers),
/// and what it could not read.
/// </summary>
internal sealed record SourceSnapshot(
    string Source,
    IReadOnlyList<WatchedItem> Items,
    IReadOnlyDictionary<string, string> Stamps,
    IReadOnlyDictionary<string, long> ChangedAtMs,
    IReadOnlyList<string> Problems);

/// <summary>One watched place: what it reads and how it turns the files into items.</summary>
internal abstract class WatchedSource
{
    public const int MaxTextBytes = 1024 * 1024;
    public const int MaxContentLines = 400;
    public const int MaxContentBytes = 64 * 1024;

    public abstract string Id { get; }

    public abstract ServerChangeKind Kind { get; }

    /// <summary>For the empty state: what is watched, in words.</summary>
    public abstract string Label { get; }

    /// <summary>For the empty state: the paths, with * where a folder's files are read.</summary>
    public abstract string[] Shown { get; }

    /// <summary>A walk of folders rather than a few files: it runs on its own, slower round.</summary>
    public virtual bool IsWalk => false;

    /// <summary>The folders whose listing decides which files are read, and the files themselves.</summary>
    public abstract (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files);

    /// <summary>The stamps of the folders and files, without reading any of them.</summary>
    public IReadOnlyDictionary<string, string> Stamps(IServerFiles files)
    {
        ArgumentNullException.ThrowIfNull(files);
        var (folders, paths) = Paths(files);
        var stamps = new SortedDictionary<string, string>(StringComparer.Ordinal);
        foreach (var path in folders.Concat(paths))
        {
            stamps[path] = files.Stat(path)?.Stamp ?? "missing";
        }

        return stamps;
    }

    public SourceSnapshot Read(IServerFiles files, Redactor redactor)
    {
        ArgumentNullException.ThrowIfNull(files);
        ArgumentNullException.ThrowIfNull(redactor);
        var (folders, paths) = Paths(files);
        var stamps = new SortedDictionary<string, string>(StringComparer.Ordinal);
        var changed = new Dictionary<string, long>(StringComparer.Ordinal);
        var problems = new List<string>();
        var items = new Dictionary<string, WatchedItem>(StringComparer.Ordinal);
        foreach (var folder in folders)
        {
            var stat = files.Stat(folder);
            stamps[folder] = stat?.Stamp ?? "missing";
            if (stat is not null)
            {
                // A removed file has no time of its own: its folder's change time says when it went.
                changed[folder] = stat.ChangedNs / 1_000_000;
            }
        }

        foreach (var path in paths)
        {
            var stat = files.Stat(path);
            stamps[path] = stat?.Stamp ?? "missing";
            if (stat is null)
            {
                continue;
            }

            changed[path] = stat.ChangedNs / 1_000_000;
            foreach (var item in ItemsOf(files, path, stat, redactor, problems))
            {
                items.TryAdd(item.Key, item);
            }
        }

        return new SourceSnapshot(Id, [.. items.Values], stamps, changed, problems);
    }

    protected abstract IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems);

    /// <summary>The file's text, or null with a problem when it is too big or unreadable.</summary>
    protected static string? Text(IServerFiles files, string path, ServerFileStat stat, List<string> problems, int maxBytes = MaxTextBytes)
    {
        if (stat.Type != ServerFileType.File)
        {
            return null;
        }

        var bytes = files.Read(path, maxBytes, out var tooBig);
        if (bytes is null)
        {
            problems.Add(tooBig ? $"{path} is over {maxBytes / 1024} KB, so it was not read." : $"{path} could not be read.");
            return null;
        }

        return Encoding.UTF8.GetString(bytes);
    }

    /// <summary>The files in a folder, by full path, skipping folders below it.</summary>
    protected static IEnumerable<string> FilesIn(IServerFiles files, string folder) =>
        files.List(folder)
            .Select(name => $"{folder}/{name}")
            .Where(path => files.Stat(path) is { Type: not ServerFileType.Directory });

    protected static string Hash(byte[] bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));

    /// <summary>Lines of a text file for a diff, redacted, or null for a binary or big one.</summary>
    protected static string[]? ContentOf(byte[] bytes, Redactor redactor)
    {
        if (bytes.Length > MaxContentBytes || bytes.AsSpan().Contains((byte)0))
        {
            return null;
        }

        return [.. Encoding.UTF8.GetString(bytes).Replace("\r\n", "\n", StringComparison.Ordinal).TrimEnd('\n').Split('\n')
            .Take(MaxContentLines)
            .Select(redactor.Redact)];
    }
}

/// <summary>authorized_keys and authorized_keys2 of root and of every folder in /home.</summary>
internal sealed class SshKeysSource : WatchedSource
{
    private static readonly string[] _names = ["authorized_keys", "authorized_keys2"];

    public override string Id => "ssh-keys";

    public override ServerChangeKind Kind => ServerChangeKind.SshKey;

    public override string Label => "SSH keys of root and every user in /home";

    public override string[] Shown => ["/root/.ssh/authorized_keys", "/home/*/.ssh/authorized_keys"];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files)
    {
        var homes = new List<string> { "/root" };
        homes.AddRange(files.List("/home").Select(name => $"/home/{name}").Where(home => files.Stat(home) is { Type: ServerFileType.Directory }));
        return (["/home"], [.. homes.SelectMany(home => _names.Select(name => $"{home}/.ssh/{name}"))]);
    }

    /// <summary>Whose file this is: root, or the folder's name below /home.</summary>
    public static string UserOf(string path) =>
        path.StartsWith("/root/", StringComparison.Ordinal) ? "root" : path.Split('/')[2];

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems)
    {
        if (Text(files, path, stat, problems) is not { } text)
        {
            yield break;
        }

        var user = UserOf(path);
        foreach (var line in AuthorizedKeys.Parse(text))
        {
            var unreadable = line.Problem is not null;
            yield return new WatchedItem
            {
                Key = $"{path}|{line.Fingerprint ?? "unreadable"}|{line.LineHash}",
                File = path,
                Name = user,
                SshKey = new ServerKeyFacts(user, line.Type, line.Fingerprint, line.Comment, line.Options, line.LineHash, line.LineNumber, unreadable),
            };
        }
    }
}

/// <summary>/etc/passwd: every user, with uid, gid, home and shell.</summary>
internal sealed class UsersSource : WatchedSource
{
    public const string PasswdPath = "/etc/passwd";

    public override string Id => "users";

    public override ServerChangeKind Kind => ServerChangeKind.User;

    public override string Label => "Users";

    public override string[] Shown => [PasswdPath];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) => ([], [PasswdPath]);

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems) =>
        Text(files, path, stat, problems) is { } text
            ? ServerLines.Passwd(text).Select(user => new WatchedItem
            {
                Key = $"user:{user.Name}",
                Value = FormattableString.Invariant($"{user.Uid}:{user.Gid}:{user.Home}:{user.Shell}"),
                File = path,
                Name = user.Name,
                Account = user,
            })
            : [];
}

/// <summary>Members of the sudo and wheel groups in /etc/group.</summary>
internal sealed class SudoGroupsSource : WatchedSource
{
    public const string GroupPath = "/etc/group";

    public override string Id => "sudo-groups";

    public override ServerChangeKind Kind => ServerChangeKind.Sudo;

    public override string Label => "Members of the sudo and wheel groups";

    public override string[] Shown => [GroupPath];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) => ([], [GroupPath]);

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems) =>
        Text(files, path, stat, problems) is { } text
            ? ServerLines.PrivilegedMembers(text).Select(member => new WatchedItem
            {
                Key = $"{member.Group}:{member.Member}",
                File = path,
                Name = member.Member,
                Group = member.Group,
            })
            : [];
}

/// <summary>/etc/sudoers and the files in /etc/sudoers.d.</summary>
internal sealed class SudoersSource : WatchedSource
{
    public override string Id => "sudoers";

    public override ServerChangeKind Kind => ServerChangeKind.Sudo;

    public override string Label => "sudo rules";

    public override string[] Shown => ["/etc/sudoers", "/etc/sudoers.d/*"];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) =>
        (["/etc/sudoers.d"], ["/etc/sudoers", .. FilesIn(files, "/etc/sudoers.d")]);

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems) =>
        LineItems(Text(files, path, stat, problems), ServerLines.Sudoers, path, redactor: null);

    /// <summary>
    /// One item per line. Cron lines are redacted (a job may carry a password); sudoers and sshd
    /// lines hold none, and the redactor would mask "NOPASSWD: ALL", the very thing to see.
    /// </summary>
    public static IEnumerable<WatchedItem> LineItems(string? text, Func<string, IReadOnlyList<string>> parse, string path, Redactor? redactor) =>
        text is null
            ? []
            : parse(text).Select(line => new WatchedItem { Key = $"{path}|{line}", File = path, Line = redactor?.Redact(line) ?? line });
}

/// <summary>/etc/shadow: only a hash of it, so the card can say it changed and never what is in it.</summary>
internal sealed class ShadowSource : WatchedSource
{
    public const string ShadowPath = "/etc/shadow";

    public override string Id => "shadow";

    public override ServerChangeKind Kind => ServerChangeKind.Shadow;

    public override string Label => "Passwords (only that /etc/shadow changed)";

    public override string[] Shown => [ShadowPath];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) => ([], [ShadowPath]);

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems)
    {
        var bytes = files.Read(path, MaxTextBytes, out var tooBig);
        if (bytes is null)
        {
            problems.Add(tooBig ? $"{path} is too big to check." : $"{path} could not be read.");
            yield break;
        }

        yield return new WatchedItem { Key = "shadow", Value = Hash(bytes), File = path };
    }
}

/// <summary>
/// cron: /etc/crontab, /etc/cron.d, the user crontabs (/var/spool/cron on the RHEL family,
/// /var/spool/cron/crontabs on the Debian family), and the scripts in cron.hourly and cron.daily.
/// </summary>
internal sealed class CronSource : WatchedSource
{
    private static readonly string[] _scriptFolders = ["/etc/cron.hourly", "/etc/cron.daily"];
    private static readonly string[] _tableFolders = ["/etc/cron.d", "/var/spool/cron", "/var/spool/cron/crontabs"];

    public override string Id => "cron";

    public override ServerChangeKind Kind => ServerChangeKind.Cron;

    public override string Label => "Scheduled jobs (cron)";

    public override string[] Shown => ["/etc/crontab", "/etc/cron.d/*", "/etc/cron.hourly/*", "/etc/cron.daily/*", "/var/spool/cron/*", "/var/spool/cron/crontabs/*"];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) =>
        ([.. _tableFolders, .. _scriptFolders],
         ["/etc/crontab", .. _tableFolders.SelectMany(folder => FilesIn(files, folder)), .. _scriptFolders.SelectMany(folder => FilesIn(files, folder))]);

    public static bool IsScript(string path) => _scriptFolders.Any(folder => path.StartsWith(folder + "/", StringComparison.Ordinal));

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems)
    {
        if (!IsScript(path))
        {
            return SudoersSource.LineItems(Text(files, path, stat, problems), ServerLines.Cron, path, redactor);
        }

        return [ScriptItem(files, path, stat, redactor, problems)];
    }

    /// <summary>A file kept as a whole: its hash, or its link target, with its text for a diff.</summary>
    public static WatchedItem ScriptItem(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems, string? key = null, string? name = null)
    {
        if (stat.Type == ServerFileType.Link)
        {
            var target = files.LinkTarget(path) ?? "?";
            return new WatchedItem { Key = key ?? $"script:{path}", Value = $"link:{target}", File = path, Name = name, LinkTarget = target };
        }

        var bytes = files.Read(path, 4 * MaxTextBytes, out var tooBig);
        if (bytes is null)
        {
            problems.Add(tooBig ? $"{path} is too big to hash, so only its size and time are compared." : $"{path} could not be read.");
            return new WatchedItem { Key = key ?? $"script:{path}", Value = FormattableString.Invariant($"stat:{stat.Size}:{stat.ModifiedNs}"), File = path, Name = name };
        }

        return new WatchedItem { Key = key ?? $"script:{path}", Value = Hash(bytes), File = path, Name = name, Content = ContentOf(bytes, redactor) };
    }
}

/// <summary>Files and links in /etc/systemd/system and one level of folders below it (*.wants, *.d).</summary>
internal sealed class UnitsSource : WatchedSource
{
    public const string Folder = "/etc/systemd/system";

    public override string Id => "units";

    public override ServerChangeKind Kind => ServerChangeKind.Unit;

    public override string Label => "systemd units";

    public override string[] Shown => [Folder + "/*"];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files)
    {
        var folders = new List<string> { Folder };
        var paths = new List<string>();
        foreach (var name in files.List(Folder))
        {
            var path = $"{Folder}/{name}";
            if (files.Stat(path) is { Type: ServerFileType.Directory })
            {
                folders.Add(path);
                paths.AddRange(FilesIn(files, path));
            }
            else
            {
                paths.Add(path);
            }
        }

        return (folders, paths);
    }

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems)
    {
        var relative = path[(Folder.Length + 1)..];
        return [CronSource.ScriptItem(files, path, stat, redactor, problems, key: relative, name: relative)];
    }
}

/// <summary>/etc/ld.so.preload: libraries loaded into every program, a favourite hiding place.</summary>
internal sealed class PreloadSource : WatchedSource
{
    public const string PreloadPath = "/etc/ld.so.preload";

    public override string Id => "preload";

    public override ServerChangeKind Kind => ServerChangeKind.Preload;

    public override string Label => "Libraries preloaded into every program";

    public override string[] Shown => [PreloadPath];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) => ([], [PreloadPath]);

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems) =>
        Text(files, path, stat, problems) is { } text
            ? ServerLines.Preload(text).Select(entry => new WatchedItem { Key = entry, File = path, Name = redactor.Redact(entry) })
            : [];
}

/// <summary>sshd_config and the files in sshd_config.d.</summary>
internal sealed class SshdConfigSource : WatchedSource
{
    public override string Id => "sshd";

    public override ServerChangeKind Kind => ServerChangeKind.SshConfig;

    public override string Label => "SSH server settings";

    public override string[] Shown => ["/etc/ssh/sshd_config", "/etc/ssh/sshd_config.d/*"];

    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) =>
        (["/etc/ssh/sshd_config.d"], ["/etc/ssh/sshd_config", .. FilesIn(files, "/etc/ssh/sshd_config.d")]);

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems) =>
        SudoersSource.LineItems(Text(files, path, stat, problems), ServerLines.SshdConfig, path, redactor: null);
}

/// <summary>
/// SUID and SGID files in the binary folders and the temporary ones attackers drop a root shell
/// in. A folder that is a link (/bin to /usr/bin) is skipped, since its target is walked anyway.
/// The walk stops at a limit, and says so.
/// </summary>
internal sealed class SetIdSource(int maxEntries = SetIdSource.DefaultMaxEntries, int maxDepth = 4) : WatchedSource
{
    public const int DefaultMaxEntries = 50_000;

    public static readonly string[] Roots = ["/bin", "/sbin", "/usr/bin", "/usr/sbin", "/usr/local/bin", "/usr/local/sbin", "/tmp", "/var/tmp", "/dev/shm"];

    public override string Id => "setid";

    public override ServerChangeKind Kind => ServerChangeKind.SetId;

    public override string Label => "SUID and SGID files";

    public override string[] Shown => Roots;

    public override bool IsWalk => true;

    /// <summary>A walk has no cheap stamps: it is the stat of every file.</summary>
    public override (IReadOnlyList<string> Folders, IReadOnlyList<string> Files) Paths(IServerFiles files) => ([], []);

    /// <summary>The walk itself, with an optional pause every few thousand entries so a slow disk is not hogged.</summary>
    public async Task<SourceSnapshot> WalkAsync(IServerFiles files, Func<CancellationToken, Task> pause, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(files);
        ArgumentNullException.ThrowIfNull(pause);
        var owners = OwnerNames(files);
        var items = new List<WatchedItem>();
        var changed = new Dictionary<string, long>(StringComparer.Ordinal);
        var problems = new List<string>();
        var seen = 0;
        var queue = new Queue<(string Path, int Depth)>();
        foreach (var root in Roots)
        {
            if (files.Stat(root) is { Type: ServerFileType.Directory })
            {
                queue.Enqueue((root, 0));
            }
        }

        while (queue.TryDequeue(out var folder))
        {
            foreach (var name in files.List(folder.Path))
            {
                if (++seen > maxEntries)
                {
                    problems.Add(string.Create(CultureInfo.InvariantCulture, $"The SUID walk stopped after {maxEntries:N0} files; folders past that were not checked."));
                    return new SourceSnapshot(Id, items, new Dictionary<string, string>(), changed, problems);
                }

                if (seen % 2000 == 0)
                {
                    await pause(cancellationToken);
                }

                var path = $"{folder.Path}/{name}";
                var stat = files.Stat(path);
                if (stat is { Type: ServerFileType.Directory } && folder.Depth < maxDepth)
                {
                    queue.Enqueue((path, folder.Depth + 1));
                }
                else if (stat is { IsSetId: true })
                {
                    changed[path] = stat.ChangedNs / 1_000_000;
                    items.Add(new WatchedItem
                    {
                        Key = path,
                        Value = FormattableString.Invariant($"{Convert.ToString(stat.Permissions, 8)}:{stat.Uid}:{stat.Gid}"),
                        File = path,
                        Name = path,
                        Mode = stat.Permissions,
                        Uid = stat.Uid,
                        Owner = owners.TryGetValue(stat.Uid, out var owner) ? owner : null,
                    });
                }
            }
        }

        return new SourceSnapshot(Id, items, new Dictionary<string, string>(), changed, problems);
    }

    protected override IEnumerable<WatchedItem> ItemsOf(IServerFiles files, string path, ServerFileStat stat, Redactor redactor, List<string> problems) => [];

    private static Dictionary<int, string> OwnerNames(IServerFiles files)
    {
        var bytes = files.Read(UsersSource.PasswdPath, MaxTextBytes, out _);
        var names = new Dictionary<int, string>();
        if (bytes is not null)
        {
            foreach (var user in ServerLines.Passwd(Encoding.UTF8.GetString(bytes)))
            {
                names.TryAdd(user.Uid, user.Name);
            }
        }

        return names;
    }
}

internal static class WatchedSources
{
    /// <summary>Every source, in the order the card lists them.</summary>
    public static IReadOnlyList<WatchedSource> All(int maxSetIdEntries = SetIdSource.DefaultMaxEntries) =>
    [
        new SshKeysSource(),
        new UsersSource(),
        new SudoGroupsSource(),
        new SudoersSource(),
        new ShadowSource(),
        new CronSource(),
        new UnitsSource(),
        new PreloadSource(),
        new SetIdSource(maxSetIdEntries),
        new SshdConfigSource(),
    ];
}
