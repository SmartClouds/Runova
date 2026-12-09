using System.Globalization;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.ServerChanges;

/// <summary>One difference between the baseline and the server now, with how bad it is and the line the card shows.</summary>
internal sealed record DetectedChange(
    string Source,
    ServerChangeKind Kind,
    ServerChangeAction Action,
    string Key,
    WatchedItem? Before,
    WatchedItem? After,
    AlertSeverity Severity,
    string Summary)
{
    public WatchedItem Item => After ?? Before!;

    public string? File => Item.File;
}

/// <summary>
/// Compares a source's baseline with what it holds now (T037). Pure: the items in, the changes
/// out. Critical for what gives someone a way in at once (a new key, user, sudoer or preloaded
/// library, or a user turned into a second root); Warning for everything else.
/// </summary>
internal static class ServerChangeDiff
{
    private static readonly HashSet<string> _criticalWhenAdded = new(StringComparer.Ordinal) { "ssh-keys", "users", "sudo-groups", "sudoers", "preload" };

    public static IReadOnlyList<DetectedChange> Compare(WatchedSource source, IReadOnlyList<WatchedItem> baseline, IReadOnlyList<WatchedItem> now)
    {
        ArgumentNullException.ThrowIfNull(source);
        ArgumentNullException.ThrowIfNull(baseline);
        ArgumentNullException.ThrowIfNull(now);
        var before = ByKey(baseline);
        var after = ByKey(now);
        var changes = new List<DetectedChange>();
        foreach (var (key, item) in after)
        {
            if (!before.TryGetValue(key, out var old))
            {
                changes.Add(Make(source, ServerChangeAction.Added, key, null, item));
            }
            else if (old.Value != item.Value)
            {
                changes.Add(Make(source, ServerChangeAction.Changed, key, old, item));
            }
        }

        foreach (var (key, item) in before)
        {
            if (!after.ContainsKey(key))
            {
                changes.Add(Make(source, ServerChangeAction.Removed, key, item, null));
            }
        }

        return changes;
    }

    /// <summary>The baseline with one change taken into it, as "This was me" or a marker does.</summary>
    public static IReadOnlyList<WatchedItem> Fold(IReadOnlyList<WatchedItem> baseline, DetectedChange change)
    {
        ArgumentNullException.ThrowIfNull(baseline);
        ArgumentNullException.ThrowIfNull(change);
        var items = baseline.Where(item => item.Key != change.Key).ToList();
        if (change.After is { } after)
        {
            items.Add(after);
        }

        return items;
    }

    public static DetectedChange Make(WatchedSource source, ServerChangeAction action, string key, WatchedItem? before, WatchedItem? after)
    {
        ArgumentNullException.ThrowIfNull(source);
        var severity = SeverityOf(source.Id, action, before, after);
        var change = new DetectedChange(source.Id, source.Kind, action, key, before, after, severity, string.Empty);
        return change with { Summary = ServerChangeText.Summary(change) };
    }

    public static AlertSeverity SeverityOf(string source, ServerChangeAction action, WatchedItem? before, WatchedItem? after)
    {
        if (action == ServerChangeAction.Added && _criticalWhenAdded.Contains(source) && after?.SshKey is not { Unreadable: true })
        {
            return AlertSeverity.Critical;
        }

        if (source == "users" && action == ServerChangeAction.Changed && after?.Account is { Uid: 0 } && before?.Account is { Uid: not 0 })
        {
            return AlertSeverity.Critical;
        }

        return AlertSeverity.Warning;
    }

    private static Dictionary<string, WatchedItem> ByKey(IReadOnlyList<WatchedItem> items)
    {
        var map = new Dictionary<string, WatchedItem>(StringComparer.Ordinal);
        foreach (var item in items)
        {
            map.TryAdd(item.Key, item);
        }

        return map;
    }
}

/// <summary>The words for a change, built only from what the items keep (never a key or anything from shadow).</summary>
internal static class ServerChangeText
{
    public static string Summary(DetectedChange change)
    {
        ArgumentNullException.ThrowIfNull(change);
        var item = change.Item;
        var action = change.Action;
        return change.Source switch
        {
            "ssh-keys" => Key(action, item.SshKey!, item.File),
            "users" => User(action, change.Before?.Account, change.After?.Account),
            "sudo-groups" => action == ServerChangeAction.Added
                ? $"{item.Name} added to the {item.Group} group"
                : $"{item.Name} removed from the {item.Group} group",
            "sudoers" => Line(action, "sudo rule", item),
            "shadow" => action switch
            {
                ServerChangeAction.Added => "/etc/shadow appeared",
                ServerChangeAction.Removed => "/etc/shadow is gone",
                _ => "/etc/shadow changed: a password or an account lock changed",
            },
            "cron" when CronSource.IsScript(item.File ?? string.Empty) => action switch
            {
                ServerChangeAction.Added => $"New cron script {item.File}",
                ServerChangeAction.Removed => $"Cron script {item.File} removed",
                _ => $"Cron script {item.File} changed",
            },
            "cron" => Line(action, "cron line", item),
            "units" => Unit(action, item),
            "preload" => action == ServerChangeAction.Added
                ? $"New library in /etc/ld.so.preload: {item.Name}"
                : $"Library removed from /etc/ld.so.preload: {item.Name}",
            "setid" => SetId(action, change.Before, change.After),
            "sshd" => Line(action, "SSH server setting", item),
            _ => $"{change.Kind} {action}",
        };
    }

