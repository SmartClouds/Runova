namespace Runova.Mail.Data;

/// <summary>
/// Turns what somebody typed into a pattern for <c>LIKE</c>, in which nothing they typed is special.
/// The query has to name <see cref="Escape"/>.
/// </summary>
internal static class LikePattern
{
    public const string Escape = "\\";

    public static string Containing(string text) => $"%{Literal(text.Trim())}%";

    /// <summary>The text itself, for a pattern that has more around it.</summary>
    public static string Literal(string text) => text
        .Replace(Escape, Escape + Escape, StringComparison.Ordinal)
        .Replace("%", Escape + "%", StringComparison.Ordinal)
        .Replace("_", Escape + "_", StringComparison.Ordinal);
}
