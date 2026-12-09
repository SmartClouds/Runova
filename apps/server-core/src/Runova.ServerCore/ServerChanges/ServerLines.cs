using System.Globalization;
using System.Text.RegularExpressions;

namespace Runova.ServerCore.ServerChanges;

/// <summary>A user in /etc/passwd, without the password field (an old system may keep a hash there).</summary>
internal sealed record PasswdEntry(string Name, int Uid, int Gid, string Home, string Shell);

/// <summary>
/// The text files the Server changes check reads line by line (T037). Each parser keeps what
/// decides who gets in, with spacing made even, and drops comments and blank lines, so editing
/// a comment is not a change.
/// </summary>
internal static partial class ServerLines
{
    /// <summary>The groups whose members may use sudo: sudo on the Debian family, wheel on the RHEL family.</summary>
    public static readonly string[] PrivilegedGroups = ["sudo", "wheel"];

    public static IReadOnlyList<PasswdEntry> Passwd(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var users = new List<PasswdEntry>();
        foreach (var line in Lines(text))
        {
            var fields = line.Split(':');
            if (fields.Length != 7 || fields[0].Length == 0 || fields[0].StartsWith('#')
                || !int.TryParse(fields[2], NumberStyles.None, CultureInfo.InvariantCulture, out var uid)
                || !int.TryParse(fields[3], NumberStyles.None, CultureInfo.InvariantCulture, out var gid))
            {
                continue;
            }

            users.Add(new PasswdEntry(fields[0], uid, gid, fields[5], fields[6]));
        }

        return users;
    }

    /// <summary>Each member of the sudo and wheel groups, as (group, member).</summary>
    public static IReadOnlyList<(string Group, string Member)> PrivilegedMembers(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var members = new List<(string, string)>();
        foreach (var line in Lines(text))
        {
            var fields = line.Split(':');
            if (fields.Length != 4 || !PrivilegedGroups.Contains(fields[0], StringComparer.Ordinal))
            {
                continue;
            }

            foreach (var member in fields[3].Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                members.Add((fields[0], member));
            }
        }

        return members;
    }

    /// <summary>
    /// The rules of a sudoers file. '#' starts a comment, except in #include, #includedir and a
    /// rule for a user id (#1000 ALL=...). A line ending in a backslash goes on in the next.
    /// </summary>
    public static IReadOnlyList<string> Sudoers(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var rules = new List<string>();
        foreach (var line in Joined(text))
        {
            if (line.StartsWith('#') && !SudoersHashLine().IsMatch(line))
            {
                continue;
            }

            rules.Add(line);
        }

        return rules;
    }

    /// <summary>The jobs and variables of a crontab.</summary>
    public static IReadOnlyList<string> Cron(string text) => Settings(text);

    /// <summary>The libraries in ld.so.preload, which may share a line.</summary>
    public static IReadOnlyList<string> Preload(string text) =>
        [.. Settings(text).SelectMany(line => line.Split(' ', StringSplitOptions.RemoveEmptyEntries))];

    /// <summary>The settings of sshd_config or a file of sshd_config.d.</summary>
    public static IReadOnlyList<string> SshdConfig(string text) => Settings(text);

    /// <summary>Non-blank lines with even spacing, '#' lines dropped.</summary>
    private static List<string> Settings(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        return [.. Lines(text).Select(Even).Where(line => !line.StartsWith('#'))];
    }

    private static IEnumerable<string> Lines(string text) =>
        text.Split('\n').Select(line => line.Trim()).Where(line => line.Length > 0);

    private static IEnumerable<string> Joined(string text)
    {
        var pending = string.Empty;
        foreach (var raw in text.Split('\n'))
        {
            var line = raw.TrimEnd('\r');
            if (line.EndsWith('\\'))
            {
                pending += line[..^1] + " ";
                continue;
            }

            var whole = Even(pending + line);
            pending = string.Empty;
            if (whole.Length > 0)
            {
                yield return whole;
            }
        }

        if (Even(pending) is { Length: > 0 } rest)
        {
            yield return rest;
        }
    }

    private static string Even(string line) => Spaces().Replace(line.Trim(), " ");

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    [GeneratedRegex(@"^(#include(dir)?\s|#\d+\s)")]
    private static partial Regex SudoersHashLine();
}
