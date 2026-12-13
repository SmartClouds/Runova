using System.Text;
using AngleSharp.Dom;

namespace Runova.Mail.Messages;

/// <summary>What an HTML body says, for the search index, the snippet and people who read plain text.</summary>
internal static class HtmlText
{
    private static readonly HashSet<string> _skipped = new(StringComparer.OrdinalIgnoreCase)
    {
        "script", "style", "head", "title", "template", "noscript", "object", "svg", "math", "iframe", "textarea",
    };

    private static readonly HashSet<string> _blocks = new(StringComparer.OrdinalIgnoreCase)
    {
        "p", "div", "br", "li", "tr", "table", "ul", "ol", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "hr", "section",
        "article", "header", "footer",
    };

    public static string Of(string html)
    {
        try
        {
            using var document = BoundedHtml.Parse(html);
            return Of(document.DocumentElement);
        }
        catch (HtmlTooComplexException)
        {
            return BoundedHtml.TextWithoutParsing(html);
        }
    }

    private static string Of(IElement root)
    {
        var text = new StringBuilder();

        // A list of what is left to visit instead of recursion: mail can nest tags thousands deep.
        var left = new Stack<(INode Node, bool Leaving)>();
        left.Push((root, false));
        while (left.TryPop(out var next))
        {
            switch (next.Node)
            {
                case IText words:
                    AppendWords(text, words.Data);
                    break;
                case IElement element when next.Leaving:
                    if (_blocks.Contains(element.LocalName))
                    {
                        BreakLine(text);
                    }

                    break;
                case IElement element when !_skipped.Contains(element.LocalName):
                    if (_blocks.Contains(element.LocalName))
                    {
                        BreakLine(text);
                    }

                    left.Push((element, true));
                    for (var child = element.LastChild; child is not null; child = child.PreviousSibling)
                    {
                        left.Push((child, false));
                    }

                    break;
            }
        }

        return text.ToString().Trim();
    }

    private static void AppendWords(StringBuilder text, string words)
    {
        foreach (var character in words)
        {
            if (!char.IsWhiteSpace(character))
            {
                text.Append(character);
            }
            else if (text.Length > 0 && text[^1] is not (' ' or '\n'))
            {
                text.Append(' ');
            }
        }
    }

    private static void BreakLine(StringBuilder text)
    {
        while (text.Length > 0 && text[^1] == ' ')
        {
            text.Length--;
        }

        if (text.Length > 0 && text[^1] != '\n')
        {
            text.Append('\n');
        }
    }
}
