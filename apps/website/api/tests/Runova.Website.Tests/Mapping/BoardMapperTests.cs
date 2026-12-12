using System.Text.Json;
using Runova.Website.Api.Boards;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Boards;
using Runova.Website.Data.Identity;

namespace Runova.Website.Tests.Mapping;

public class BoardMapperTests
{
    private static readonly DateTimeOffset _at = new(2026, 12, 12, 8, 0, 0, TimeSpan.Zero);

    private static Card ACard() => new()
    {
        Id = 7,
        BoardId = 2,
        ListId = 3,
        Number = 12,
        Title = "Write the post",
        Description = "With pictures",
        IsTemplate = true,
        CoverColor = "sky",
        CoverFileId = 6,
        Location = "Berlin",
        RemindMinutes = 60,
        RemindAt = _at.AddDays(2).AddHours(-1),
        RepeatUnit = CardRepeat.Weekly,
        RepeatEvery = 2,
        RepeatDay = 14,
        RepeatOffset = 60,
        RepeatListId = 3,
        StartAt = _at,
        DueAt = _at.AddDays(2),
        CompletedAt = _at.AddDays(1),
        Position = 1.5,
        CreatedBy = 9,
        CreatedAt = _at,
        UpdatedAt = _at.AddHours(1),
        ArchivedAt = _at.AddDays(3),
        Revision = 40,
        ContentRevision = 38,
    };

    [Fact]
    public void A_board_takes_its_team_and_the_callers_side_from_the_caller()
    {
        var board = new Board
        {
            Id = 2,
            TeamId = 5,
            Name = "Launch",
            Description = "Everything for the launch",
            Background = "ocean",
            BackgroundFileId = 8,
            Visibility = BoardVisibilities.Private,
            IsTemplate = true,
            CreatedAt = _at,
            ClosedAt = _at.AddDays(9),
            Revision = 41,
        };

        Assert.Equal(
            new BoardSummaryDto(2, 5, "Design", "Launch", "Everything for the launch", "ocean", 8, "private", "write", true, false, _at.AddDays(1), 14, true, true, _at, _at.AddDays(9), 41),
            BoardMapper.ToSummary(board, "Design", BoardLevel.Write, starred: true, watching: false, _at.AddDays(1), 14, shared: true));
    }

    [Fact]
    public void A_person_shows_a_name_and_roles_and_no_address()
    {
        var user = new AppUser { Id = 9, DisplayName = "Mia", Email = "mia@example.com", PasswordHash = "hash" };

        Assert.Equal(new BoardPersonDto(9, "Mia", "member", "admin", "manage"), BoardMapper.ToPerson(user, "member", "admin", BoardLevel.Manage));
        Assert.DoesNotContain(typeof(BoardPersonDto).GetProperties(), p => p.Name.Contains("Email", StringComparison.Ordinal));
    }

    [Fact]
    public void Lists_labels_and_tombstones_map_field_by_field()
    {
        Assert.Equal(
            new BoardListDto(3, 2, "Doing", "red", 2.5, 4, _at, 40),
            BoardMapper.ToDto(new BoardList { Id = 3, BoardId = 2, Name = "Doing", Color = "red", Position = 2.5, WipLimit = 4, ArchivedAt = _at, Revision = 40 }));
        Assert.Equal(
            new BoardLabelDto(4, 2, "Bug", "pink", 1, 39),
            BoardMapper.ToDto(new BoardLabel { Id = 4, BoardId = 2, Name = "Bug", Color = "pink", Position = 1, Revision = 39 }));
        Assert.Equal(new BoardDeletedDto("card", 7), BoardMapper.ToDto(new BoardTombstone { BoardId = 2, Kind = "card", ItemId = 7, Revision = 40 }));
    }

    [Fact]
    public void A_card_says_whether_it_has_a_description_but_not_what_it_is()
    {
        long[] labels = [4];
        long[] members = [9];

        CardFieldDto[] fields = [new(5, "8")];

        var dto = BoardMapper.ToDto(new CardRow
        {
            Card = ACard(),
            HasDescription = true,
            LabelIds = labels,
            MemberIds = members,
            Fields = fields,
            ChecklistItems = 5,
            ChecklistDone = 2,
            Comments = 3,
            Attachments = 4,
            Votes = 1,
        });

        Assert.Equal(
            new CardDto(
                7, 2, 3, 12, "Write the post", true, true, "sky", 6, "Berlin", _at, _at.AddDays(2), _at.AddDays(1), true,
                dto.LabelIds, dto.MemberIds, dto.Fields, 5, 2, 3, 4, 1, 1.5, _at, _at.AddHours(1), _at.AddDays(3), 40),
            dto);
        Assert.Equal(fields, dto.Fields);
        Assert.Equal(labels, dto.LabelIds);
        Assert.Equal(members, dto.MemberIds);
    }

