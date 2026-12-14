using System.Net;
using System.Text.RegularExpressions;
using AngleSharp;
using AngleSharp.Css;
using AngleSharp.Css.Parser;
using AngleSharp.Dom;
using AngleSharp.Html.Dom;
using AngleSharp.Html.Parser;

namespace Runova.Mail.Messages;

/// <summary>An HTML body no mail program writes: thousands of tags deep, or hundreds of thousands of them.</summary>
internal sealed class HtmlTooComplexException() : Exception("The HTML has too many tags, or nests them too deep.");

/// <summary>
/// Parses HTML somebody else wrote without letting it choose how much work that is.
/// </summary>
/// <remarks>
/// AngleSharp walks its tree by recursion in several places, so a few thousand nested tags overflow
/// the stack, and .NET ends the process for that. The tree is measured while it is built, on the real
/// nodes: counting tags in the text can be fooled by the many ways HTML closes and copies them.
/// </remarks>
internal static partial class BoundedHtml
{
    public const int MaxDepth = 400;
    public const int MaxElements = 100_000;
    public const int MaxLength = 4 * 1024 * 1024;

    /// <summary>
    /// The depths of all elements added up. HTML copies open formatting tags into every new paragraph,
    /// and a copy is not reported, so a few hundred of them before many paragraphs make millions of
    /// elements out of a small message. Each paragraph then stands that deep, which is counted here.
    /// A big newsletter comes to about a tenth of this.
    /// </summary>
    public const int MaxTotalDepth = 2_000_000;

    /// <summary>
    /// Reads styles, so they can be cleaned instead of dropped, and keeps the ones it does not know
    /// for the cleaner to judge. It has no loader: it never fetches anything.
    /// </summary>
    private static readonly AngleSharp.IConfiguration _withStyles = Configuration.Default.WithCss(new CssParserOptions
    {
        IsIncludingUnknownDeclarations = true,
        IsIncludingUnknownRules = true,
        IsToleratingInvalidSelectors = true,
    });

    /// <summary>A parser for one document. Using it twice would count both.</summary>
    public static HtmlParser NewParser()
    {
        var count = 0;
        var totalDepth = 0;
        IElement? previous = null;
        return new HtmlParser(new HtmlParserOptions
        {
            OnCreated = (element, _) =>
            {
                // The one before this has its place by now.
                var depth = previous is null ? 0 : DepthOf(previous);
                totalDepth += depth;
                if (++count > MaxElements || depth > MaxDepth || totalDepth > MaxTotalDepth)
                {
                    throw new HtmlTooComplexException();
                }

                previous = element;
            },
        }, BrowsingContext.New(_withStyles));
    }

    /// <exception cref="HtmlTooComplexException"></exception>
    public static IHtmlDocument Parse(string html) => NewParser().ParseDocument(Cut(html));

    public static string Cut(string html) => html.Length > MaxLength ? html[..MaxLength] : html;

    /// <summary>The words of HTML that is too complex to parse, found without building anything.</summary>
    public static string TextWithoutParsing(string html)
    {
        var withoutCode = CodeElements().Replace(Cut(html), " ");
        return WebUtility.HtmlDecode(Tags().Replace(withoutCode, " ")).Trim();
    }

    /// <summary>How many elements a node is in. Stops counting past the limit.</summary>
    private static int DepthOf(INode node)
    {
        var depth = 0;
        for (var parent = node.Parent; parent is not null && depth <= MaxDepth; parent = parent.Parent)
        {
            depth++;
        }

        return depth;
    }

    [GeneratedRegex("<(script|style)\\b.*?(</\\1\\s*>|\\z)", RegexOptions.IgnoreCase | RegexOptions.Singleline | RegexOptions.CultureInvariant)]
    private static partial Regex CodeElements();

    [GeneratedRegex("<(?=[a-z/!?])[^>]*(>|\\z)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Tags();
}
