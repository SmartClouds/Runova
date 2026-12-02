namespace Runova.Website.Core.Paging;

/// <summary>
/// The values one list's <c>sort</c> parameter takes: a fixed list, each standing for an order the
/// code spells out. The text a caller sends is only ever compared with these, so none of it
/// reaches a query.
/// </summary>
public sealed class SortValues<TSort>(TSort fallback, params (string Text, TSort Sort)[] values)
    where TSort : struct, Enum
{
    /// <summary>
    /// The order <paramref name="text"/> names, or the fallback when there is none. An unknown
    /// value is named in <paramref name="errors"/>, and the query must then not be used.
    /// </summary>
    public TSort Parse(string? text, Dictionary<string, string[]> errors)
    {
        if (text is null)
        {
            return fallback;
        }

        foreach (var (name, sort) in values)
        {
            if (string.Equals(name, text, StringComparison.Ordinal))
            {
                return sort;
            }
        }

        errors["sort"] = [$"sort is {string.Join(", ", values[..^1].Select(v => v.Text))} or {values[^1].Text}."];
        return fallback;
    }
}
