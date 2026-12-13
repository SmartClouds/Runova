using System.Text;
using System.Text.RegularExpressions;

namespace Runova.Mail.Messages;

/// <summary>
/// Reads an Authentication-Results header (RFC 8601) as far as the server needs it. Parts of the
/// header are the sender's own words, such as the envelope sender, so quoted text and comments are
/// taken out before anything is looked for: a result only counts where the checking server writes it.
/// </summary>
internal static partial class AuthenticationResults
{
    /// <summary>The verdict, or null when another server wrote the header or it makes no sense.</summary>
    public static SenderChecks? Read(string header, string server)
    {
        if (Split(header) is not [var by, .. var results] || !string.Equals(FirstWord(by.Text), server, StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        string? spf = null, dmarc = null, policy = null;
        var dkim = new List<string>();
        foreach (var (text, comment) in results)
        {
            if (Result().Match(text) is not { Success: true } match)
            {
                continue;
            }

            var value = match.Groups["result"].Value.ToLowerInvariant();
            switch (match.Groups["method"].Value.ToLowerInvariant())
            {
                case "spf":
                    spf ??= value;
                    break;
                case "dkim":
                    dkim.Add(value);
                    break;
                case "dmarc" when dmarc is null:
                    dmarc = value;
                    policy = Policy().Match(comment) is { Success: true } found ? found.Groups[1].Value.ToLowerInvariant() : null;
                    break;
            }
        }

        // A message can be signed more than once, and one good signature is enough.
        return new SenderChecks(spf, dkim.Contains("pass") ? "pass" : dkim.FirstOrDefault(), dmarc, policy);
    }

    private static string FirstWord(string text) => text.Trim().Split(' ', '\t')[0];

    /// <summary>
    /// The parts between semicolons, each without its quoted text and comments, next to its first
    /// comment. Nothing at all when a quote or comment never ends.
    /// </summary>
    private static List<(string Text, string Comment)> Split(string header)
    {
        var parts = new List<(string, string)>();
        var text = new StringBuilder();
        var comment = new StringBuilder();
        var comments = 0;
        var depth = 0;
        var quoted = false;
        for (var i = 0; i < header.Length; i++)
        {
            var character = header[i];
            if (character == '\\' && (quoted || depth > 0))
            {
                i++;
            }
            else if (quoted)
            {
                quoted = character != '"';
            }
            else if (character == '"' && depth == 0)
            {
                quoted = true;
            }
            else if (character == '(')
            {
                comments += depth++ == 0 ? 1 : 0;
            }
            else if (character == ')' && depth > 0)
            {
                depth--;
            }
            else if (depth > 0)
            {
                if (depth == 1 && comments == 1)
                {
                    comment.Append(character);
                }
            }
            else if (character == ';')
            {
                parts.Add((text.ToString(), comment.ToString()));
                text.Clear();
                comment.Clear();
                comments = 0;
            }
            else
            {
                text.Append(character);
            }
        }

        if (quoted || depth > 0)
        {
            return [];
        }

        parts.Add((text.ToString(), comment.ToString()));
        return parts;
    }

    [GeneratedRegex(@"^\s*(?<method>spf|dkim|dmarc)\s*=\s*(?<result>[a-z]+)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Result();

    [GeneratedRegex(@"\bp=(none|quarantine|reject)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Policy();
}
