using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public sealed class BoardTemplatesTests
{
    [Fact]
    public void Every_template_is_a_board_that_needs_no_cleaning()
    {
        Assert.True(BoardTemplates.All.Count >= 8);
        Assert.Equal(BoardTemplates.All.Count, BoardTemplates.All.Select(t => t.Key).Distinct().Count());
        foreach (var template in BoardTemplates.All)
        {
            var clean = BoardBlueprints.Clean(template.Board, out var notes);

            Assert.Empty(notes);
            Assert.Equivalent(template.Board, clean, strict: true);
            Assert.True(template.Board.Lists.Count >= 3, template.Key);
            Assert.Contains(template.Board.Lists, l => l.Cards.Count > 0);
            Assert.DoesNotContain('\u2014', string.Concat(template.Board.Lists.SelectMany(l => l.Cards).Select(c => c.Title + c.Description)));
        }
    }

    [Fact]
    public void A_template_is_found_by_its_key()
    {
        Assert.Equal("kanban", BoardTemplates.Find("kanban")?.Key);
        Assert.Null(BoardTemplates.Find("KANBAN "));
        Assert.Null(BoardTemplates.Find(null));
    }

    [Fact]
    public void The_first_template_is_drawn_in_the_Runova_green()
    {
        Assert.Equal(("kanban", "runova"), (BoardTemplates.All[0].Key, BoardTemplates.All[0].Board.Background));
    }
}
