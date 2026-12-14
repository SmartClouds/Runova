using System.Security.Cryptography;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using Runova.Mail.Spam;

namespace Runova.Mail.Messages;

/// <summary>What the server wants to know of a letter's HTML as it comes in.</summary>
/// <param name="Text">What it says.</param>
/// <param name="HasMisleadingLink">A link whose text is an address, and leads somewhere else.</param>
internal sealed record HtmlLook(string Text, bool HasMisleadingLink);

/// <summary>A picture somebody pasted into their text, which goes out as a file of its own.</summary>
internal sealed record HtmlPicture(string FileName, string ContentType, byte[] Content, string ContentId);

/// <summary>HTML a person wrote, cleaned, and the same in plain words.</summary>
internal sealed record WrittenHtml(string Html, string Text, IReadOnlyList<HtmlPicture> Pictures);

/// <summary>
/// Everything that parses HTML. Where the HTML is not the server's own, <see cref="HtmlReader"/> has
/// this run in another process: the limits in <see cref="BoundedHtml"/> stop what is known to be
/// dangerous, and a library this big has more ways to be kept busy than anybody has listed.
/// </summary>
internal static partial class HtmlWork
{
    public static HtmlLook Look(string html)
    {
        // Also done here, so that a letter nobody can open without trouble is known for one as it comes in.
        HtmlCleaner.Clean(html, remoteImages: false);
        return new HtmlLook(HtmlText.Of(html), SpamFilter.HasMisleadingLink(html));
    }

    /// <param name="picturesOf">The message whose pasted pictures become files, or null to leave them in the text.</param>
    public static WrittenHtml Write(string html, Guid? picturesOf)
    {
        var clean = HtmlCleaner.Clean(html, remoteImages: true).Html;
        var pictures = new List<HtmlPicture>();
        if (picturesOf is { } id)
        {
            clean = TakePictures(clean, id, pictures);
        }

        return new WrittenHtml(clean, HtmlText.Of(clean), pictures);
    }

    /// <summary>Moves pictures that are written into the HTML to files next to it.</summary>
    private static string TakePictures(string html, Guid id, List<HtmlPicture> pictures)
    {
        if (!html.Contains("data:", StringComparison.Ordinal))
        {
            return html;
        }

        using var document = BoundedHtml.Parse(html);
        var changed = false;
        foreach (var picture in document.QuerySelectorAll("img[src]"))
        {
            if (DataPicture().Match(picture.GetAttribute("src")!) is not { Success: true } match)
            {
                continue;
            }

            changed = true;
            var content = new byte[match.Groups["data"].Length];
            if (!Convert.TryFromBase64String(match.Groups["data"].Value, content, out var length) || length == 0)
            {
                picture.RemoveAttribute("src");
                continue;
            }

            // Named after what is in it, so the same picture is the same file every time.
            var hash = Convert.ToHexStringLower(SHA256.HashData(content.AsSpan(0, length)))[..20];
            var contentId = $"{hash}.{id:N}@runova-mail";
            if (pictures.All(file => file.ContentId != contentId))
            {
                var kind = match.Groups["kind"].Value;
                pictures.Add(new HtmlPicture($"picture-{hash[..8]}.{(kind == "jpeg" ? "jpg" : kind)}", "image/" + kind, content[..length], contentId));
            }

            picture.SetAttribute("src", "cid:" + contentId);
        }

        return changed ? document.Body!.InnerHtml : html;
    }

    [GeneratedRegex("^data:image/(?<kind>png|jpeg|gif|webp);base64,(?<data>.*)$", RegexOptions.CultureInvariant | RegexOptions.Singleline)]
    private static partial Regex DataPicture();
}
