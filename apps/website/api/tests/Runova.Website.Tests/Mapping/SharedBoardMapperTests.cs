using Runova.Website.Api.Boards;
using Runova.Website.Data.Boards;

namespace Runova.Website.Tests.Mapping;

public class SharedBoardMapperTests
{
    private static readonly DateTimeOffset _at = new(2026, 12, 12, 8, 0, 0, TimeSpan.Zero);

    [Fact]
    public void A_shared_board_says_what_it_is_and_not_whose()
    {
        var board = SharedBoardMapper.ToShared(
            new Board { Id = 2, TeamId = 5, Name = "Launch", Description = "All of it", Background = "ocean", BackgroundFileId = 8, Revision = 41, CreatedBy = 9 }, [], [], [], []);

        Assert.Equal(("Launch", "All of it", "ocean", true, 41), (board.Name, board.Description, board.Background, board.HasPicture, board.Revision));
        Assert.Equal(new SharedListDto(3, "Doing", "red", 2.5), SharedBoardMapper.ToShared(new BoardList { Id = 3, Name = "Doing", Color = "red", Position = 2.5 }));
        Assert.Equal(new SharedLabelDto(4, "Bug", "pink", 1), SharedBoardMapper.ToShared(new BoardLabel { Id = 4, Name = "Bug", Color = "pink", Position = 1 }));
        var field = SharedBoardMapper.ToShared(new BoardField { Id = 5, Name = "Stage", Type = "select", OnCard = true, Position = 2, Options = [new BoardFieldOption { Id = "a1", Name = "Draft" }] });
        Assert.Equal((5, "Stage", "select", true, 2, "a1"), (field.Id, field.Name, field.Type, field.OnCard, field.Position, field.Options[0].Id));
    }

    [Fact]
    public void A_shared_card_leaves_the_people_out()
    {
        var card = SharedBoardMapper.ToShared(new CardDto(
            7, 2, 3, 12, "Post", true, false, "sky", 6, "Berlin", _at, _at.AddDays(2), _at.AddDays(1), true, [4], [9], [new CardFieldDto(5, "8")], 5, 2, 3, 4, 1, 1.5, _at, _at, null, 40));

        Assert.Equal(
            new SharedCardDto(7, 3, 12, "Post", true, "sky", 6, "Berlin", _at, _at.AddDays(2), _at.AddDays(1), card.LabelIds, card.Fields, 5, 2, 1.5),
            card);
        Assert.Equal((4, new CardFieldDto(5, "8")), (card.LabelIds.Single(), card.Fields.Single()));
        string[] people = ["Member", "Assignee", "Author", "Created", "Comment", "Vote", "Path"];
        var shown = new[] { typeof(SharedBoardDto), typeof(SharedCardDto), typeof(SharedCardDetailDto), typeof(SharedItemDto), typeof(SharedPictureDto), typeof(SharedLinkDto) };
        Assert.DoesNotContain(shown.SelectMany(t => t.GetProperties()), p => people.Any(w => p.Name.Contains(w, StringComparison.Ordinal)));
    }

    [Fact]
    public void What_is_on_a_shared_card_maps_field_by_field()
    {
        var item = SharedBoardMapper.ToShared(new ChecklistItem { Text = "Write", DoneAt = _at, AssigneeId = 9, DueAt = _at.AddDays(1) });
        Assert.Equal(new SharedItemDto("Write", true, _at.AddDays(1)), item);
        var checklist = SharedBoardMapper.ToShared(new Checklist { Name = "Steps" }, [item]);
        Assert.Equal(("Steps", item), (checklist.Name, checklist.Items.Single()));
        Assert.Equal(new SharedPictureDto(1, "a.png", 30, 20), SharedBoardMapper.ToPicture(new BoardAttachment { Id = 1, Name = "a.png", PreviewWidth = 30, PreviewHeight = 20, Path = "x" }));
        Assert.Equal(new SharedLinkDto("Map", "https://example.com"), SharedBoardMapper.ToLink(new BoardAttachment { Name = "Map", Url = "https://example.com" }));
    }
}
