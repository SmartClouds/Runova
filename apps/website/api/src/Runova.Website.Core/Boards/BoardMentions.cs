using System.Globalization;
using System.Text.RegularExpressions;

namespace Runova.Website.Core.Boards;

/// <summary>Who a comment names. Whether they may read it is for the caller to check.</summary>
public sealed record Mentioned(IReadOnlySet<long> UserIds, bool Everyone);

/// <summary>
/// Mentions in a comment: <c>@[Name](user:12)</c>, or <c>@[Everyone](user:all)</c>. The id counts
/// and the name is only what people read.
/// </summary>
public static partial class BoardMentions
{
    private const string All = "all";

    public static Mentioned In(string? text)
    {
        var ids = Token().Matches(text ?? "").Select(m => m.Groups["id"].Value).ToHashSet(StringComparer.Ordinal);
        return new Mentioned(
            ids.Where(i => i != All).Select(i => long.Parse(i, NumberStyles.None, CultureInfo.InvariantCulture)).ToHashSet(),
            ids.Contains(All));
    }

    /// <summary>The text as a notice shows it: mentions as <c>@Name</c>, on one line, cut to a length.</summary>
    public static string Plain(string text, int max)
    {
        var line = BoardText.OneLine(Token().Replace(text, "@${name}"));
        return line.Length <= max ? line : string.Concat(line.AsSpan(0, max - 3), "...");
    }

    [GeneratedRegex(@"@\[(?<name>[^\]\r\n]{1,120})\]\(user:(?<id>all|[0-9]{1,18})\)", RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture)]
    private static partial Regex Token();
}
