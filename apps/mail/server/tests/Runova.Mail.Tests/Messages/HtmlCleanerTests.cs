using AngleSharp.Dom;
using AngleSharp.Html.Parser;
using Runova.Mail.Messages;

namespace Runova.Mail.Tests.Messages;

/// <summary>
/// AC5. The result is parsed again and judged by what a browser would find in it, not by what it
/// looks like: an attack that survives cleaning is one the next parser sees.
/// </summary>
public sealed class HtmlCleanerTests
{
    private static readonly string[] _allowedLinks = ["http", "https", "mailto", "tel"];

    private static string Clean(string html, bool remoteImages = false) => HtmlCleaner.Clean(html, remoteImages).Html;

    /// <summary>Nothing that runs, submits, navigates on its own, or loads from somewhere else.</summary>
    private static void AssertHarmless(string html, bool remoteImages)
    {
        using var document = new HtmlParser().ParseDocument(html);
        Assert.Empty(document.QuerySelectorAll(
            "script,iframe,frame,frameset,object,embed,applet,form,input,button,select,textarea,meta,link,base,svg,math,template,noscript,audio,video,source,track,portal,dialog"));
        foreach (var element in document.All)
        {
            foreach (var attribute in element.Attributes)
            {
                var name = attribute.Name.ToLowerInvariant();
                Assert.False(name.StartsWith("on", StringComparison.Ordinal), $"{element.LocalName} {name}");
                Assert.DoesNotContain(name, (string[])["srcdoc", "srcset", "action", "formaction", "ping", "poster", "xlink:href", "id", "name", "data", "codebase", "manifest"]);
                if (name is "href")
                {
                    Assert.Equal("a", element.LocalName);
                    Assert.True(Uri.TryCreate(attribute.Value, UriKind.Absolute, out var uri) && _allowedLinks.Contains(uri.Scheme), attribute.Value);
                }

                if (name is "src" or "background")
                {
                    AssertSource(attribute.Value, remoteImages);
                }

                if (name is "style")
                {
                    AssertStyle(attribute.Value, remoteImages);
                }
            }

            if (element.LocalName == "style")
            {
                AssertStyle(element.TextContent, remoteImages);
            }
        }
    }

    private static void AssertSource(string value, bool remoteImages)
    {
        var harmless = value.StartsWith("cid:", StringComparison.Ordinal)
            || value.StartsWith("data:image/png", StringComparison.Ordinal) || value.StartsWith("data:image/jpeg", StringComparison.Ordinal)
            || value.StartsWith("data:image/gif", StringComparison.Ordinal) || value.StartsWith("data:image/webp", StringComparison.Ordinal)
            || (remoteImages && value.StartsWith("https://", StringComparison.Ordinal));
        Assert.True(harmless, value);
    }

    private static void AssertStyle(string css, bool remoteImages)
    {
        // A browser reads \75 rl( as url(, so an escape is as good as the letters.
        Assert.DoesNotContain('\\', css);
        foreach (var word in (string[])["expression", "javascript:", "@import", "behavior", "-moz-binding", "http:"])
        {
            Assert.DoesNotContain(word, css, StringComparison.OrdinalIgnoreCase);
        }

        // The property itself. background-position is another one, and moves nothing but a picture.
        Assert.DoesNotMatch(@"(?i)(?<![\w-])position\s*:", css);

        // An address without a scheme, and any address at all until the person asks for pictures.
        Assert.DoesNotMatch("(?i)(?<!https:)//", css);
        if (!remoteImages)
        {
            Assert.DoesNotMatch(@"(?i)https:|url\s*\(|image-set", css);
        }
    }