    [Theory]
    [InlineData(typeof(BoardDto))]
    [InlineData(typeof(BoardChangesDto))]
    [InlineData(typeof(CardDetailDto))]
    [InlineData(typeof(BoardActivityDto))]
    [InlineData(typeof(BoardAttachmentDto))]
    [InlineData(typeof(CardCommentDto))]
    [InlineData(typeof(AssignmentsDto))]
    [InlineData(typeof(BoardRuleDto))]
    [InlineData(typeof(BoardRuleRunDto))]
    [InlineData(typeof(BoardShareDto))]
    [InlineData(typeof(SharedBoardDto))]
    [InlineData(typeof(SharedCardDetailDto))]
    public void Nothing_secret_can_go_out(Type type) => Assert.Empty(SecretProperties.In(type));

    [Fact]
    public void The_light_projection_leaves_the_description_behind()
    {
        var light = new[] { ACard(), new Card { Id = 8 } }.AsQueryable().ProjectToLight().ToList();

        Assert.All(light, l => Assert.Null(l.Card.Description));
        Assert.Equal([true, false], light.Select(l => l.HasDescription));
        Assert.Equal("Write the post", light[0].Card.Title);
        Assert.Equal(38, light[0].Card.ContentRevision);
    }

    [Fact]
    public void A_copy_is_another_card_with_the_same_content_and_none_of_the_history()
    {
        var card = ACard();
        var copy = new Card();

        BoardMapper.CopyTo(card, copy);

        Assert.Equal("Write the post", copy.Title);
        Assert.Equal("With pictures", copy.Description);
        Assert.Equal("sky", copy.CoverColor);
        Assert.Equal((_at, _at.AddDays(2)), (copy.StartAt, copy.DueAt));
        Assert.Equal(("Berlin", 60), (copy.Location, copy.RemindMinutes));
        Assert.Equal((CardRepeat.Weekly, 2, 14, 60, 3), (copy.RepeatUnit, copy.RepeatEvery, copy.RepeatDay, copy.RepeatOffset, copy.RepeatListId));
        Assert.Null(copy.CoverFileId);
        Assert.Null(copy.RemindAt);
        Assert.Equal((0, 0, 0, 0), (copy.Id, copy.BoardId, copy.ListId, copy.Number));
        Assert.Null(copy.CompletedAt);
        Assert.Null(copy.ArchivedAt);
        Assert.Null(copy.CreatedBy);
        Assert.Equal((0, 0), (copy.Revision, copy.ContentRevision));
        Assert.False(copy.IsTemplate);
        Assert.Equal(7, card.Id);
    }

    [Fact]
    public void A_checklist_says_when_an_item_was_completed_and_a_copy_is_no_longer_the_same_row()
    {
        var item = new ChecklistItem { Id = 1, ChecklistId = 2, CardId = 7, Text = "Logos", Position = 3, DoneAt = _at, AssigneeId = 9, DueAt = _at.AddDays(1) };
        var dto = new ChecklistItemDto(1, 2, "Logos", 3, _at, 9, _at.AddDays(1));
        ChecklistItemDto[] items = [dto];
        var copy = new ChecklistItem { ChecklistId = 4, CardId = 8 };

        BoardMapper.CopyTo(item, copy);

        Assert.Equal(dto, BoardMapper.ToDto(item));
        var checklist = BoardMapper.ToDto(new Checklist { Id = 2, CardId = 7, Name = "Steps", Position = 1 }, items);
        Assert.Equal(new ChecklistDto(2, 7, "Steps", 1, checklist.Items), checklist);
        Assert.Equal(items, checklist.Items);
        Assert.Equal(new ChecklistItemDto(0, 4, "Logos", 3, _at, 9, _at.AddDays(1)), BoardMapper.ToDto(copy));
        Assert.Equal(8, copy.CardId);
        Assert.Equal(
            new AssignedItemDto(1, "Logos", _at.AddDays(1), 7, "Press kit", 12, 5, "Launch", "ocean"),
            BoardMapper.ToAssigned(item, "Press kit", 12, 5, "Launch", "ocean"));
    }

