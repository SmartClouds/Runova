using Runova.Website.Api.Boards;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Boards;

namespace Runova.Website.Tests.Mapping;

public class BlueprintMapperTests
{
    private static readonly DateTimeOffset _at = new(2026, 12, 12, 8, 0, 0, TimeSpan.Zero);

    [Fact]
    public void A_board_and_its_rows_become_a_blueprint_without_ids()
    {
        BlueprintLabel label = BlueprintMapper.ToBlueprint(new BoardLabel { Id = 4, Name = "Bug", Color = "pink" });
        Assert.Equal(new BlueprintLabel("Bug", "pink"), label);
        var field = BlueprintMapper.ToBlueprint(new BoardField { Id = 5, Name = "Stage", Type = "select", OnCard = true, Options = [new BoardFieldOption { Id = "a1", Name = "Draft", Color = "gray" }] });
        Assert.Equal(("Stage", "select", true, new BlueprintOption("Draft", "gray")), (field.Name, field.Type, field.OnCard, Assert.Single(field.Options)));
        var list = BlueprintMapper.ToBlueprint(new BoardList { Name = "Done", Color = "red", WipLimit = 3, ArchivedAt = _at }, []);
        Assert.Equal(("Done", "red", 3, true, false), (list.Name, list.Color, list.WipLimit, list.Archived, list.Completes));

        var board = BlueprintMapper.ToBlueprint(new Board { Name = "Launch", Description = "All of it", Background = "ocean" }, [label], [field], [list]);

        Assert.Equal(("Launch", "All of it", "ocean"), (board.Name, board.Description, board.Background));
        Assert.Equal((label, field, list), (board.Labels.Single(), board.Fields.Single(), board.Lists.Single()));
    }

    [Fact]
    public void A_card_goes_to_a_blueprint_and_onto_a_new_card()
    {
        var card = new Card
        {
            Title = "Post",
            Description = "Text",
            CoverColor = "sky",
            Location = "Berlin",
            StartAt = _at,
            DueAt = _at.AddDays(1),
            RemindMinutes = 60,
            CompletedAt = _at,
            ArchivedAt = _at,
            IsTemplate = true,
        };
        var checklist = BlueprintMapper.ToBlueprint(new Checklist { Name = "Steps" }, [BlueprintMapper.ToBlueprint(new ChecklistItem { Text = "Write", DoneAt = _at, DueAt = _at }, "Mia")]);
        Assert.Equal(new BlueprintItem("Write", true, _at, "Mia"), Assert.Single(checklist.Items));
        var link = BlueprintMapper.ToLink(new BoardAttachment { Name = "Map", Url = "https://example.com", Path = "secret" });
        Assert.Equal(new BlueprintLink("Map", "https://example.com"), link);
        var comment = BlueprintMapper.ToBlueprint(new CardComment { Text = "Hi", CreatedAt = _at, AuthorId = 9 }, "Mia");
        Assert.Equal(new BlueprintComment("Mia", _at, "Hi"), comment);

        var plan = BlueprintMapper.ToBlueprint(card, [0], ["Mia"], [new BlueprintValue(0, "Draft")], [checklist], [link], [comment]);
        var made = new Card { BoardId = 2, ListId = 3, Number = 4, Title = "x" };
        BlueprintMapper.Fill(plan, made);

        Assert.Equal((true, true, true), (plan.Completed, plan.Archived, plan.Template));
        Assert.Equal((0, "Mia", "Draft", "Steps", link, comment), (plan.Labels[0], plan.Members[0], plan.Fields[0].Value, plan.Checklists[0].Name, plan.Links[0], plan.Comments[0]));
        Assert.Equal(("Post", "Text", "sky", "Berlin", _at, _at.AddDays(1), 60, true), (made.Title, made.Description, made.CoverColor, made.Location, made.StartAt, made.DueAt, made.RemindMinutes, made.IsTemplate));
        Assert.Equal((2, 3, 4), (made.BoardId, made.ListId, made.Number));
    }

    [Fact]
    public void Rows_take_their_board_and_their_times_from_the_caller()
    {
        var label = BlueprintMapper.ToLabel(new BlueprintLabel("Bug", "pink"), 2);
        Assert.Equal((2, "Bug", "pink"), (label.BoardId, label.Name, label.Color));
        var field = BlueprintMapper.ToField(new BlueprintField("Stage", "select", true, [new BlueprintOption("Draft", "gray"), new BlueprintOption("Final")]), 2);
        Assert.Equal((2, "Stage", "select", true), (field.BoardId, field.Name, field.Type, field.OnCard));
        Assert.Equal(["Draft", "Final"], field.Options.Select(o => o.Name));
        Assert.Equal(2, field.Options.Select(o => o.Id).Where(i => i.Length > 0).Distinct().Count());
        var list = BlueprintMapper.ToList(new BlueprintList { Name = "Done", Color = "red", WipLimit = 3 }, 2, _at);
        Assert.Equal((2, "Done", "red", 3, _at), (list.BoardId, list.Name, list.Color, list.WipLimit, list.CreatedAt));
        Assert.Equal((7, "Steps"), (BlueprintMapper.ToChecklist(new BlueprintChecklist("Steps", []), 7).CardId, BlueprintMapper.ToChecklist(new BlueprintChecklist("Steps", []), 7).Name));
        var item = BlueprintMapper.ToItem(new BlueprintItem("Write", true, _at, "Mia"), 8, 7, 9, _at.AddHours(1));
        Assert.Equal((8, 7, "Write", 9, _at, _at.AddHours(1)), (item.ChecklistId, item.CardId, item.Text, item.AssigneeId, item.DueAt, item.DoneAt));
        var link = BlueprintMapper.ToAttachment(new BlueprintLink("Map", "https://example.com"), 2, 7, 9, _at);
        Assert.Equal((2, 7, "Map", "https://example.com", 9, _at, null), (link.BoardId, link.CardId, link.Name, link.Url, link.CreatedBy, link.CreatedAt, link.Path));
        var comment = BlueprintMapper.ToComment(new BlueprintComment("Mia", _at, "Hi"), 7);
        Assert.Equal((7, "Hi", "Mia", "import", _at, null), (comment.CardId, comment.Text, comment.ByName, comment.Via, comment.CreatedAt, comment.AuthorId));
    }
}
