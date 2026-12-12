using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class CardValueTests
{
    private static readonly string[] _options = ["o1", "o2"];

    [Theory]
    [InlineData("text", " Two\nlines ", "Two lines")]
    [InlineData("number", "1200.50", "1200.50")]
    [InlineData("number", "-3", "-3")]
    [InlineData("checkbox", "true", "true")]
    [InlineData("date", "2026-12-24", "2026-12-24")]
    [InlineData("select", "o2", "o2")]
    public void A_value_that_fits_its_type_is_kept(string type, string given, string kept)
    {
        Assert.True(BoardFieldTypes.TryClean(type, given, _options, out var value, out _));
        Assert.Equal(kept, value);
    }

    [Theory]
    [InlineData("text", "  ")]
    [InlineData("checkbox", "false")]
    [InlineData("number", "")]
    public void An_empty_value_clears_the_field(string type, string given)
    {
        Assert.True(BoardFieldTypes.TryClean(type, given, _options, out var value, out _));
        Assert.Null(value);
    }

    [Theory]
    [InlineData("number", "1,5")]
    [InlineData("number", "1e9")]
    [InlineData("number", "NaN")]
    [InlineData("date", "24/12/2026")]
    [InlineData("checkbox", "yes")]
    [InlineData("select", "o3")]
    [InlineData("color", "red")]
    public void One_that_does_not_is_refused(string type, string given)
    {
        Assert.False(BoardFieldTypes.TryClean(type, given, _options, out _, out var error));
        Assert.NotEqual("", error);
    }

    [Theory]
    [InlineData("report.pdf", "report.pdf")]
    [InlineData(@"C:\Users\me\report.pdf", "report.pdf")]
    [InlineData("../../etc/passwd", "passwd")]
    [InlineData("a\r\nSet-Cookie: x=1.txt", "aSet-Cookie: x=1.txt")]
    [InlineData("invoice\u202Efdp.exe", "invoicefdp.exe")]
    [InlineData("", "file")]
    [InlineData("..", "file")]
    public void A_file_name_is_a_name_and_nothing_more(string given, string expected) => Assert.Equal(expected, BoardFiles.CleanName(given));

    [Fact]
    public void A_long_file_name_keeps_its_ending()
    {
        var name = BoardFiles.CleanName(new string('a', 500) + ".docx");

        Assert.Equal(BoardLimits.FileName, name.Length);
        Assert.EndsWith(".docx", name, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("https://example.com/a?b=c#d", "https://example.com/a?b=c#d")]
    [InlineData(" http://example.com ", "http://example.com/")]
    [InlineData("example.com/page", "https://example.com/page")]
    [InlineData("javascript:alert(1)", null)]
    [InlineData("data:text/html,<b>x</b>", null)]
    [InlineData("file:///etc/passwd", null)]
    [InlineData("https://user:pass@example.com", null)]
    [InlineData("not a link", null)]
    [InlineData("", null)]
    public void Only_web_addresses_are_links(string given, string? expected) => Assert.Equal(expected, BoardFiles.CleanUrl(given));
}
