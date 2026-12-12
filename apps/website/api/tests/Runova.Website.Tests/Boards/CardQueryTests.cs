using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class CardQueryTests
{
    private static string Show(string? q) =>
        string.Join(" | ", CardQuery.Parse(q).Select(t => $"{(t.Not ? "not " : "")}{t.Kind}={t.Value}"));

    [Theory]
    [InlineData("launch post", "Text=launch | Text=post")]
    [InlineData("\"launch post\" now", "Text=launch post | Text=now")]
    [InlineData("#12", "Number=12")]
    [InlineData("@me @Mia", "Member=me | Member=Mia")]
    [InlineData("@\"Mia Member\"", "Member=Mia Member")]
    [InlineData("label:bug list:\"To do\" board:Launch", "Label=bug | List=To do | Board=Launch")]
    [InlineData("due:week is:open has:files", "Due=week | Is=open | Has=files")]
    [InlineData("DUE:Week IS:Open", "Due=week | Is=open")]
    [InlineData("-label:bug -post", "not Label=bug | not Text=post")]
    public void Words_phrases_and_operators_are_told_apart(string q, string expected) => Assert.Equal(expected, Show(q));

    [Theory]
    [InlineData("due:someday", "Text=due:someday")]
    [InlineData("https://example.com/a:b", "Text=https://example.com/a:b")]
    [InlineData("label:", "Text=label:")]
    [InlineData("#abc", "Text=#abc")]
    [InlineData("#99999999999999", "Text=#99999999999999")]
    [InlineData("-", "Text=-")]
    [InlineData("\"not closed", "Text=not closed")]
    public void What_is_not_an_operator_is_a_word(string q, string expected) => Assert.Equal(expected, Show(q));

    [Fact]
    public void Nothing_to_look_for_is_nothing_and_a_long_query_is_cut()
    {
        Assert.Empty(CardQuery.Parse(null));
        Assert.Empty(CardQuery.Parse("  \0 "));
        Assert.Equal(CardQuery.MaxTerms, CardQuery.Parse(string.Join(' ', Enumerable.Repeat("a", 200))).Count);
    }
}
