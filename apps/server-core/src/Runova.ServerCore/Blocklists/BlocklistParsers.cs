using System.Globalization;
using System.Net;
using System.Text.Json;
using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Blocklists;

/// <summary>
/// What a feed held: its networks, canonical and each once in the order they came, how many lines
/// were junk, and why the feed as a whole cannot be used (null when it can).
/// </summary>
internal sealed record BlocklistParse(IReadOnlyList<string> Entries, int Junk, string? Problem);

/// <summary>
/// Pure, strict readers for the feeds (T039). An entry is an address or a network exactly as
/// <see cref="NginxAddresses.TryParseNetwork"/> takes it: no shorthands, no zone, no brackets, no
/// IPv4 inside IPv6, no bits past the prefix. Anything else is junk, never guessed at. A feed with
/// no entries or more than one junk line in ten has probably changed its format, and fails, so the
/// last good copy stays in use rather than an empty or half-read one.
/// </summary>
internal static class BlocklistParsers
{
    /// <summary>Longer lines are junk and not looked into: no entry or Spamhaus object comes near.</summary>
    public const int MaxLineLength = 256;

    /// <summary>More entries than this in one feed is not a list nginx should hold in memory.</summary>
    public const int MaxEntries = 500_000;

    private static readonly JsonDocumentOptions _json = new() { MaxDepth = 4 };

    public static BlocklistParse Parse(BlocklistFormat format, string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var entries = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var junk = 0;
        foreach (var raw in Lines(text))
        {
            var line = raw.Trim();
            if (line.Length == 0)
            {
                continue;
            }

            if (line.Length > MaxLineLength)
            {
                junk++;
                continue;
            }

            var entry = format switch
            {
                BlocklistFormat.PlainList => PlainEntry(line, out var comment) ?? (comment ? string.Empty : null),
                BlocklistFormat.SpamhausJson => SpamhausEntry(line),
                _ => throw new ArgumentOutOfRangeException(nameof(format), format, null),
            };
            if (entry is null)
            {
                junk++;
            }
            else if (entry.Length > 0 && seen.Add(entry))
            {
                entries.Add(entry);
            }
        }

        return new BlocklistParse(entries, junk, Problem(entries.Count, junk));
    }

    private static string? Problem(int entries, int junk)
    {
        if (entries > MaxEntries)
        {
            return string.Create(CultureInfo.InvariantCulture, $"The list has {entries:N0} entries, more than the {MaxEntries:N0} a server takes from one list.");
        }

        if (entries == 0)
        {
            return junk == 0
                ? "The list was empty."
                : "None of the list could be read as addresses; its format may have changed.";
        }

        return junk * 10L > entries + junk
            ? string.Create(CultureInfo.InvariantCulture, $"{junk:N0} of {entries + junk:N0} lines of the list were not addresses; its format may have changed.")
            : null;
    }

    private static IEnumerable<string> Lines(string text)
    {
        var start = text.Length > 0 && text[0] == '﻿' ? 1 : 0;
        while (start < text.Length)
        {
            var end = text.IndexOf('\n', start);
            if (end < 0)
            {
                end = text.Length;
            }

            yield return text[start..end];
            start = end + 1;
        }
    }

    /// <summary>
    /// The entry on a plain line, or null for junk. A line that is a comment, or an entry followed
    /// by a space and a comment ("1.10.16.0/20 ; SBL256894"), is fine; <paramref name="comment"/>
    /// says the whole line was one.
    /// </summary>
    private static string? PlainEntry(string line, out bool comment)
    {
        comment = line[0] is '#' or ';';
        if (comment)
        {
            return null;
        }

        var space = line.IndexOfAny([' ', '\t']);
        if (space >= 0)
        {
            var rest = line[space..].TrimStart();
            if (rest[0] is not ('#' or ';'))
            {
                return null;
            }

            line = line[..space];
        }

        return Entry(line);
    }

    /// <summary>The "cidr" of a Spamhaus object line; the metadata line is skipped (an empty entry); anything else is junk.</summary>
    private static string? SpamhausEntry(string line)
    {
        if (line[0] != '{')
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(line, _json);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object)
            {
                return null;
            }

            if (root.TryGetProperty("type", out var type) && type.ValueKind == JsonValueKind.String && type.GetString() == "metadata")
            {
                return string.Empty;
            }

            return root.TryGetProperty("cidr", out var cidr) && cidr.ValueKind == JsonValueKind.String && cidr.GetString() is { } text
                ? Entry(text)
                : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>The canonical network, or null when it is not one nginx would read the same way.</summary>
    public static string? Entry(string text)
    {
        if (!NginxAddresses.TryParseNetwork(text, out var canonical, out _))
        {
            return null;
        }

        var slash = canonical.IndexOf('/', StringComparison.Ordinal);
        var address = IPAddress.Parse(slash < 0 ? canonical : canonical[..slash]);

        // IPv4 written inside IPv6 is matched by nginx only against IPv6 visitors, never the IPv4
        // one the list means. The IPv4-compatible range is reserved and the filter drops it.
        return address.IsIPv4MappedToIPv6 || (canonical.Contains(':', StringComparison.Ordinal) && canonical.Contains('.', StringComparison.Ordinal))
            ? null
            : canonical;
    }
}
