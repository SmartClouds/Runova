using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class BoardsTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private static long[] Ids(JsonElement list) => [.. list.GetProperty("items").EnumerateArray().Select(b => b.GetProperty("id").GetInt64())];

    [Fact]
    public async Task A_new_board_has_its_lists_six_labels_and_everyone_in_the_team()
    {
        var team = await TestBoards.TeamAsync(_factory);

        var made = await team.Member.PostAsync("/boards", new
        {
            teamId = team.Id,
            name = "  Launch  ",
            description = "Everything for **launch**",
            background = "ocean",
            visibility = "team",
            lists = new[] { "To do", "Doing", "Done" },
        });

        Assert.Equal("Launch", made.GetProperty("name").GetString());
        Assert.Equal("Platform", made.GetProperty("teamName").GetString());
        Assert.Equal("manage", made.GetProperty("access").GetString());
        var board = await team.Viewer.ReadAsync($"/boards/{made.GetProperty("id").GetInt64()}");
        Assert.Equal("read", board.GetProperty("board").GetProperty("access").GetString());
        Assert.Equal("ocean", board.GetProperty("board").GetProperty("background").GetString());
        Assert.Equal("Everything for **launch**", board.GetProperty("board").GetProperty("description").GetString());
        Assert.Equal(["To do", "Doing", "Done"], TestBoards.Names(board.GetProperty("lists")));
        Assert.Equal(["green", "yellow", "orange", "red", "purple", "blue"], TestBoards.Names(board.GetProperty("labels"), "color"));
        Assert.Equal(4, board.GetProperty("people").GetArrayLength());
        Assert.Equal("admin", TestBoards.ById(board.GetProperty("people"), team.Member.Id, "userId").GetProperty("boardRole").GetString());
        Assert.Empty(board.GetProperty("cards").EnumerateArray());
        Assert.DoesNotContain("@example.test", board.GetRawText(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_home_lists_each_persons_boards_with_what_they_may_do()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var open = await TestBoards.BoardAsync(team.Member, team.Id, name: "Open");
        var secret = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Secret");

        var owner = await team.Owner.ReadAsync("/boards");
        var admin = await team.Admin.ReadAsync("/boards");
        var outsider = await team.Outsider.ReadAsync("/boards");

        Assert.Equal([open, secret], Ids(owner).Order());
        var hidden = TestBoards.ById(owner.GetProperty("items"), secret);
        Assert.Equal("name", hidden.GetProperty("access").GetString());
        Assert.Equal("Secret", hidden.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, hidden.GetProperty("openCards").ValueKind);
        Assert.Equal([open], Ids(admin));
        Assert.Empty(Ids(outsider));
    }

    [Theory]
    [InlineData("""{"name":"  "}""", "name")]
    [InlineData("""{"name":"x","background":"url(evil)"}""", "background")]
    [InlineData("""{"name":"x","visibility":"public"}""", "visibility")]
    [InlineData("""{"name":"x","lists":["ok",""]}""", "lists")]
    public async Task A_board_that_is_not_valid_names_the_field(string json, string field)
    {
        var team = await TestBoards.TeamAsync(_factory);
        var body = System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject();
        body["teamId"] = team.Id;

        var response = await team.Member.SendAsync(HttpMethod.Post, "/boards", body);

        var problem = await ProblemAssert.IsAsync(response, HttpStatusCode.BadRequest);
        Assert.True(problem.GetProperty("errors").TryGetProperty(field, out _), problem.GetRawText());
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("outsider", HttpStatusCode.NotFound)]
    public async Task Only_people_who_can_write_in_the_team_make_boards(string who, HttpStatusCode expected)
    {
        var team = await TestBoards.TeamAsync(_factory);

        await ProblemAssert.IsAsync(await team.Of(who).SendAsync(HttpMethod.Post, "/boards", new { teamId = team.Id, name = "Nope" }), expected);
    }

    [Theory]
    // read, rename, close
    [InlineData("owner", "team", 200, 200)]
    [InlineData("admin", "team", 200, 200)]
    [InlineData("member", "team", 200, 403)]
    [InlineData("viewer", "team", 200, 403)]
    [InlineData("outsider", "team", 404, 404)]
    [InlineData("owner", "private", 404, 404)]
    [InlineData("admin", "private", 404, 404)]
    [InlineData("member", "private", 404, 404)]
    [InlineData("viewer", "private", 404, 404)]
    [InlineData("outsider", "private", 404, 404)]
    public async Task Reading_and_changing_a_board_follow_the_access_table(string who, string visibility, int read, int change)
    {
        var team = await TestBoards.TeamAsync(_factory);
        var maker = await TestBoards.PersonAsync(_factory, "Max Maker");
        await TestBoards.AddAsync(_factory, team.Id, maker, "member");
        var board = await TestBoards.BoardAsync(maker, team.Id, visibility);
        var person = team.Of(who);

        Assert.Equal(read, (int)(await person.SendAsync(HttpMethod.Get, $"/boards/{board}")).StatusCode);
        Assert.Equal(read, (int)(await person.SendAsync(HttpMethod.Get, $"/boards/{board}/changes?since=0")).StatusCode);
        Assert.Equal(read, (int)(await person.SendAsync(HttpMethod.Get, $"/boards/{board}/activities")).StatusCode);
        Assert.Equal(change, (int)(await person.SendAsync(HttpMethod.Patch, $"/boards/{board}", new { name = "Renamed" })).StatusCode);
        Assert.Equal(change, (int)(await person.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Member.Id}", new { role = "member" })).StatusCode);
    }

    [Fact]
    public async Task A_board_changes_one_field_at_a_time()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);
        await team.Owner.PatchAsync($"/boards/{board}", new { description = "Kept" });

        var renamed = await team.Owner.PatchAsync($"/boards/{board}", new { name = "Second launch", background = "dusk" });

        Assert.Equal("Second launch", renamed.GetProperty("name").GetString());
        Assert.Equal("dusk", renamed.GetProperty("background").GetString());
        Assert.Equal("Kept", renamed.GetProperty("description").GetString());
        var cleared = await team.Owner.PatchAsync($"/boards/{board}", new Dictionary<string, object?> { ["description"] = null });
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("description").ValueKind);
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Patch, $"/boards/{board}", new { teamId = 5 }), HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Stars_and_watching_are_each_persons_own()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);

        await team.Viewer.DoAsync(HttpMethod.Put, $"/boards/{board}/stars/current");
        await team.Viewer.DoAsync(HttpMethod.Put, $"/boards/{board}/stars/current");
        await team.Viewer.DoAsync(HttpMethod.Put, $"/boards/{board}/watches/current");
        await team.Viewer.DoAsync(HttpMethod.Post, $"/boards/{board}/visits");

        var mine = TestBoards.ById((await team.Viewer.ReadAsync("/boards")).GetProperty("items"), board);
        Assert.True(mine.GetProperty("starred").GetBoolean());
        Assert.True(mine.GetProperty("watching").GetBoolean());
        Assert.Equal(JsonValueKind.String, mine.GetProperty("lastOpenedAt").ValueKind);
        var theirs = TestBoards.ById((await team.Owner.ReadAsync("/boards")).GetProperty("items"), board);
        Assert.False(theirs.GetProperty("starred").GetBoolean());
        Assert.False(theirs.GetProperty("watching").GetBoolean());

        await team.Viewer.DoAsync(HttpMethod.Delete, $"/boards/{board}/stars/current");
        await team.Viewer.DoAsync(HttpMethod.Delete, $"/boards/{board}/watches/current");
        var after = TestBoards.ById((await team.Viewer.ReadAsync("/boards")).GetProperty("items"), board);
        Assert.False(after.GetProperty("starred").GetBoolean());
        Assert.False(after.GetProperty("watching").GetBoolean());
        await ProblemAssert.IsAsync(await team.Outsider.SendAsync(HttpMethod.Put, $"/boards/{board}/stars/current"), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_closed_board_is_kept_but_not_changed_and_only_then_deleted()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id, lists: ["To do"]);

        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Delete, $"/boards/{board}"), HttpStatusCode.Conflict);
        var closed = await team.Owner.PatchAsync($"/boards/{board}", new { closed = true });

        Assert.Equal(JsonValueKind.String, closed.GetProperty("closedAt").ValueKind);
        Assert.Empty(Ids(await team.Owner.ReadAsync("/boards")));
        Assert.Equal([board], Ids(await team.Owner.ReadAsync("/boards?state=closed")));
        Assert.Equal(["To do"], TestBoards.Names((await team.Viewer.ReadAsync($"/boards/{board}")).GetProperty("lists")));
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Patch, $"/boards/{board}", new { name = "No" }), HttpStatusCode.Conflict);
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Post, $"/boards/{board}/lists", new { name = "No" }), HttpStatusCode.Conflict);

        var opened = await team.Owner.PatchAsync($"/boards/{board}", new { closed = false });
        Assert.Equal(JsonValueKind.Null, opened.GetProperty("closedAt").ValueKind);

        await team.Owner.PatchAsync($"/boards/{board}", new { closed = true });
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Delete, $"/boards/{board}"), HttpStatusCode.Forbidden);
        await team.Owner.DoAsync(HttpMethod.Delete, $"/boards/{board}");
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Get, $"/boards/{board}"), HttpStatusCode.NotFound);
        Assert.Equal(0, await TestBoards.InDatabaseAsync(_factory, db => db.BoardLists.CountAsync(l => l.BoardId == board)));
    }

    [Fact]
    public async Task People_are_added_to_a_private_board_with_a_role()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id, "private");

        var added = await ApiClient.ReadJsonAsync(await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Admin.Id}", new { role = "viewer" }), HttpStatusCode.OK);

        Assert.Equal("Adam Admin", added.GetProperty("displayName").GetString());
        Assert.Equal("viewer", added.GetProperty("boardRole").GetString());
        Assert.Equal("read", (await team.Admin.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("access").GetString());
        Assert.Equal(2, (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("people").GetArrayLength());

        await team.Admin.DoAsync(HttpMethod.Delete, $"/boards/{board}/members/{team.Admin.Id}");
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Get, $"/boards/{board}"), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Only_people_in_the_team_are_added_and_a_private_board_keeps_an_admin()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id, "private");

        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Outsider.Id}", new { role = "member" }), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Admin.Id}", new { role = "boss" }), HttpStatusCode.BadRequest);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Member.Id}", new { role = "member" }), HttpStatusCode.Conflict);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Delete, $"/boards/{board}/members/{team.Member.Id}"), HttpStatusCode.Conflict);
        // A team Viewer can not manage a board, so they do not count as its admin.
        await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Viewer.Id}", new { role = "admin" });
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Delete, $"/boards/{board}/members/{team.Member.Id}"), HttpStatusCode.Conflict);
    }

    [Fact]
    public async Task An_owner_claims_a_private_board_and_everyone_can_read_that_they_did()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id, "private");

        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Post, $"/boards/{board}/claims"), HttpStatusCode.NotFound);
        await team.Owner.PostAsync($"/boards/{board}/claims");

        Assert.Equal("manage", (await team.Owner.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("access").GetString());
        var activity = await team.Member.ReadAsync($"/boards/{board}/activities");
        Assert.Contains(activity.GetProperty("items").EnumerateArray(), a =>
            a.GetProperty("action").GetString() == BoardActions.BoardClaimed && a.GetProperty("actorName").GetString() == "Olive Owner");
        var log = await team.Owner.ReadAsync($"/teams/{team.Id}/activities");
        Assert.Contains(log.GetProperty("items").EnumerateArray(), a => a.GetProperty("action").GetString() == "board-claimed");
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Post, $"/boards/{await TestBoards.BoardAsync(team.Member, team.Id)}/claims"), HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Making_a_board_private_keeps_the_one_who_did_it_and_those_added()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id);

        await team.Admin.PatchAsync($"/boards/{board}", new { visibility = "private" });

        var people = (await team.Admin.ReadAsync($"/boards/{board}")).GetProperty("people");
        Assert.Equal([team.Admin.Id, team.Member.Id], people.EnumerateArray().Select(p => p.GetProperty("userId").GetInt64()).Order());
        await ProblemAssert.IsAsync(await team.Viewer.SendAsync(HttpMethod.Get, $"/boards/{board}"), HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("'; DROP TABLE \"Boards\"; --")]
    [InlineData("' OR '1'='1")]
    [InlineData("100%_\\ \"quoted\" <script>alert(1)</script> {\"a\":1}")]
    public async Task Hostile_names_are_stored_as_text(string name)
    {
        var team = await TestBoards.TeamAsync(_factory);
        var other = await TestBoards.BoardAsync(team.Owner, team.Id, name: "Other");

        var board = await TestBoards.BoardAsync(team.Owner, team.Id, name: name, lists: [name]);

        var read = await team.Owner.ReadAsync($"/boards/{board}");
        Assert.Equal(name, read.GetProperty("board").GetProperty("name").GetString());
        Assert.Equal([name], TestBoards.Names(read.GetProperty("lists")));
        Assert.Equal("Other", (await team.Owner.ReadAsync($"/boards/{other}")).GetProperty("board").GetProperty("name").GetString());
    }

    [Theory]
    [InlineData("1%27%20OR%20%271%27%3D%271")]
    [InlineData("1%3B%20DROP%20TABLE%20%22Boards%22")]
    public async Task An_id_that_is_not_a_number_finds_nothing(string id)
    {
        var team = await TestBoards.TeamAsync(_factory);

        Assert.Equal(HttpStatusCode.NotFound, (await team.Owner.SendAsync(HttpMethod.Get, $"/boards/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await team.Owner.SendAsync(HttpMethod.Patch, $"/boards/{id}", new { name = "x" })).StatusCode);
        Assert.True(await TestBoards.InDatabaseAsync(_factory, db => db.Boards.CountAsync()) >= 0);
    }

    [Fact]
    public async Task The_teams_activity_does_not_name_a_private_board()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var secret = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Layoffs");
        await team.Owner.PostAsync($"/boards/{secret}/claims", new { });
        await team.Member.PatchAsync($"/boards/{secret}", new { closed = true });
        await team.Member.DoAsync(HttpMethod.Delete, $"/boards/{secret}");
        await TestBoards.BoardAsync(team.Member, team.Id, name: "Launch");

        // A team Admin reads this, and does not know the private board is there.
        var activity = await team.Admin.ReadAsync($"/teams/{team.Id}/activities");

        Assert.DoesNotContain("Layoffs", activity.GetRawText(), StringComparison.Ordinal);
        Assert.Contains("Launch", activity.GetRawText(), StringComparison.Ordinal);
        Assert.Contains("board-claimed", activity.GetRawText(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Deleting_the_team_deletes_its_boards()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id, lists: ["To do"]);

        await team.Owner.DoAsync(HttpMethod.Delete, $"/teams/{team.Id}", new { password = TestAccounts.Password });

        Assert.False(await TestBoards.InDatabaseAsync(_factory, db => db.Boards.AnyAsync(b => b.Id == board)));
    }
}
