using System.Globalization;
using System.Text;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>What the stat file says about a process.</summary>
internal readonly record struct ProcStat(string Comm, int Parent, long CpuTicks, long StartTicks);

/// <summary>
/// The /proc formats the process watch reads (T038, D020): stat, status, cmdline, the exe link and
/// passwd. Pure, so the odd things a process can put in its own name are tested on any OS.
/// </summary>
internal static class ProcFormats
{
    /// <summary>USER_HZ: the unit of stat's times, 100 on every Linux the core runs on.</summary>
    public const int UserHz = 100;

    /// <summary>The most kept of one argument.</summary>
    public const int MaxArgument = 4096;

    /// <summary>The most kept of one process's arguments together.</summary>
    public const int MaxArgv = 16_384;

    private const string Deleted = " (deleted)";

    /// <summary>
    /// "pid (comm) state ppid ... utime stime ... starttime". The name may hold spaces and
    /// parentheses, so the fields are read after the last ')'.
    /// </summary>
    public static ProcStat? ParseStat(string? stat)
    {
        if (string.IsNullOrEmpty(stat))
        {
            return null;
        }

        var open = stat.IndexOf('(', StringComparison.Ordinal);
        var close = stat.LastIndexOf(')');
        if (open < 0 || close < open)
        {
            return null;
        }

        // After ')': state(0) ppid(1) pgrp sess tty tpgid flags minflt cminflt majflt cmajflt utime(11) stime(12) cutime cstime prio nice threads itreal starttime(19)
        var fields = stat[(close + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (fields.Length < 20
            || !int.TryParse(fields[1], NumberStyles.None, CultureInfo.InvariantCulture, out var parent)
            || !long.TryParse(fields[11], NumberStyles.None, CultureInfo.InvariantCulture, out var user)
            || !long.TryParse(fields[12], NumberStyles.None, CultureInfo.InvariantCulture, out var system)
            || !long.TryParse(fields[19], NumberStyles.None, CultureInfo.InvariantCulture, out var start))
        {
            return null;
        }

        return new ProcStat(stat[(open + 1)..close], parent, user + system, start);
    }

    /// <summary>The real uid, the first number of status's Uid line.</summary>
    public static int? ParseUid(string? status)
    {
        foreach (var line in (status ?? string.Empty).Split('\n'))
        {
            if (line.StartsWith("Uid:", StringComparison.Ordinal))
            {
                var fields = line[4..].Split(['\t', ' '], StringSplitOptions.RemoveEmptyEntries);
                return fields.Length > 0 && int.TryParse(fields[0], NumberStyles.None, CultureInfo.InvariantCulture, out var uid) ? uid : null;
            }
        }

        return null;
    }

    /// <summary>
    /// The arguments, split on NUL exactly as the kernel keeps them: nothing is quoted, joined or
    /// read as shell text. Bytes that are not UTF-8 become U+FFFD. Empty arguments at the end are
    /// the padding a process leaves when it rewrites its title, so they go. Each argument is cut at
    /// <see cref="MaxArgument"/> characters and all of them at <see cref="MaxArgv"/>.
    /// </summary>
    public static (string[] Argv, bool Truncated) ParseCmdline(ReadOnlySpan<byte> bytes)
    {
        var text = Encoding.UTF8.GetString(bytes);
        var parts = text.Split('\0').ToList();
        while (parts.Count > 0 && parts[^1].Length == 0)
        {
            parts.RemoveAt(parts.Count - 1);
        }

        var truncated = false;
        var left = MaxArgv;
        var argv = new List<string>(parts.Count);
        foreach (var part in parts)
        {
            if (left <= 0)
            {
                truncated = true;
                break;
            }

            var keep = Math.Min(Math.Min(part.Length, MaxArgument), left);
            truncated |= keep < part.Length;
            argv.Add(part[..keep]);
            left -= keep;
        }

        return ([.. argv], truncated);
    }

    /// <summary>The exe link: the path, and whether the kernel marked it " (deleted)".</summary>
    public static (string Path, bool Deleted) ParseExe(string link)
    {
        ArgumentNullException.ThrowIfNull(link);
        return link.EndsWith(Deleted, StringComparison.Ordinal) ? (link[..^Deleted.Length], true) : (link, false);
    }

    /// <summary>uid to user name from a passwd file. Lines that do not parse are skipped; the first name for a uid wins.</summary>
    public static IReadOnlyDictionary<int, string> ParsePasswd(string? passwd)
    {
        var users = new Dictionary<int, string>();
        foreach (var line in (passwd ?? string.Empty).Split('\n'))
        {
            var fields = line.Split(':');
            if (fields.Length >= 3
                && fields[0].Length > 0
                && int.TryParse(fields[2], NumberStyles.None, CultureInfo.InvariantCulture, out var uid))
            {
                users.TryAdd(uid, fields[0]);
            }
        }

        return users;
    }

    public static long StartedAtUnixMs(long bootTimeUnixMs, long startTicks) => bootTimeUnixMs + (startTicks * 1000 / UserHz);
}
