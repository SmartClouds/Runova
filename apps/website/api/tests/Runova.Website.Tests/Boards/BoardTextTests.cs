using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class BoardTextTests
{
    [Theory]
    [InlineData("  Ship it  ", "Ship it")]
    [InlineData("two\r\nlines\tand a tab", "two lines and a tab")]
    [InlineData("nul\0 inside", "nul inside")]
    [InlineData("\n \t", "")]
    [InlineData("", "")]
    [InlineData("سلام دنیا", "سلام دنیا")]
    public void A_name_is_one_clean_line(string given, string expected) => Assert.Equal(expected, BoardText.OneLine(given));

    [Fact]
    public void Longer_text_keeps_its_lines_and_loses_what_the_database_refuses()
    {
        Assert.Equal("# Title\n\n- one\n\ttwo", BoardText.Block("# Title\r\n\r\n- one\n\ttwo\0"));
        Assert.Null(BoardText.Block("  \n "));
        Assert.Null(BoardText.Block(null));
    }

    [Theory]
    [InlineData(" sale ", "%sale%")]
    [InlineData("50%_off", @"%50\%\_off%")]
    [InlineData(@"C:\dir", @"%C:\\dir%")]
    public void A_search_takes_wildcards_literally(string given, string expected) => Assert.Equal(expected, BoardText.Containing(given));
}
