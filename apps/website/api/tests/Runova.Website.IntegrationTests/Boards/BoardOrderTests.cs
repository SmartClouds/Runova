using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>The order a person puts their boards in: their own, and the same wherever they sign in.</summary>
public sealed class BoardOrderTests(PostgresFixture postgres) : IDisposable
{
    private const string Order = "/accounts/me/board-order";

    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private static async Task<long[]> HomeAsync(BoardPerson person) =>
        [.. (await person.ReadAsync("/boards")).GetProperty("items").EnumerateArray().Select(b => b.GetProperty("id").GetInt64())];

    private static Task ArrangeAsync(BoardPerson person, params long[] boardIds) => person.DoAsync(HttpMethod.Put, Order, new { boardIds });

    private async Task<(BoardTeam Team, long A, long B, long C)> ThreeAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        return (team,
            await TestBoards.BoardAsync(team.Owner, team.Id, name: "Alpha"),
            await TestBoards.BoardAsync(team.Owner, team.Id, name: "Beta"),
            await TestBoards.BoardAsync(team.Owner, team.Id, name: "Gamma"));
    }

    [Fact]
    public async Task Everyone_has_an_order_of_their_own_and_a_viewer_too()
    {
        var (team, a, b, c) = await ThreeAsync();
        Assert.Equal([a, b, c], await HomeAsync(team.Viewer));

        await ArrangeAsync(team.Viewer, c, a, b);
        Assert.Equal([c, a, b], await HomeAsync(team.Viewer));
        Assert.Equal([a, b, c], await HomeAsync(team.Owner));

        await ArrangeAsync(team.Viewer, b, c, a);
        Assert.Equal([b, c, a], await HomeAsync(team.Viewer));
    }

    [Fact]
    public async Task The_boards_of_one_group_move_among_themselves()
    {
        var (team, a, b, c) = await ThreeAsync();

        await ArrangeAsync(team.Member, c, a);

        Assert.Equal([c, b, a], await HomeAsync(team.Member));
    }

    [Fact]
    public async Task A_new_board_comes_last_and_a_star_keeps_its_place()
    {
        var (team, a, b, c) = await ThreeAsync();
        await team.Owner.DoAsync(HttpMethod.Put, $"/boards/{b}/stars/current");
        await ArrangeAsync(team.Owner, c, b, a);

        var made = await TestBoards.BoardAsync(team.Owner, team.Id, name: "Aaa");

        Assert.Equal([c, b, a, made], await HomeAsync(team.Owner));
        var starred = TestBoards.ById((await team.Owner.ReadAsync("/boards")).GetProperty("items"), b);
        Assert.True(starred.GetProperty("starred").GetBoolean());
    }

    [Fact]
    public async Task A_board_the_person_can_not_see_is_left_out_and_nothing_is_kept_about_it()
    {
        var (team, a, b, c) = await ThreeAsync();
        var secret = await TestBoards.BoardAsync(team.Owner, team.Id, "private", "Secret");

        await ArrangeAsync(team.Member, secret, c, 999_999, b, a);
        await ArrangeAsync(team.Outsider, c, b, a);

        Assert.Equal([c, b, a], await HomeAsync(team.Member));
        Assert.False(await TestBoards.InDatabaseAsync(_factory, db => db.BoardUserStates.AnyAsync(s => s.BoardId == secret && s.UserId == team.Member.Id)));
        Assert.False(await TestBoards.InDatabaseAsync(_factory, db => db.BoardUserStates.AnyAsync(s => s.UserId == team.Outsider.Id)));
    }

    [Fact]
    public async Task An_owner_places_a_private_board_they_only_know_by_name()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var open = await TestBoards.BoardAsync(team.Member, team.Id, name: "Open");
        var secret = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Secret");

        await ArrangeAsync(team.Owner, secret, open);

        Assert.Equal([secret, open], await HomeAsync(team.Owner));
    }

    [Fact]
    public async Task Two_windows_at_once_leave_one_whole_order()
    {
        var (team, a, b, c) = await ThreeAsync();

        await Task.WhenAll(ArrangeAsync(team.Member, c, b, a), ArrangeAsync(team.Member, c, b, a));

        Assert.Equal([c, b, a], await HomeAsync(team.Member));
    }

    [Theory]
    [InlineData("""{"boardIds":[]}""")]
    [InlineData("""{"boardIds":null}""")]
    [InlineData("""{"boardIds":[4,4]}""")]
    public async Task An_order_that_is_none_is_refused(string json)
    {
        var person = await TestBoards.PersonAsync(_factory, "Pia Person");

        var problem = await ProblemAssert.IsAsync(await person.SendAsync(HttpMethod.Put, Order, JsonElement.Parse(json)), HttpStatusCode.BadRequest);

        Assert.True(problem.GetProperty("errors").TryGetProperty("boardIds", out _), problem.GetRawText());
    }

    [Fact]
    public async Task An_order_has_an_end()
    {
        var person = await TestBoards.PersonAsync(_factory, "Pia Person");

        await ProblemAssert.IsAsync(
            await person.SendAsync(HttpMethod.Put, Order, new { boardIds = Enumerable.Range(1, BoardLimits.BoardsPerOrder + 1) }), HttpStatusCode.BadRequest);
    }
}
