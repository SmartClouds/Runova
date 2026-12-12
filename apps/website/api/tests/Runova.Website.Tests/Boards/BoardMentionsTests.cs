using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class BoardMentionsTests
{
    [Fact]
    public void Ids_are_read_once_each_and_the_names_do_not_matter()
    {
        var found = BoardMentions.In("Hi @[Mia](user:12), and @[Someone else](user:12). Also @[Al](user:7)");

        Assert.Equal([7, 12], found.UserIds.Order());
        Assert.False(found.Everyone);
        Assert.True(BoardMentions.In("@[Everyone](user:all) look").Everyone);
    }

    [Theory]
    [InlineData("mia@example.com")]
    [InlineData("@[Mia](user:abc)")]
    [InlineData("@[Mia](user:-4)")]
    [InlineData("@[Mia](user:99999999999999999999999)")]
    [InlineData("[Mia](user:12)")]
    [InlineData(null)]
    public void Anything_else_is_not_a_mention(string? text)
    {
        var found = BoardMentions.In(text);

        Assert.Empty(found.UserIds);
        Assert.False(found.Everyone);
    }

    [Fact]
    public void A_notice_shows_the_name_on_one_line()
    {
        Assert.Equal("Ask @Mia about it", BoardMentions.Plain("Ask @[Mia](user:12)\nabout it", 100));
        Assert.Equal("abcdefg...", BoardMentions.Plain("abcdefghijklmnop", 10));
    }
}
