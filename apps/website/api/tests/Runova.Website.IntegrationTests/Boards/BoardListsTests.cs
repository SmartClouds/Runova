using System.Net;
using System.Text.Json;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class BoardListsTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private async Task<(BoardTeam Team, long Board, long Todo, long Doing)> BoardAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);
        return (team, board, await TestBoards.ListAsync(team.Member, board), await TestBoards.ListAsync(team.Member, board, "Doing"));
    }

    private static async Task<IReadOnlyList<string>> ListNamesAsync(BoardPerson person, long board) =>
        TestBoards.Names((await person.ReadAsync($"/boards/{board}")).GetProperty("lists"));

    [Fact]
    public async Task Lists_are_added_at_the_end_at_the_top_or_after_another()
    {
        var (team, board, todo, _) = await BoardAsync();

        await team.Member.PostAsync($"/boards/{board}/lists", new { name = "Ideas", place = "top" });
        var made = await team.Member.PostAsync($"/boards/{board}/lists", new { name = "Ready", color = "sky", afterId = todo });

        Assert.Equal("sky", made.GetProperty("color").GetString());
        Assert.Equal(["Ideas", "To do", "Ready", "Doing"], await ListNamesAsync(team.Viewer, board));
    }

    [Fact]
    public async Task A_list_is_renamed_colored_limited_and_moved()
    {
        var (team, board, todo, doing) = await BoardAsync();

        var changed = await team.Member.PatchAsync($"/board-lists/{todo}", new { name = "Backlog", color = "red", wipLimit = 3 });
        await team.Member.PostAsync($"/board-lists/{todo}/moves", new { afterId = doing }, HttpStatusCode.OK);

        Assert.Equal("Backlog", changed.GetProperty("name").GetString());
        Assert.Equal(3, changed.GetProperty("wipLimit").GetInt32());
        Assert.Equal(["Doing", "Backlog"], await ListNamesAsync(team.Viewer, board));
        var cleared = await team.Member.PatchAsync($"/board-lists/{todo}", new Dictionary<string, object?> { ["color"] = null, ["wipLimit"] = null });
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("color").ValueKind);
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("wipLimit").ValueKind);
    }

    [Theory]
    [InlineData("""{"name":""}""", "name")]
    [InlineData("""{"color":"beige"}""", "color")]
    [InlineData("""{"wipLimit":0}""", "wipLimit")]
    [InlineData("""{"wipLimit":"three"}""", "wipLimit")]
    [InlineData("""{"boardId":4}""", "boardId")]
    public async Task A_change_that_is_not_valid_names_the_field(string json, string field)
    {
        var (team, _, todo, _) = await BoardAsync();

        var response = await team.Member.SendAsync(HttpMethod.Patch, $"/board-lists/{todo}", System.Text.Json.Nodes.JsonNode.Parse(json));

        Assert.True((await ProblemAssert.IsAsync(response, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty(field, out _));
    }

    [Fact]
    public async Task An_archived_list_leaves_the_board_with_its_cards_and_comes_back_with_them()
    {
        var (team, board, todo, _) = await BoardAsync();
        await TestBoards.CardAsync(team.Member, todo, "Kept");
        var before = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();

        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Delete, $"/board-lists/{todo}"), HttpStatusCode.Conflict);
        await team.Member.PatchAsync($"/board-lists/{todo}", new { archived = true });

        var read = await team.Member.ReadAsync($"/boards/{board}");
        Assert.Equal(["Doing"], TestBoards.Names(read.GetProperty("lists")));
        Assert.Empty(read.GetProperty("cards").EnumerateArray());
        Assert.Equal(0, read.GetProperty("board").GetProperty("openCards").GetInt32());
        var archived = await team.Member.ReadAsync($"/boards/{board}/archived-lists");
        Assert.Equal(["To do"], TestBoards.Names(archived.GetProperty("items")));
        var gone = read.GetProperty("board").GetProperty("revision").GetInt64();
        Assert.True(gone > before);

        await team.Member.PatchAsync($"/board-lists/{todo}", new { archived = false });

        // A client that never had the cards gets them with the changes.
        var changes = await team.Member.ReadAsync($"/boards/{board}/changes?since={gone}");
        Assert.Equal(["Kept"], TestBoards.Titles(changes, todo));

        await team.Member.PatchAsync($"/board-lists/{todo}", new { archived = true });
        await team.Member.DoAsync(HttpMethod.Delete, $"/board-lists/{todo}");
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Patch, $"/board-lists/{todo}", new { name = "x" }), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_list_is_copied_with_its_cards()
    {
        var (team, board, todo, _) = await BoardAsync();
        var label = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("labels")[0].GetProperty("id").GetInt64();
        await team.Member.PostAsync($"/board-lists/{todo}/cards", new { title = "One", labelIds = new[] { label }, memberIds = new[] { team.Member.Id }, description = "Text" });
        await TestBoards.CardAsync(team.Member, todo, "Two");

        var copy = await team.Member.PostAsync($"/board-lists/{todo}/copies", new { name = "To do again" });

        var read = await team.Member.ReadAsync($"/boards/{board}");
        Assert.Equal(["To do", "To do again", "Doing"], TestBoards.Names(read.GetProperty("lists")));
        Assert.Equal(["One", "Two"], TestBoards.Titles(read, copy.GetProperty("id").GetInt64()));
        var one = read.GetProperty("cards").EnumerateArray().Single(c => c.GetProperty("title").GetString() == "One" && c.GetProperty("listId").GetInt64() != todo);
        Assert.Equal(label, one.GetProperty("labelIds")[0].GetInt64());
        Assert.Equal(team.Member.Id, one.GetProperty("memberIds")[0].GetInt64());
        Assert.True(one.GetProperty("hasDescription").GetBoolean());
        Assert.Equal(4, read.GetProperty("cards").EnumerateArray().Select(c => c.GetProperty("number").GetInt32()).Distinct().Count());
    }

    [Fact]
    public async Task A_whole_list_of_cards_moves_archives_and_sorts()
    {
        var (team, board, todo, doing) = await BoardAsync();
        await TestBoards.CardAsync(team.Member, doing, "Already here");
        await team.Member.PostAsync($"/board-lists/{todo}/cards", new { title = "Pears", dueAt = "2026-12-20T09:00:00Z" });
        await team.Member.PostAsync($"/board-lists/{todo}/cards", new { title = "apples", dueAt = "2026-12-24T09:00:00Z" });
        await TestBoards.CardAsync(team.Member, todo, "Melons");

        await team.Member.DoAsync(HttpMethod.Post, $"/board-lists/{todo}/sorts", new { by = "title" });
        Assert.Equal(["apples", "Melons", "Pears"], TestBoards.Titles(await team.Member.ReadAsync($"/boards/{board}"), todo));
        await team.Member.DoAsync(HttpMethod.Post, $"/board-lists/{todo}/sorts", new { by = "due" });
        Assert.Equal(["Pears", "apples", "Melons"], TestBoards.Titles(await team.Member.ReadAsync($"/boards/{board}"), todo));
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/board-lists/{todo}/sorts", new { by = "luck" }), HttpStatusCode.BadRequest);

        await team.Member.DoAsync(HttpMethod.Post, $"/board-lists/{todo}/card-moves", new { toListId = doing });
        var moved = await team.Member.ReadAsync($"/boards/{board}");
        Assert.Empty(TestBoards.Titles(moved, todo));
        Assert.Equal(["Already here", "Pears", "apples", "Melons"], TestBoards.Titles(moved, doing));

        await team.Member.DoAsync(HttpMethod.Post, $"/board-lists/{doing}/card-archives");
        Assert.Empty((await team.Member.ReadAsync($"/boards/{board}")).GetProperty("cards").EnumerateArray());
        Assert.Equal(4, (await team.Member.ReadAsync($"/boards/{board}/archived-cards")).GetProperty("totalItems").GetInt32());
    }

    [Fact]
    public async Task A_list_moves_to_another_board_with_its_cards()
    {
        var (team, board, todo, _) = await BoardAsync();
        var other = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Other");
        var source = await team.Member.ReadAsync($"/boards/{board}");
        var label = source.GetProperty("labels")[0].GetProperty("id").GetInt64();
        await team.Member.PatchAsync($"/board-labels/{label}", new { name = "Urgent" });
        await team.Member.PostAsync($"/board-lists/{todo}/cards", new { title = "Travels", labelIds = new[] { label }, memberIds = new[] { team.Member.Id, team.Admin.Id } });
        var since = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();

        await team.Member.PostAsync($"/board-lists/{todo}/moves", new { boardId = other }, HttpStatusCode.OK);

        var there = await team.Member.ReadAsync($"/boards/{other}");
        Assert.Equal(["Travels"], TestBoards.Titles(there, todo));
        var card = there.GetProperty("cards")[0];
        // The label came along by name and color; the one who can not open that board did not.
        var carried = TestBoards.ById(there.GetProperty("labels"), card.GetProperty("labelIds")[0].GetInt64());
        Assert.Equal("Urgent", carried.GetProperty("name").GetString());
        Assert.Equal([team.Member.Id], card.GetProperty("memberIds").EnumerateArray().Select(m => m.GetInt64()));
        Assert.Equal(1, card.GetProperty("number").GetInt32());
        var left = await team.Member.ReadAsync($"/boards/{board}/changes?since={since}");
        Assert.Equal(["card", "list"], left.GetProperty("deleted").EnumerateArray().Select(d => d.GetProperty("kind").GetString()!).Order());
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Patch, $"/board-lists/{todo}", new { name = "x" }), HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("outsider", HttpStatusCode.NotFound)]
    public async Task People_who_can_not_write_change_no_list(string who, HttpStatusCode expected)
    {
        var (team, board, todo, doing) = await BoardAsync();
        var person = team.Of(who);

        (HttpMethod Method, string Path, object? Body)[] writes =
        [
            (HttpMethod.Post, $"/boards/{board}/lists", new { name = "x" }),
            (HttpMethod.Patch, $"/board-lists/{todo}", new { name = "x" }),
            (HttpMethod.Delete, $"/board-lists/{todo}", null),
            (HttpMethod.Post, $"/board-lists/{todo}/moves", new { place = "top" }),
            (HttpMethod.Post, $"/board-lists/{todo}/copies", new { }),
            (HttpMethod.Post, $"/board-lists/{todo}/sorts", new { by = "title" }),
            (HttpMethod.Post, $"/board-lists/{todo}/card-moves", new { toListId = doing }),
            (HttpMethod.Post, $"/board-lists/{todo}/card-archives", null),
            (HttpMethod.Post, $"/board-lists/{todo}/cards", new { title = "x" }),
            (HttpMethod.Post, $"/boards/{board}/labels", new { color = "red" }),
        ];
        foreach (var (method, path, body) in writes)
        {
            await ProblemAssert.IsAsync(await person.SendAsync(method, path, body), expected);
        }
    }

    [Fact]
    public async Task Labels_are_added_changed_and_removed_from_every_card()
    {
        var (team, board, todo, _) = await BoardAsync();
        var label = (await team.Member.PostAsync($"/boards/{board}/labels", new { name = "Bug", color = "pink" })).GetProperty("id").GetInt64();
        var card = (await team.Member.PostAsync($"/board-lists/{todo}/cards", new { title = "Broken", labelIds = new[] { label } })).GetProperty("id").GetInt64();

        var renamed = await team.Member.PatchAsync($"/board-labels/{label}", new { name = "", color = "gray" });
        Assert.Equal("", renamed.GetProperty("name").GetString());
        Assert.Equal("gray", renamed.GetProperty("color").GetString());
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/boards/{board}/labels", new { name = "No color" }), HttpStatusCode.BadRequest);

        var since = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();
        await team.Member.DoAsync(HttpMethod.Delete, $"/board-labels/{label}");

        var changes = await team.Member.ReadAsync($"/boards/{board}/changes?since={since}");
        Assert.Equal(label, changes.GetProperty("deleted")[0].GetProperty("id").GetInt64());
        Assert.Empty(TestBoards.ById(changes.GetProperty("cards"), card).GetProperty("labelIds").EnumerateArray());
    }
}
