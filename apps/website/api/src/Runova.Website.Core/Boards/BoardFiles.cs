using System.Globalization;

namespace Runova.Website.Core.Boards;

/// <summary>What people attach to a card: the names of files and the addresses of links, made safe to store and show.</summary>
public static class BoardFiles
{
    public const long MaxBytes = 25 * 1024 * 1024;

    /// <summary>All the files on a team's boards together.</summary>
    public const long MaxTeamBytes = 2L * 1024 * 1024 * 1024;

    /// <summary>
    /// The last part of whatever path came with the file, without control characters or the ones
    /// that turn text around, which can make <c>exe</c> read as <c>pdf</c>. It names the download
    /// only: where the file is stored never depends on it.
    /// </summary>
    public static string CleanName(string? name)
    {
        var last = (name ?? "").Split('/', '\\')[^1];
        var clean = string.Concat(last.Where(c => !char.IsControl(c) && char.GetUnicodeCategory(c) is not (
            UnicodeCategory.Format or UnicodeCategory.LineSeparator or UnicodeCategory.ParagraphSeparator or UnicodeCategory.Surrogate))).Trim();
        if (clean.Trim('.').Length == 0)
        {
            return "file";
        }

        if (clean.Length <= BoardLimits.FileName)
        {
            return clean;
        }

        var ending = Path.GetExtension(clean);
        ending = ending.Length <= 20 ? ending : "";
        return string.Concat(clean.AsSpan(0, BoardLimits.FileName - ending.Length), ending);
    }

    /// <summary>The address in full, or null when it is not one a browser opens as a page. No scheme means https.</summary>
    public static string? CleanUrl(string? text)
    {
        var url = (text ?? "").Trim();
        if (url.Length is 0 or > BoardLimits.LinkUrl || url.Any(c => char.IsWhiteSpace(c) || char.IsControl(c)))
        {
            return null;
        }

        if (!url.Contains(':', StringComparison.Ordinal) && url.Contains('.', StringComparison.Ordinal))
        {
            url = "https://" + url;
        }

        return Uri.TryCreate(url, UriKind.Absolute, out var uri)
            && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            && uri.Host.Length > 0
            && uri.UserInfo.Length == 0
            && uri.AbsoluteUri.Length <= BoardLimits.LinkUrl
                ? uri.AbsoluteUri
                : null;
    }
}