    [Fact]
    public void An_attachment_never_says_where_the_file_is()
    {
        var file = new BoardAttachment
        {
            Id = 1,
            BoardId = 2,
            CardId = 7,
            Name = "a.png",
            Path = "2026/12/secret",
            Size = 10,
            PreviewPath = "2026/12/small",
            PreviewWidth = 30,
            PreviewHeight = 20,
            CreatedBy = 9,
            CreatedAt = _at,
        };
        var copy = new BoardAttachment { BoardId = 3, CardId = 8 };

        BoardMapper.CopyTo(file, copy);

        Assert.Equal(new BoardAttachmentDto(1, 7, "a.png", null, 10, 30, 20, 9, "Mia", _at), BoardMapper.ToDto(file, "Mia"));
        Assert.DoesNotContain(typeof(BoardAttachmentDto).GetProperties(), p => p.Name.Contains("Path", StringComparison.Ordinal));
        Assert.Equal((0, 3, 8, "2026/12/secret", "2026/12/small", 10), (copy.Id, copy.BoardId, copy.CardId, copy.Path, copy.PreviewPath, copy.Size));
    }

    [Fact]
    public void Comments_fields_relations_repeats_and_hits_map_field_by_field()
    {
        CommentReactionDto[] reactions = [new("heart", [9])];
        var comment = BoardMapper.ToDto(new CardComment { Id = 1, CardId = 7, AuthorId = 9, Text = "Hi", CreatedAt = _at, EditedAt = _at.AddHours(1) }, "Mia", reactions);
        Assert.Equal(new CardCommentDto(1, 7, 9, "Mia", null, "Hi", _at, _at.AddHours(1), comment.Reactions), comment);
        Assert.Equal(("heart", 9), (Assert.Single(comment.Reactions).Name, Assert.Single(comment.Reactions[0].UserIds)));

        var field = BoardMapper.ToDto(new BoardField
        {
            Id = 5,
            BoardId = 2,
            Name = "Stage",
            Type = BoardFieldTypes.Select,
            Options = [new BoardFieldOption { Id = "a1", Name = "Draft", Color = "gray" }],
            OnCard = true,
            Position = 2,
            Revision = 40,
        });
        Assert.Equal(new BoardFieldDto(5, 2, "Stage", "select", field.Options, true, 2, 40), field);
        Assert.Equal(new BoardFieldOptionDto("a1", "Draft", "gray"), Assert.Single(field.Options));

        Assert.Equal(
            new CardRelationDto(7, "blocked-by", "Write the post", 12, 2, "Launch", "Doing", _at.AddDays(1), _at.AddDays(3)),
            BoardMapper.ToRelation(ACard(), "blocked-by", "Launch", "Doing"));
        Assert.Equal(new CardRepeatDto("week", 2), BoardMapper.ToRepeat(ACard()));
        Assert.Null(BoardMapper.ToRepeat(new Card()));

        var card = BoardMapper.ToDto(new CardRow
        {
            Card = ACard(),
            HasDescription = false,
            LabelIds = [],
            MemberIds = [],
            Fields = [],
            ChecklistItems = 0,
            ChecklistDone = 0,
            Comments = 0,
            Attachments = 0,
            Votes = 0,
        });
        var hit = BoardMapper.ToHit(new Board { Id = 2, TeamId = 5, Name = "Launch", Background = "ocean" }, card, "Doing", "Design");
        Assert.Equal(("Launch", "ocean", "Doing", 5, "Design", "Write the post"), (hit.BoardName, hit.Background, hit.ListName, hit.TeamId, hit.TeamName, hit.Card.Title));
    }

    [Fact]
    public void An_activity_brings_its_details_as_an_object()
    {
        var row = new BoardActivityRow
        {
            Activity = new BoardActivity { Id = 1, BoardId = 2, CardId = 7, ActorId = 9, Action = "card-moved", Details = """{"to":"Doing"}""", At = _at },
            ActorName = "Mia",
        };

        var dto = BoardMapper.ToDto(row);

        Assert.Equal((1, 7, 9, "Mia", "card-moved", _at), (dto.Id, dto.CardId, dto.ActorId, dto.ActorName, dto.Action, dto.At));
        Assert.Equal("Doing", ((JsonElement)dto.Details!["to"]!).GetString());
        Assert.Null(BoardMapper.ToDto(new BoardActivityRow { Activity = new BoardActivity { Action = "x" }, ActorName = null }).Details);
    }

