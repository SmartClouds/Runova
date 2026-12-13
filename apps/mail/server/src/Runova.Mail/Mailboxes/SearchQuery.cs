using System.Globalization;
using System.Text;

namespace Runova.Mail.Mailboxes;

/// <summary>
/// What somebody typed into the search box: words, "phrases" and <c>operator:value</c> pairs.
/// </summary>
/// <remarks>
/// Nothing of it is passed on as syntax. Every word becomes a quoted string for FTS5 with the quotes
/// in it doubled, so its own operators (OR, NEAR, *, column:) are only ever words to look for.
/// </remarks>
internal sealed record SearchQuery
{
    /// <summary>Longer ones are cut. Nobody types this much.</summary>
    public const int MaxLength = 500;

    private const int MaxWords = 30;

    private static readonly HashSet<string> _operators = new(StringComparer.OrdinalIgnoreCase)
    {
        "from", "to", "subject", "in", "label", "has", "is", "after", "before",
    };

    /// <summary>The FTS5 expression, or null when there are no words to look for.</summary>
    public string? Match { get; private init; }

    /// <summary>A folder by kind or name.</summary>
    public string? Folder { get; private init; }

    public string? Label { get; private init; }

    public bool? Read { get; private init; }

    public bool Starred { get; private init; }

    public bool HasAttachment { get; private init; }

    /// <summary>From the start of this day, in UTC.</summary>
    public long? After { get; private init; }

    /// <summary>Until the start of this day, in UTC.</summary>
    public long? Before { get; private init; }

    /// <summary>An operator asks for something that can not be, such as <c>after:someday</c>.</summary>
    public bool FindsNothing { get; private init; }

    public static SearchQuery Parse(string text)
    {
        var query = new SearchQuery();
        var words = new List<string>();
        foreach (var (name, value) in Split(text.Length > MaxLength ? text[..MaxLength] : text))
        {
            if (words.Count == MaxWords)
            {
                break;
            }

            if (name is not null && value.Trim().Length == 0)
            {
                continue;
            }

            switch (name)
            {
                case "from":
                    AddWord(words, value, "sender");
                    break;
                case "to":
                    AddWord(words, value, "recipients");
                    break;
                case "subject":
                    AddWord(words, value, "subject");
                    break;
                case "in":
                    query = query with { Folder = value.Trim() };
                    break;
                case "label":
                    query = query with { Label = value.Trim() };
                    break;
                case "has":
                    query = value.Trim().ToLowerInvariant() is "attachment" or "attachments" or "file"
                        ? query with { HasAttachment = true }
                        : query with { FindsNothing = true };
                    break;
                case "is":
                    query = value.Trim().ToLowerInvariant() switch
                    {
                        "unread" => query with { Read = false },
                        "read" => query with { Read = true },
                        "starred" => query with { Starred = true },
                        _ => query with { FindsNothing = true },
                    };
                    break;
                case "after" or "before":
                    query = Day(value) is not { } day ? query with { FindsNothing = true }
                        : name == "after" ? query with { After = day } : query with { Before = day };
                    break;
                default:
                    AddWord(words, value, column: null);
                    break;
            }
        }

        return query with { Match = words.Count == 0 ? null : string.Join(" AND ", words) };
    }

    private static void AddWord(List<string> words, string value, string? column)
    {
        // A string with nothing in it the index knows would make FTS5 refuse the whole expression.
        var clean = value.Replace("\0", string.Empty, StringComparison.Ordinal);
        if (clean.Any(char.IsLetterOrDigit))
        {
            var quoted = $"\"{clean.Replace("\"", "\"\"", StringComparison.Ordinal)}\"*";
            words.Add(column is null ? quoted : $"{column} : {quoted}");
        }
    }

    private static long? Day(string value) =>
        DateTimeOffset.TryParseExact(value.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var day)
            ? day.ToUnixTimeMilliseconds()
            : null;

    /// <summary>Splits at spaces outside quotes. A part is an operator when a known name and a colon start it.</summary>
    private static IEnumerable<(string? Name, string Value)> Split(string text)
    {
        var part = new StringBuilder();
        string? name = null;
        var quoted = false;
        foreach (var character in text.Append(' '))
        {
            if (character == '"')
            {
                if (quoted || part.Length > 0)
                {
                    yield return (name, part.ToString());
                    name = null;
                    part.Clear();
                }

                quoted = !quoted;
            }
            else if (char.IsWhiteSpace(character) && !quoted)
            {
                if (part.Length > 0)
                {
                    yield return (name, part.ToString());
                }

                name = null;
                part.Clear();
            }
            else if (character == ':' && !quoted && name is null
                && _operators.Contains(part.ToString()))
            {
                name = part.ToString().ToLowerInvariant();
                part.Clear();
            }
            else
            {
                part.Append(character);
            }
        }

        // A quote that was never closed.
        if (part.Length > 0)
        {
            yield return (name, part.ToString());
        }
    }
}