    /// <summary>The lines before the change, for a diff: a whole file's text, or the one line removed.</summary>
    public static string[] Before(DetectedChange change)
    {
        ArgumentNullException.ThrowIfNull(change);
        return LinesOf(change.Before, change.After);
    }

    public static string[] After(DetectedChange change)
    {
        ArgumentNullException.ThrowIfNull(change);
        return LinesOf(change.After, change.Before);
    }

    private static string[] LinesOf(WatchedItem? item, WatchedItem? other)
    {
        if (item is null)
        {
            return [];
        }

        if (item.Content is { } content)
        {
            return content;
        }

        if (item.Line is { } line)
        {
            return [line];
        }

        // A link that became a file, or the other way round: show the target on the link's side.
        return item.LinkTarget is { } target && other is not null ? [$"-> {target}"] : [];
    }

    private static string Key(ServerChangeAction action, ServerKeyFacts key, string? path)
    {
        var file = path is null ? "authorized_keys" : path[(path.LastIndexOf('/') + 1)..];
        if (key.Unreadable)
        {
            return action == ServerChangeAction.Added
                ? string.Create(CultureInfo.InvariantCulture, $"Unreadable line added to {key.User}'s {file} (line {key.LineNumber})")
                : $"Unreadable line removed from {key.User}'s {file}";
        }

        var described = $"{key.Type} {key.Fingerprint} {(key.Comment is null ? "with no comment" : $"comment '{key.Comment}'")}"
            + (key.Options.Length == 0 ? string.Empty : $" (options: {string.Join(", ", key.Options)})");
        return action == ServerChangeAction.Added
            ? $"New SSH key for {key.User}: {described}"
            : $"SSH key removed for {key.User}: {described}";
    }

    private static string User(ServerChangeAction action, PasswdEntry? before, PasswdEntry? after)
    {
        switch (action)
        {
            case ServerChangeAction.Added:
                return string.Create(CultureInfo.InvariantCulture, $"New user {after!.Name} (uid {after.Uid}, shell {after.Shell})");
            case ServerChangeAction.Removed:
                return $"User {before!.Name} removed";
        }

        var parts = new List<string>();
        if (before!.Uid != after!.Uid)
        {
            parts.Add(string.Create(CultureInfo.InvariantCulture, $"uid {before.Uid} to {after.Uid}"));
        }

        if (before.Gid != after.Gid)
        {
            parts.Add(string.Create(CultureInfo.InvariantCulture, $"gid {before.Gid} to {after.Gid}"));
        }

        if (before.Home != after.Home)
        {
            parts.Add($"home {before.Home} to {after.Home}");
        }

        if (before.Shell != after.Shell)
        {
            parts.Add($"shell {before.Shell} to {after.Shell}");
        }

        return $"User {after.Name} changed: {string.Join(", ", parts)}";
    }

    private static string Line(ServerChangeAction action, string what, WatchedItem item) =>
        action == ServerChangeAction.Added
            ? $"New {what} in {item.File}: {item.Line}"
            : $"{char.ToUpperInvariant(what[0])}{what[1..]} removed from {item.File}: {item.Line}";

    private static string Unit(ServerChangeAction action, WatchedItem item)
    {
        var name = item.Name!;
        var slash = name.IndexOf('/', StringComparison.Ordinal);
        if (slash > 0 && name[..slash].EndsWith(".wants", StringComparison.Ordinal))
        {
            var target = name[..slash][..^".wants".Length];
            var unit = name[(slash + 1)..];
            return action switch
            {
                ServerChangeAction.Added => $"{unit} now starts with {target}",
                ServerChangeAction.Removed => $"{unit} no longer starts with {target}",
                _ => $"{unit} for {target} changed",
            };
        }

        return action switch
        {
            ServerChangeAction.Added => $"New unit {name} in {UnitsSource.Folder}",
            ServerChangeAction.Removed => $"Unit {name} removed from {UnitsSource.Folder}",
            _ => $"Unit {name} changed",
        };
    }

    private static string SetId(ServerChangeAction action, WatchedItem? before, WatchedItem? after)
    {
        var item = after ?? before!;
        var kind = (item.Mode & ServerFileStat.SetUid) != 0 ? "SUID" : "SGID";
        switch (action)
        {
            case ServerChangeAction.Added:
                return $"New {kind} file {item.Name} (owner {OwnerOf(item)}, mode {Octal(item.Mode)})";
            case ServerChangeAction.Removed:
                return $"{kind} file {item.Name} is gone or no longer {kind}";
        }

        var parts = new List<string>();
        if (before!.Mode != after!.Mode)
        {
            parts.Add($"mode {Octal(before.Mode)} to {Octal(after.Mode)}");
        }

        if (before.Uid != after.Uid)
        {
            parts.Add($"owner {OwnerOf(before)} to {OwnerOf(after)}");
        }

        if (parts.Count == 0)
        {
            parts.Add("group changed");
        }

        return $"{kind} file {item.Name} changed: {string.Join(", ", parts)}";
    }

    private static string OwnerOf(WatchedItem item) => item.Owner ?? string.Create(CultureInfo.InvariantCulture, $"uid {item.Uid}");

    private static string Octal(int? mode) => Convert.ToString(mode ?? 0, 8);
}