    private static BoardRule ARule() => new()
    {
        Id = 1,
        BoardId = 2,
        Name = "Finish",
        Enabled = true,
        Trigger = RuleTriggers.CardButton,
        Definition = new RuleDefinition(
            new RulePart { Type = RuleTriggers.CardButton, Color = "lime" }, [new RulePart { Type = RuleConditions.Completed }], [new RulePart { Type = RuleActions.Archive }]),
        CreatedBy = 9,
        CreatedAt = _at,
        NextRunAt = _at.AddDays(1),
        LastRunAt = _at.AddHours(1),
        RunCount = 4,
    };

    [Fact]
    public void A_rule_shows_its_parts_side_by_side_and_a_button_only_what_is_pressed()
    {
        var rule = ARule();

        var dto = BoardMapper.ToDto(rule, "Mia", "Gone");

        Assert.Equal(
            new BoardRuleDto(1, 2, "Finish", true, rule.Definition.Trigger, dto.Conditions, dto.Actions, 9, "Mia", _at, _at.AddDays(1), _at.AddHours(1), 4, "Gone"), dto);
        Assert.Equal(rule.Definition.Conditions, dto.Conditions);
        Assert.Equal(rule.Definition.Actions, dto.Actions);
        Assert.Equal(new BoardButtonDto(1, "Finish", "card-button", "lime"), BoardMapper.ToButton(rule));
        Assert.Equal(
            new BoardRuleRunDto(3, 1, 7, "Write the post", 1, "Full", 9, "Mia", _at),
            BoardMapper.ToDto(new BoardRuleRun { Id = 3, RuleId = 1, CardId = 7, CardTitle = "Write the post", Cards = 1, Problem = "Full", ActorId = 9, At = _at }, "Mia"));
    }

    [Fact]
    public void A_rule_sees_a_card_with_what_is_on_it()
    {
        var facts = BoardMapper.ToFacts(ACard(), new HashSet<long> { 4 }, new HashSet<long> { 9 }, new Dictionary<long, string> { [5] = "8" }, 5, 2);

        Assert.Equal((3, "Write the post", "With pictures"), (facts.ListId, facts.Title, facts.Description));
        Assert.Equal((_at.AddDays(2), _at.AddDays(1), _at.AddHours(1)), (facts.DueAt, facts.CompletedAt, facts.UpdatedAt));
        Assert.Equal((4, 9, "8"), (facts.LabelIds.Single(), facts.MemberIds.Single(), facts.Fields[5]));
        Assert.Equal((5, 2), (facts.ChecklistItems, facts.ChecklistDone));
    }

    [Fact]
    public void A_copied_board_has_rows_of_its_own()
    {
        var label = BoardMapper.ToCopy(new BoardLabel { Id = 4, BoardId = 2, Name = "Bug", Color = "pink", Position = 1, Revision = 39 }, boardId: 3, revision: 1);
        Assert.Equal((0, 3, "Bug", "pink", 1, 1), (label.Id, label.BoardId, label.Name, label.Color, label.Position, label.Revision));
        var field = BoardMapper.ToCopy(
            new BoardField { Id = 5, BoardId = 2, Name = "Stage", Type = BoardFieldTypes.Select, Options = [new BoardFieldOption { Id = "a1", Name = "Draft" }], OnCard = true, Position = 2, Revision = 40 }, 3, 1);
        Assert.Equal((0, 3, "Stage", "select", true, 2, 1), (field.Id, field.BoardId, field.Name, field.Type, field.OnCard, field.Position, field.Revision));
        Assert.Equal(("a1", "Draft"), (field.Options[0].Id, field.Options[0].Name));
        var list = BoardMapper.ToCopy(new BoardList { Id = 3, BoardId = 2, Name = "Doing", Color = "red", Position = 2.5, WipLimit = 4, CreatedAt = _at, Revision = 40 }, 3, 1, _at.AddDays(1));
        Assert.Equal((0, 3, "Doing", "red", 2.5, 4, _at.AddDays(1), 1), (list.Id, list.BoardId, list.Name, list.Color, list.Position, list.WipLimit, list.CreatedAt, list.Revision));
    }
}