    public static TheoryData<string> Attacks =>
    [
        "<script>alert(1)</script>",
        "<SCRIPT SRC=//evil.example/x.js></SCRIPT>",
        "<scr<script>ipt>alert(1)</scr</script>ipt>",
        "<img src=x onerror=alert(1)>",
        "<img src=\"x\" OnErRoR=\"alert(1)\">",
        "<img/src=x/onerror=alert(1)>",
        "<body onload=alert(1)>",
        "<div onmouseover=\"alert(1)\">hi</div>",
        "<svg onload=alert(1)>",
        "<svg><script>alert(1)</script></svg>",
        "<svg><style><img src=x onerror=alert(1)></style></svg>",
        "<math><mtext><table><mglyph><style><!--</style><img title=\"--&gt;&lt;img src=1 onerror=alert(1)&gt;\">",
        "<form><math><mtext></form><form><mglyph><style></math><img src onerror=alert(1)>",
        "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">",
        "<textarea><img title=\"</textarea><img src=x onerror=alert(1)>\">",
        "<template><img src=x onerror=alert(1)></template>",
        "<a href=\"javascript:alert(1)\">x</a>",
        "<a href=\"JaVaScRiPt:alert(1)\">x</a>",
        "<a href=\"java\nscript:alert(1)\">x</a>",
        "<a href=\" &#14; javascript:alert(1)\">x</a>",
        "<a href=\"&#x6A&#x61&#x76&#x61&#x73&#x63&#x72&#x69&#x70&#x74&#x3A;alert(1)\">x</a>",
        "<a href=\"vbscript:msgbox(1)\">x</a>",
        "<a href=\"data:text/html,<script>alert(1)</script>\">x</a>",
        "<a href=\"file:///etc/passwd\">x</a>",
        "<a href=\"//evil.example\">x</a>",
        "<a href=\"/api/v1/auth/sign-out\">x</a>",
        "<a href=\"https://ok.example\" ping=\"https://evil.example\">x</a>",
        "<img src=\"data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=\">",
        "<img src=\"data:text/html,<script>alert(1)</script>\">",
        "<img src=\"https://evil.example/open.gif?who=sam\" width=1 height=1>",
        "<img src=\"//evil.example/open.gif\">",
        "<img src=\"http://evil.example/open.gif\">",
        "<img src=\"/api/v1/me\">",
        "<img srcset=\"https://evil.example/a 1x\">",
        "<picture><source srcset=\"https://evil.example/a\"><img src=\"cid:a\"></picture>",
        "<table background=\"https://evil.example/open.gif\"><tr><td background=\"//evil.example/x\">x</td></tr></table>",
        "<div style=\"background:url(https://evil.example/open.gif)\">x</div>",
        "<div style=\"background-image:\\75 rl(https://evil.example/open.gif)\">x</div>",
        "<div style=\"background:u\\rl('//evil.example/open.gif')\">x</div>",
        "<div style=\"list-style-image:url(http://evil.example/x)\">x</div>",
        "<div style=\"background:image-set('https://evil.example/x' 1x)\">x</div>",
        "<div style=\"width:expression(alert(1))\">x</div>",
        "<div style=\"behavior:url(x.htc);-moz-binding:url(x.xml#a)\">x</div>",
        "<div style=\"position:fixed;top:0;left:0;width:100%;height:100%\">cover</div>",
        "<style>@import url(https://evil.example/x.css);</style>",
        "<style>@font-face{font-family:x;src:url(https://evil.example/x.woff)} p{color:red}</style>",
        "<style>p{background:url(https://evil.example/open.gif)}</style>",
        "<style>input[value^=a]{background:url(https://evil.example/a)}</style>",
        "<style></style><script>alert(1)</script><style></style>",
        "<style>p{content:'</style><img src=x onerror=alert(1)>'}</style>",
        "<link rel=stylesheet href=https://evil.example/x.css>",
        "<link rel=dns-prefetch href=//who-sam.evil.example>",
        "<meta http-equiv=refresh content=\"0;url=https://evil.example\">",
        "<base href=\"https://evil.example/\"><a href=\"x\">x</a>",
        "<iframe src=\"https://evil.example\"></iframe>",
        "<iframe srcdoc=\"<script>alert(1)</script>\"></iframe>",
        "<object data=\"https://evil.example/x.swf\"></object>",
        "<embed src=\"https://evil.example/x.swf\">",
        "<form action=\"https://evil.example\"><input name=password type=password><button formaction=\"javascript:alert(1)\">Sign in</button></form>",
        "<video src=\"https://evil.example/x\" poster=\"https://evil.example/y\"></video>",
        "<audio src=\"https://evil.example/x\" autoplay></audio>",
        "<input type=image src=\"https://evil.example/x\">",
        "<a id=location name=cookie href=\"https://ok.example\">x</a>",
        "<!--><img src=x onerror=alert(1)>-->",
        "<!--[if IE]><script>alert(1)</script><![endif]-->",
        "<xmp><img title=\"</xmp><img src=x onerror=alert(1)>\"></xmp>",
        "<plaintext><script>alert(1)</script>",
        "<a href=\"https://ok.example\" target=\"_top\">x</a>",
    ];

