using System.Text.RegularExpressions;

namespace Runova.Website.Core.Boards;

/// <summary>Cleans what people type before it is stored. PostgreSQL refuses a NUL in text.</summary>
public static partial class BoardText
{
    /// <summary>A name or title: one line, trimmed, with line breaks and tabs as spaces.</summary>
    public static string OneLine(string text) => LineBreaks().Replace(text.Replace("\0", "", StringComparison.Ordinal), " ").Trim();

    /// <summary>A description or comment, with its lines as they are, or null when there is nothing in it.</summary>
    public static string? Block(string? text) =>
        string.IsNullOrWhiteSpace(text) ? null : text.Replace("\0", "", StringComparison.Ordinal).ReplaceLineEndings("\n").TrimEnd();

    /// <summary>The escape character <see cref="Containing"/> uses, for the query to name.</summary>
    public const string LikeEscape = "\\";

    /// <summary>A LIKE pattern for text that contains this, with its own wildcards taken literally.</summary>
    public static string Containing(string text) =>
        $"%{text.Replace("\0", "", StringComparison.Ordinal).Trim().Replace(@"\", @"\\", StringComparison.Ordinal).Replace("%", @"\%", StringComparison.Ordinal).Replace("_", @"\_", StringComparison.Ordinal)}%";

    [GeneratedRegex(@"[\r\n\t\v\f]+", RegexOptions.CultureInvariant)]
    private static partial Regex LineBreaks();
}
