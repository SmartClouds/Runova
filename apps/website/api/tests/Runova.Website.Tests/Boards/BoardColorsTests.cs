using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class BoardColorsTests
{
    [Fact]
    public void Labels_have_ten_colors_and_none()
    {
        Assert.Equal(
            ["green", "yellow", "orange", "red", "purple", "blue", "sky", "lime", "pink", "gray"],
            BoardColors.Labels);
        Assert.True(BoardColors.IsLabel("green"));
        Assert.False(BoardColors.IsLabel("Green"));
        Assert.False(BoardColors.IsLabel("#fff"));
        Assert.False(BoardColors.IsLabel(null));
    }

    [Fact]
    public void A_background_is_one_from_the_list()
    {
        Assert.Equal("runova", BoardColors.DefaultBackground);
        Assert.Equal(BoardColors.DefaultBackground, BoardColors.Backgrounds[0]);
        Assert.Equal(BoardColors.Backgrounds.Count, BoardColors.Backgrounds.Distinct().Count());
        Assert.False(BoardColors.IsBackground("url(https://example.com)"));
    }
}