    [Theory]
    [MemberData(nameof(Attacks))]
    public void No_attack_survives(string html)
    {
        AssertHarmless(Clean(html), remoteImages: false);
        AssertHarmless(Clean(html, remoteImages: true), remoteImages: true);

        // What is clean stays clean: a second pass finds nothing the first one left or made.
        var once = Clean(html);
        Assert.Equal(once, Clean(once));
    }

    [Fact]
    public void Ordinary_mail_keeps_its_look()
    {
        const string Mail = "<table width=\"600\" bgcolor=\"#ffffff\" align=\"center\" cellpadding=\"8\"><tbody><tr><td colspan=\"2\" style=\"color: red; padding: 4px\"><h1>Hi</h1><p dir=\"rtl\">سلام <b>Sam</b> <font color=\"blue\" face=\"Arial\">blue</font></p><ul><li>one</li></ul><blockquote>old</blockquote></td></tr></tbody></table>";

        using var document = new HtmlParser().ParseDocument(Clean(Mail));

        var table = document.QuerySelector("table")!;
        Assert.Equal(("600", "#ffffff", "center", "8"), (table.GetAttribute("width"), table.GetAttribute("bgcolor"), table.GetAttribute("align"), table.GetAttribute("cellpadding")));
        Assert.Equal("2", document.QuerySelector("td")!.GetAttribute("colspan"));
        Assert.Contains("padding", document.QuerySelector("td")!.GetAttribute("style"), StringComparison.Ordinal);
        Assert.Equal("rtl", document.QuerySelector("p")!.GetAttribute("dir"));
        Assert.Equal("blue", document.QuerySelector("font")!.GetAttribute("color"));
        Assert.Contains("سلام", document.Body!.TextContent, StringComparison.Ordinal);
        Assert.All(new[] { "h1", "b", "ul > li", "blockquote" }, selector => Assert.NotNull(document.QuerySelector(selector)));
    }

    /// <summary>Most newsletters put their phone layout in a style element.</summary>
    [Fact]
    public void A_style_element_keeps_its_harmless_rules()
    {
        var html = Clean("<html><head><style>.a{color:red} @media (max-width:600px){.a{width:100%}}</style></head><body><p class=\"a\">x</p></body></html>");

        Assert.Contains("@media", html, StringComparison.Ordinal);
        Assert.Contains("width", html, StringComparison.Ordinal);
        Assert.Contains("class=\"a\"", html, StringComparison.Ordinal);
    }

    [Fact]
    public void Links_open_outside_and_do_not_say_where_from()
    {
        using var document = new HtmlParser().ParseDocument(Clean("<a href=\"https://ok.example/x?y=1&amp;z=2\" target=\"_top\" rel=\"opener\">x</a><a href=\"mailto:a@example.com\">m</a>"));

        foreach (var link in document.QuerySelectorAll("a"))
        {
            Assert.Equal("_blank", link.GetAttribute("target"));
            Assert.Equal("noopener noreferrer nofollow", link.GetAttribute("rel"));
        }

        Assert.Equal("https://ok.example/x?y=1&z=2", document.QuerySelector("a")!.GetAttribute("href"));
    }

    [Fact]
    public void Remote_images_are_counted_and_come_back_when_asked_for()
    {
        const string Mail = "<img src=\"https://a.example/1.png\" alt=\"Logo\" width=\"20\"><img src=\"http://a.example/2.png\"><img src=\"cid:x@y\"><td style=\"background-image:url(https://a.example/3.png)\">x</td>";

        var hidden = HtmlCleaner.Clean(Mail, remoteImages: false);
        Assert.True(hidden.HasRemoteImages);
        Assert.DoesNotContain("a.example", hidden.Html, StringComparison.Ordinal);
        Assert.Contains("alt=\"Logo\"", hidden.Html, StringComparison.Ordinal);
        Assert.Contains("src=\"cid:x@y\"", hidden.Html, StringComparison.Ordinal);

        var shown = HtmlCleaner.Clean(Mail, remoteImages: true);
        Assert.Contains("src=\"https://a.example/1.png\"", shown.Html, StringComparison.Ordinal);
        // Nothing is loaded in the clear. Nearly every host that has the http address has the other one.
        Assert.Contains("src=\"https://a.example/2.png\"", shown.Html, StringComparison.Ordinal);
        Assert.DoesNotContain("http://", shown.Html, StringComparison.Ordinal);
    }

