using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace Runova.ServerCore.ServerChanges;

/// <summary>
/// One line of an authorized_keys file, as the check keeps it: the key's short type, its SHA256
/// fingerprint, its comment and the names of the options before it. The key itself is never
/// kept. A line sshd would not read has a Problem and no fingerprint or comment, since it may be
/// anything at all. LineHash (SHA-256 of the line) tells two lines apart for an undo.
/// </summary>
internal sealed record AuthorizedKeyLine(
    int LineNumber,
    string LineHash,
    string? Type,
    string? Fingerprint,
    string? Comment,
    string[] Options,
    string? Problem = null);

internal static class AuthorizedKeys
{
    public const int MaxComment = 200;

    private static readonly Dictionary<string, string> _types = new(StringComparer.Ordinal)
    {
        ["ssh-ed25519"] = "ED25519",
        ["ssh-rsa"] = "RSA",
        ["ssh-dss"] = "DSA",
        ["ecdsa-sha2-nistp256"] = "ECDSA",
        ["ecdsa-sha2-nistp384"] = "ECDSA",
        ["ecdsa-sha2-nistp521"] = "ECDSA",
        ["sk-ssh-ed25519@openssh.com"] = "ED25519-SK",
        ["sk-ecdsa-sha2-nistp256@openssh.com"] = "ECDSA-SK",
    };

    private const string CertSuffix = "-cert-v01@openssh.com";

    private const byte NewLine = 10;

    public static IReadOnlyList<AuthorizedKeyLine> Parse(string text)
    {
        ArgumentNullException.ThrowIfNull(text);
        var lines = new List<AuthorizedKeyLine>();
        var number = 0;
        foreach (var raw in text.Split('\n'))
        {
            number++;
            var line = raw.TrimEnd('\r').Trim();
            if (line.Length == 0 || line.StartsWith('#'))
            {
                continue;
            }

            lines.Add(ParseLine(line, number));
        }

        return lines;
    }

    /// <summary>The fingerprint ssh-keygen -lf prints for a key's base64 blob, or null when it is not base64.</summary>
    public static string? FingerprintOf(string base64)
    {
        try
        {
            return "SHA256:" + Convert.ToBase64String(SHA256.HashData(Convert.FromBase64String(base64))).TrimEnd('=');
        }
        catch (FormatException)
        {
            return null;
        }
    }

    /// <summary>
    /// The text without its line <paramref name="lineNumber"/> (counted from 1, as Parse counts),
    /// every other byte as it was, line endings included.
    /// </summary>
    public static string WithoutLine(string text, int lineNumber)
    {
        ArgumentNullException.ThrowIfNull(text);
        return Encoding.UTF8.GetString(WithoutLine(Encoding.UTF8.GetBytes(text), lineNumber));
    }

    /// <summary>The file's bytes without one line, so nothing else in it changes, whatever its encoding.</summary>
    public static byte[] WithoutLine(byte[] content, int lineNumber)
    {
        ArgumentNullException.ThrowIfNull(content);
        var start = 0;
        for (var line = 1; line < lineNumber; line++)
        {
            var next = Array.IndexOf(content, NewLine, start);
            if (next < 0)
            {
                throw new ArgumentOutOfRangeException(nameof(lineNumber));
            }

            start = next + 1;
        }

        var end = Array.IndexOf(content, NewLine, start);
        return end < 0 ? content[..start] : [.. content[..start], .. content[(end + 1)..]];
    }

    public static string HashLine(string line) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(line)));

    private static AuthorizedKeyLine ParseLine(string line, int number)
    {
        var hash = HashLine(line);
        var position = 0;
        var options = Array.Empty<string>();
        var first = NextWord(line, ref position, quotes: true);
        if (first is null)
        {
            return Unreadable(number, hash, "The line has an unfinished quote.");
        }

        if (!IsType(first))
        {
            options = OptionNames(first);
            first = NextWord(line, ref position, quotes: false);
            if (first is null || !IsType(first))
            {
                return Unreadable(number, hash, "The line has no key type sshd knows.");
            }
        }

        var blob = NextWord(line, ref position, quotes: false);
        if (blob is null || !TryDecode(blob, out var bytes) || InnerType(bytes) != first)
        {
            return Unreadable(number, hash, "The key itself cannot be read.");
        }

        var comment = line[position..].Trim();
        var shortType = _types[first.EndsWith(CertSuffix, StringComparison.Ordinal) ? first[..^CertSuffix.Length] : first]
            + (first.EndsWith(CertSuffix, StringComparison.Ordinal) ? "-CERT" : string.Empty);
        return new AuthorizedKeyLine(
            number,
            hash,
            shortType,
            "SHA256:" + Convert.ToBase64String(SHA256.HashData(bytes)).TrimEnd('='),
            comment.Length == 0 ? null : comment.Length > MaxComment ? comment[..MaxComment] : comment,
            options);
    }

    private static AuthorizedKeyLine Unreadable(int number, string hash, string problem) =>
        new(number, hash, null, null, null, [], problem);

    private static bool IsType(string word) =>
        _types.ContainsKey(word) || (word.EndsWith(CertSuffix, StringComparison.Ordinal) && _types.ContainsKey(word[..^CertSuffix.Length]));

    /// <summary>The next word, from the position past any spaces. Quoted parts (with \" inside) may hold spaces when allowed; null for nothing left or an open quote.</summary>
    private static string? NextWord(string line, ref int position, bool quotes)
    {
        while (position < line.Length && char.IsWhiteSpace(line[position]))
        {
            position++;
        }

        if (position >= line.Length)
        {
            return null;
        }

        var start = position;
        var quoted = false;
        while (position < line.Length)
        {
            var c = line[position];
            if (quotes && c == '\\' && quoted && position + 1 < line.Length)
            {
                position += 2;
                continue;
            }

            if (quotes && c == '"')
            {
                quoted = !quoted;
            }
            else if (!quoted && char.IsWhiteSpace(c))
            {
                break;
            }

            position++;
        }

        return quoted ? null : line[start..position];
    }

    /// <summary>The names of comma-separated options, where quoted values may hold commas.</summary>
    private static string[] OptionNames(string options)
    {
        var names = new List<string>();
        var start = 0;
        var quoted = false;
        for (var i = 0; i <= options.Length; i++)
        {
            if (i < options.Length)
            {
                var c = options[i];
                if (c == '\\' && quoted)
                {
                    i++;
                    continue;
                }

                if (c == '"')
                {
                    quoted = !quoted;
                    continue;
                }

                if (quoted || c != ',')
                {
                    continue;
                }
            }

            var option = options[start..i];
            var equals = option.IndexOf('=', StringComparison.Ordinal);
            var name = (equals < 0 ? option : option[..equals]).Trim().ToLowerInvariant();
            if (name.Length > 0 && !names.Contains(name))
            {
                names.Add(name);
            }

            start = i + 1;
        }

        return [.. names];
    }

    private static bool TryDecode(string base64, out byte[] bytes)
    {
        try
        {
            bytes = Convert.FromBase64String(base64);
            return bytes.Length > 4;
        }
        catch (FormatException)
        {
            bytes = [];
            return false;
        }
    }

    /// <summary>The type the blob names in its first field.</summary>
    private static string? InnerType(byte[] blob)
    {
        var length = BinaryPrimitives.ReadInt32BigEndian(blob);
        return length <= 0 || length > blob.Length - 4 ? null : Encoding.ASCII.GetString(blob, 4, length);
    }
}
