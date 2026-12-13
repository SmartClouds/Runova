using System.Net;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using AngleSharp.Html.Dom;
using Ganss.Xss;

namespace Runova.Mail.Messages;

/// <summary>HTML that is safe to show, and whether pictures from the internet were left out of it.</summary>
internal sealed record CleanedHtml(string Html, bool HasRemoteImages);

/// <summary>
/// Makes an HTML body safe to show. Only known tags, attributes and styles stay, and nothing in the
/// result runs, submits, covers the app around it or loads from the internet unless the person asked
/// for the pictures. The clients show it in a frame without scripts on top of that.
/// </summary>
internal static partial class HtmlCleaner
{
    private static readonly string[] _tags =
    [
        "style", "a", "abbr", "acronym", "address", "article", "aside", "b", "bdi", "bdo", "big", "blockquote",
        "br", "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "details", "dfn", "dir", "div", "dl", "dt", "em",
        "figcaption", "figure", "font", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "i", "img", "ins", "kbd", "li",
        "main", "mark", "nav", "ol", "p", "pre", "q", "s", "samp", "section", "small", "span", "strike", "strong", "sub", "summary",
        "sup", "table", "tbody", "td", "tfoot", "th", "thead", "time", "tr", "tt", "u", "ul", "var", "wbr",
    ];

    private static readonly string[] _attributes =
    [
        "align", "alt", "background", "bgcolor", "border", "cellpadding", "cellspacing", "class", "color", "cols", "colspan", "dir",
        "face", "height", "href", "lang", "nowrap", "open", "reversed", "rowspan", "size", "span", "src", "start", "style", "title",
        "type", "valign", "value", "width",
    ];

    /// <summary>These could lay something over the app, or put words where the sender's own are not.</summary>
    private static readonly string[] _refusedStyles = ["position", "top", "right", "bottom", "left", "inset", "z-index", "cursor", "content"];

    private static readonly string[] _linkSchemes = [Uri.UriSchemeHttp, Uri.UriSchemeHttps, Uri.UriSchemeMailto, "tel"];

    public static CleanedHtml Clean(string html, bool remoteImages)
    {
        try
        {
            var hasRemote = false;
            var sanitizer = NewSanitizer(remoteImages, () => hasRemote = true);
            using var document = sanitizer.SanitizeDom(BoundedHtml.Cut(html));
            foreach (var element in document.All.ToList())
            {
                hasRemote |= Finish(element, remoteImages);
            }

            return new CleanedHtml(document.Body!.InnerHtml, hasRemote);
        }
        catch (HtmlTooComplexException)
        {
            return new CleanedHtml($"<pre>{WebUtility.HtmlEncode(BoundedHtml.TextWithoutParsing(html))}</pre>", false);
        }
    }

    private static HtmlSanitizer NewSanitizer(bool remoteImages, Action onRemote)
    {
        var sanitizer = new HtmlSanitizer(new HtmlSanitizerOptions
        {
            AllowedTags = new HashSet<string>(_tags, StringComparer.OrdinalIgnoreCase),
            AllowedAttributes = new HashSet<string>(_attributes, StringComparer.OrdinalIgnoreCase),
            AllowedCssProperties = new HashSet<string>(HtmlSanitizerDefaults.AllowedCssProperties.Except(_refusedStyles), StringComparer.OrdinalIgnoreCase),
            AllowedAtRules = new HashSet<AngleSharp.Css.Dom.CssRuleType> { AngleSharp.Css.Dom.CssRuleType.Style, AngleSharp.Css.Dom.CssRuleType.Media },
            AllowedSchemes = new HashSet<string>([.. _linkSchemes, "cid", "data"], StringComparer.OrdinalIgnoreCase),
            UriAttributes = new HashSet<string>(["href", "src", "background"], StringComparer.OrdinalIgnoreCase),
        })
        {
            HtmlParserFactory = BoundedHtml.NewParser,
            DisallowCssPropertyValue = remoteImages ? LoadsOtherThanHttps() : LoadsAnything(),
        };
        sanitizer.RemovingStyle += (_, e) =>
        {
            if (RemoteAddress().IsMatch(e.Style.Value))
            {
                onRemote();
            }
        };
        return sanitizer;
    }

    /// <summary>What the sanitizer has no rule for: where a link and a picture may point. True when a remote picture was found.</summary>
    private static bool Finish(IElement element, bool remoteImages)
    {
        if (element is IHtmlAnchorElement)
        {
            if (element.GetAttribute("href") is { } target)
            {
                if (Uri.TryCreate(target, UriKind.Absolute, out var uri) && _linkSchemes.Contains(uri.Scheme))
                {
                    element.SetAttribute("target", "_blank");
                    element.SetAttribute("rel", "noopener noreferrer nofollow");
                }
                else
                {
                    element.RemoveAttribute("href");
                }
            }
        }
        else
        {
            element.RemoveAttribute("href");
        }

        var found = false;
        foreach (var name in new[] { "src", "background" })
        {
            if (element.GetAttribute(name) is not { } source)
            {
                continue;
            }

            if (Uri.TryCreate(source, UriKind.Absolute, out var uri) && uri.Scheme is "http" or "https" && name is "background" | element is IHtmlImageElement)
            {
                found = true;
                if (remoteImages)
                {
                    element.SetAttribute(name, SecureAddress().Replace(source.Trim(), "https://"));
                    continue;
                }
            }
            else if (element is IHtmlImageElement && name is "src" && EmbeddedPicture().IsMatch(source))
            {
                continue;
            }

            element.RemoveAttribute(name);
        }

        return found;
    }

    // The sanitizer compares these with a value it has already unescaped.
    [GeneratedRegex(@"[<>\\]|\b(url|src|image|image-set|-webkit-image-set|cross-fade|element|expression|attr|var|env)\s*\(|https?:|//|javascript:", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex LoadsAnything();

    [GeneratedRegex(@"[<>\\]|\b(src|image|image-set|-webkit-image-set|cross-fade|element|expression|attr|var|env)\s*\(|\burl\s*\((?!\s*[""']?https://)|javascript:", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex LoadsOtherThanHttps();

    [GeneratedRegex(@"(https?:)?//", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex RemoteAddress();

    [GeneratedRegex("^https?://", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex SecureAddress();

    [GeneratedRegex(@"^(cid:|data:image/(png|jpeg|gif|webp);base64,)", RegexOptions.CultureInvariant)]
    private static partial Regex EmbeddedPicture();
}