    [Fact]
    public void Mail_without_remote_images_says_so() =>
        Assert.False(HtmlCleaner.Clean("<p>hi</p><img src=\"cid:a\"><a href=\"https://a.example/x.png\">x</a>", remoteImages: false).HasRemoteImages);

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("just words")]
    [InlineData("<<<>>><p")]
    public void Odd_input_is_no_trouble(string html) => AssertHarmless(Clean(html), remoteImages: false);

    /// <summary>
    /// The HTML library walks its tree by recursion, and a stack that runs out ends the process: no
    /// catch, no log, every mailbox gone until it restarts, and the sender tries again. So a tree
    /// that deep is never finished. Each of these is a small message.
    /// </summary>
    public static TheoryData<string, string> Bombs => new()
    {
        { "nested", string.Concat(Enumerable.Repeat("<div>", 100_000)) + "deep" },
        { "closed by the wrong name", string.Concat(Enumerable.Repeat("<div></span>", 50_000)) + "deep" },
        { "kept open by formatting", string.Concat(Enumerable.Repeat("<b><div></b>", 50_000)) + "deep" },
        { "nested tables", string.Concat(Enumerable.Repeat("<table><tr><td>", 30_000)) + "deep" },
        { "formatting copied into each paragraph", string.Concat(Enumerable.Range(0, 300).Select(i => $"<b id={i}>")) + string.Concat(Enumerable.Repeat("<p>", 50_000)) + "deep" },
        { "more tags than any mail has", string.Concat(Enumerable.Repeat("<i></i>", 300_000)) + "deep" },
        { "different formatting copied into each block", string.Concat(Enumerable.Range(0, 150).Select(i => $"<i class=c{i}>")) + string.Concat(Enumerable.Repeat("<div>x</div><p>y", 40_000)) + "deep" },
        { "nested in a foreign element", "<svg>" + string.Concat(Enumerable.Repeat("<g>", 100_000)) + "deep" },
    };

    [Theory]
    [MemberData(nameof(Bombs))]
    public void A_message_built_to_crash_the_server_is_shown_as_text(string kind, string html)
    {
        var started = System.Diagnostics.Stopwatch.StartNew();

        AssertHarmless(Clean(html), remoteImages: false);
        Assert.Contains("deep", Clean(html), StringComparison.Ordinal);
        Assert.Contains("deep", HtmlText.Of(html), StringComparison.Ordinal);

        // It takes seconds. A CI machine that ran another job as well and measured coverage took 20, so the
        // limit is only there for work that grows out of hand.
        Assert.True(started.Elapsed < TimeSpan.FromMinutes(2), $"{kind} took {started.Elapsed}");
    }

    /// <summary>The biggest newsletters have a few thousand elements, a table in a table for each block.</summary>
    [Fact]
    public void A_big_but_honest_newsletter_stays_html()
    {
        var block = string.Concat(Enumerable.Repeat("<table><tr><td>", 15)) + "<p><b>Item</b> <a href=\"https://shop.example/1\">see it</a></p>" + string.Concat(Enumerable.Repeat("</td></tr></table>", 15));
        var html = string.Concat(Enumerable.Repeat(block, 250));

        Assert.Equal(250, Clean(html).Split("https://shop.example/1").Length - 1);
    }

    [Fact]
    public void Text_that_is_shown_instead_is_still_only_text()
    {
        var html = string.Concat(Enumerable.Repeat("<div>", 5_000)) + "a &lt;script&gt;alert(1)&lt;/script&gt; <script>alert(2)</script> b";

        AssertHarmless(Clean(html), remoteImages: false);
        Assert.Contains("&lt;script&gt;", Clean(html), StringComparison.Ordinal);
    }

    /// <summary>The limit must not touch real mail. Nested layout tables reach about a hundred levels.</summary>
    [Fact]
    public void A_deep_but_honest_newsletter_is_left_as_it_is()
    {
        var html = string.Concat(Enumerable.Repeat("<table><tbody><tr><td>", 60)) + "<b>offer</b>" + string.Concat(Enumerable.Repeat("</td></tr></tbody></table>", 60));

        Assert.Contains("<b>offer</b>", Clean(html), StringComparison.Ordinal);
        Assert.Equal(60, Clean(html).Split("<table>").Length - 1);
    }
}
