using System.Globalization;

namespace Runova.Website.Core.Boards;

public enum CardTermKind
{
    /// <summary>Words in the title, the description, a checklist or a comment.</summary>
    Text,
    Number,
    Member,
    Label,
    List,
    Board,
    Due,
    Is,
    Has,
}

/// <summary>One thing a search asks for. A card has to match every term, and none that has <paramref name="Not"/>.</summary>
public sealed record CardTerm(CardTermKind Kind, string Value, bool Not);

/// <summary>
/// Reads what people type to find cards (E139): <c>launch "press kit" @me label:bug due:week
/// -is:archived</c>. Nothing here is ever an error: what is not a known operator is a word to
/// look for.
/// </summary>
public static class CardQuery
{
    public const int MaxTerms = 20;
    public const int MaxLength = 500;

    public static IReadOnlyList<string> Dues { get; } = ["overdue", "day", "week", "month", "none", "any"];

    public static IReadOnlyList<string> States { get; } = ["open", "done", "archived", "starred", "watching", "template"];

    public static IReadOnlyList<string> Contents { get; } = ["description", "checklist", "comments", "files", "members", "labels", "cover"];

    public static IReadOnlyList<CardTerm> Parse(string? query)
    {
        var text = BoardText.OneLine(query ?? "");
        text = text.Length > MaxLength ? text[..MaxLength] : text;
        return [.. Words(text).Select(Term).OfType<CardTerm>().Take(MaxTerms)];
    }

    private static CardTerm? Term((string Text, bool Quoted) word)
    {
        var (text, quoted) = word;
        if (quoted)
        {
            return Of(CardTermKind.Text, text, not: false);
        }

        var not = text.Length > 1 && text[0] == '-';
        var rest = not ? text[1..] : text;
        if (rest.Length > 1 && rest[0] == '#' && int.TryParse(rest.AsSpan(1), NumberStyles.None, CultureInfo.InvariantCulture, out var number))
        {
            return Of(CardTermKind.Number, number.ToString(CultureInfo.InvariantCulture), not);
        }

        if (rest.Length > 1 && rest[0] == '@')
        {
            return Of(CardTermKind.Member, Unquote(rest[1..]), not);
        }

        var colon = rest.IndexOf(':', StringComparison.Ordinal);
        var value = Unquote(rest[(colon + 1)..]);
        var kind = colon <= 0 || value.Length == 0 ? null : rest[..colon].ToLowerInvariant() switch
        {
            "label" => CardTermKind.Label,
            "list" => CardTermKind.List,
            "board" => CardTermKind.Board,
            "due" when Known(Dues) => CardTermKind.Due,
            "is" when Known(States) => CardTermKind.Is,
            "has" when Known(Contents) => CardTermKind.Has,
            _ => (CardTermKind?)null,
        };
        return kind switch
        {
            null => Of(CardTermKind.Text, Unquote(rest), not),
            CardTermKind.Due or CardTermKind.Is or CardTermKind.Has => Of(kind.Value, value.ToLowerInvariant(), not),
            _ => Of(kind.Value, value, not),
        };

        bool Known(IReadOnlyList<string> values) => values.Contains(value, StringComparer.OrdinalIgnoreCase);
    }

    private static CardTerm? Of(CardTermKind kind, string value, bool not) => value.Trim() is { Length: > 0 } clean ? new CardTerm(kind, clean, not) : null;

    private static string Unquote(string text) => text.Trim('"');

    /// <summary>Splits at spaces outside quotes. A quote left open runs to the end.</summary>
    private static IEnumerable<(string Text, bool Quoted)> Words(string text)
    {
        var at = 0;
        while (at < text.Length)
        {
            if (text[at] == ' ')
            {
                at++;
                continue;
            }

            var start = at;
            var inQuotes = false;
            while (at < text.Length && (inQuotes || text[at] != ' '))
            {
                inQuotes ^= text[at] == '"';
                at++;
            }

            var word = text[start..at];
            yield return word[0] == '"' ? (Unquote(word), true) : (word, false);
        }
    }
}
