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
        CoverColor = "sky",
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
            Visibility = BoardVisibilities.Private,
            CreatedAt = _at,
            ClosedAt = _at.AddDays(9),
            Revision = 41,
        };

        Assert.Equal(
            new BoardSummaryDto(2, 5, "Design", "Launch", "Everything for the launch", "ocean", "private", "write", true, false, _at.AddDays(1), 14, _at, _at.AddDays(9), 41),
            BoardMapper.ToSummary(board, "Design", BoardLevel.Write, starred: true, watching: false, _at.AddDays(1), 14));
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

        var dto = BoardMapper.ToDto(new CardRow { Card = ACard(), HasDescription = true, LabelIds = labels, MemberIds = members });

        Assert.Equal(
            new CardDto(7, 2, 3, 12, "Write the post", true, "sky", _at, _at.AddDays(2), _at.AddDays(1), dto.LabelIds, dto.MemberIds, 1.5, _at, _at.AddHours(1), _at.AddDays(3), 40),
            dto);
        Assert.Equal(labels, dto.LabelIds);
        Assert.Equal(members, dto.MemberIds);
    }

    [Theory]
    [InlineData(typeof(BoardDto))]
    [InlineData(typeof(BoardChangesDto))]
    [InlineData(typeof(CardDetailDto))]
    [InlineData(typeof(BoardActivityDto))]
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
        Assert.Equal((0, 0, 0, 0), (copy.Id, copy.BoardId, copy.ListId, copy.Number));
        Assert.Null(copy.CompletedAt);
        Assert.Null(copy.ArchivedAt);
        Assert.Null(copy.CreatedBy);
        Assert.Equal((0, 0), (copy.Revision, copy.ContentRevision));
        Assert.Equal(7, card.Id);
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
}
