namespace Runova.Mail.Cloudflare;

/// <summary>
/// The TXT record that says who may send for a domain. There can be only one, so what this server
/// adds goes into the one that is there.
/// </summary>
internal static class SpfRecord
{
    private const string Start = "v=spf1";
    private const string Redirect = "redirect=";

    public static bool Is(string content) =>
        content.StartsWith(Start, StringComparison.OrdinalIgnoreCase) && (content.Length == Start.Length || content[Start.Length] == ' ');

    /// <summary>
    /// One record that allows whoever any of them did. What happens to everybody else is taken from
    /// the first, which is the one the person wrote.
    /// </summary>
    public static string Merge(IEnumerable<string> records)
    {
        string? rest = null;
        var terms = new List<string>();
        foreach (var term in records.SelectMany(TermsOf))
        {
            if (IsAll(term))
            {
                rest ??= term;
            }
            else
            {
                // A redirect only counts in a record with no "all", and an include says the same here.
                var kept = term.StartsWith(Redirect, StringComparison.OrdinalIgnoreCase) ? "include:" + term[Redirect.Length..] : term;
                if (!terms.Contains(kept, StringComparer.OrdinalIgnoreCase))
                {
                    terms.Add(kept);
                }
            }
        }

        return string.Join(' ', [Start, .. terms, rest ?? "~all"]);
    }

    /// <summary>The record with this term in it. As it is when it has it already.</summary>
    public static string With(string record, string term) =>
        TermsOf(record).Contains(term, StringComparer.OrdinalIgnoreCase) ? record : Merge([record, $"{Start} {term}"]);

    /// <summary>The record without this term, or null when nobody is left in it.</summary>
    public static string? Without(string record, string term)
    {
        var terms = TermsOf(record).ToList();
        if (terms.RemoveAll(t => string.Equals(t, term, StringComparison.OrdinalIgnoreCase)) == 0)
        {
            return record;
        }

        return terms.All(IsAll) ? null : string.Join(' ', [Start, .. terms]);
    }

    private static IEnumerable<string> TermsOf(string record) => record.Split(' ', StringSplitOptions.RemoveEmptyEntries).Skip(1);

    private static bool IsAll(string term) => term.TrimStart('+', '-', '~', '?').Equals("all", StringComparison.OrdinalIgnoreCase);
}
