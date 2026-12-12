using System.Net;
using System.Text.Json;
using Runova.Website.Core.Boards;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class CardsTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private async Task<(BoardTeam Team, long Board, long Todo, long Doing)> BoardAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);
        return (team, board, await TestBoards.ListAsync(team.Member, board), await TestBoards.ListAsync(team.Member, board, "Doing"));
    }

    [Fact]
    public async Task A_card_is_made_with_everything_it_can_have()
    {
        var (team, board, todo, _) = await BoardAsync();
        var label = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("labels")[0].GetProperty("id").GetInt64();

        var made = await team.Member.PostAsync($"/board-lists/{todo}/cards", new
        {
            title = "Write the launch post",
            description = "With **pictures**",
            coverColor = "purple",
            startAt = "2026-12-14T08:00:00+03:30",
            dueAt = "2026-12-18T17:00:00+03:30",
            labelIds = new[] { label, label },
            memberIds = new[] { team.Viewer.Id },
        });

        Assert.Equal(1, made.GetProperty("number").GetInt32());
        var detail = await team.Viewer.ReadAsync($"/cards/{made.GetProperty("id").GetInt64()}");
        Assert.Equal("With **pictures**", detail.GetProperty("description").GetString());
        Assert.Equal("Mia Member", detail.GetProperty("createdByName").GetString());
        var card = detail.GetProperty("card");
        Assert.Equal("purple", card.GetProperty("coverColor").GetString());
        Assert.Equal(new DateTimeOffset(2026, 12, 18, 13, 30, 0, TimeSpan.Zero), card.GetProperty("dueAt").GetDateTimeOffset());
        Assert.Equal(label, Assert.Single(card.GetProperty("labelIds").EnumerateArray()).GetInt64());
        Assert.Equal(team.Viewer.Id, Assert.Single(card.GetProperty("memberIds").EnumerateArray()).GetInt64());
    }

    [Fact]
    public async Task A_card_takes_no_label_or_person_from_elsewhere()
    {
        var (team, _, todo, _) = await BoardAsync();
        var foreign = (await team.Member.ReadAsync($"/boards/{await TestBoards.BoardAsync(team.Member, team.Id)}")).GetProperty("labels")[0].GetProperty("id").GetInt64();

        var label = await team.Member.SendAsync(HttpMethod.Post, $"/board-lists/{todo}/cards", new { title = "x", labelIds = new[] { foreign } });
        var person = await team.Member.SendAsync(HttpMethod.Post, $"/board-lists/{todo}/cards", new { title = "x", memberIds = new[] { team.Outsider.Id } });

        Assert.True((await ProblemAssert.IsAsync(label, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("labelIds", out _));
        Assert.True((await ProblemAssert.IsAsync(person, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("memberIds", out _));
        var card = await TestBoards.CardAsync(team.Member, todo);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/labels/{foreign}"), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Outsider.Id}"), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Titles_and_descriptions_need_the_version_that_was_read()
    {
        var (team, _, todo, _) = await BoardAsync();
        var card = await TestBoards.CardAsync(team.Member, todo);
        var read = await team.Member.SendAsync(HttpMethod.Get, $"/cards/{card}");
        var etag = read.Headers.ETag!.Tag;
        Assert.Equal($"\"{(await ApiClient.ReadJsonAsync(read, HttpStatusCode.OK)).GetProperty("version").GetString()}\"", etag);

        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Patch, $"/cards/{card}", new { description = "Mine" }), HttpStatusCode.PreconditionRequired);

        // A move and a label change nothing someone is writing, so the version stays.
        await team.Admin.PostAsync($"/cards/{card}/moves", new { listId = todo, place = "top" }, HttpStatusCode.OK);
        var mine = await team.Member.PatchAsync($"/cards/{card}", new { description = "Mine" }, etag);
        Assert.Equal("Mine", mine.GetProperty("description").GetString());

        var late = await team.Admin.SendAsync(HttpMethod.Patch, $"/cards/{card}", new { description = "Theirs" }, etag);
        var problem = await ProblemAssert.IsAsync(late, HttpStatusCode.PreconditionFailed);
        Assert.Equal(mine.GetProperty("version").GetString(), problem.GetProperty("currentVersion").GetString());
        Assert.Equal("Mine", (await team.Admin.ReadAsync($"/cards/{card}")).GetProperty("description").GetString());

        // "*" says: over whatever is there.
        await team.Admin.PatchAsync($"/cards/{card}", new { title = "New title" }, "*");
        Assert.Equal("Mine", (await team.Admin.ReadAsync($"/cards/{card}")).GetProperty("description").GetString());
    }

    [Fact]
    public async Task Dates_cover_and_done_change_without_a_version()
    {
        var (team, board, todo, _) = await BoardAsync();
        var card = await TestBoards.CardAsync(team.Member, todo);

        var dated = await team.Member.PatchAsync($"/cards/{card}", new { dueAt = "2026-12-18T17:00:00Z", coverColor = "lime" });
        var done = await team.Member.PatchAsync($"/cards/{card}", new { completed = true });
        var cleared = await team.Member.PatchAsync($"/cards/{card}", new Dictionary<string, object?> { ["dueAt"] = null, ["coverColor"] = null });

        Assert.Equal("lime", dated.GetProperty("card").GetProperty("coverColor").GetString());
        Assert.Equal(JsonValueKind.String, done.GetProperty("card").GetProperty("completedAt").ValueKind);
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("card").GetProperty("dueAt").ValueKind);
        Assert.Equal(JsonValueKind.Null, cleared.GetProperty("card").GetProperty("coverColor").ValueKind);
        Assert.Equal(JsonValueKind.String, cleared.GetProperty("card").GetProperty("completedAt").ValueKind);
        var backwards = await team.Member.SendAsync(HttpMethod.Patch, $"/cards/{card}", new { startAt = "2026-12-19T00:00:00Z", dueAt = "2026-12-18T00:00:00Z" });
        Assert.True((await ProblemAssert.IsAsync(backwards, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("startAt", out _));
        var actions = (await team.Member.ReadAsync($"/cards/{card}/activities")).GetProperty("items").EnumerateArray().Select(a => a.GetProperty("action").GetString()).ToList();
        Assert.Contains(BoardActions.CardCompleted, actions);
        Assert.Contains(BoardActions.CardDatesChanged, actions);
        Assert.Equal(BoardActions.CardCreated, actions[^1]);
        Assert.NotEmpty((await team.Member.ReadAsync($"/boards/{board}/activities")).GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task Cards_move_within_a_list_and_between_lists()
    {
        var (team, board, todo, doing) = await BoardAsync();
        var one = await TestBoards.CardAsync(team.Member, todo, "One");
        var two = await TestBoards.CardAsync(team.Member, todo, "Two");
        var three = await TestBoards.CardAsync(team.Member, todo, "Three");

        await team.Member.PostAsync($"/cards/{three}/moves", new { listId = todo, afterId = one }, HttpStatusCode.OK);
        Assert.Equal(["One", "Three", "Two"], TestBoards.Titles(await team.Member.ReadAsync($"/boards/{board}"), todo));

        await team.Member.PostAsync($"/cards/{one}/moves", new { listId = doing }, HttpStatusCode.OK);
        await team.Member.PostAsync($"/cards/{two}/moves", new { listId = doing, place = "top" }, HttpStatusCode.OK);
        var read = await team.Member.ReadAsync($"/boards/{board}");
        Assert.Equal(["Three"], TestBoards.Titles(read, todo));
        Assert.Equal(["Two", "One"], TestBoards.Titles(read, doing));
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/cards/{one}/moves", new { listId = 999_999_999 }), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Two_people_moving_the_same_card_leave_it_in_one_place()
    {
        var (team, board, todo, doing) = await BoardAsync();
        var cards = new List<long>();
        for (var i = 0; i < 6; i++)
        {
            cards.Add(await TestBoards.CardAsync(team.Member, todo, $"Card {i}"));
        }

        var people = new[] { team.Owner, team.Admin, team.Member };
        var moves = Enumerable.Range(0, 30).Select(i =>
            people[i % 3].SendAsync(HttpMethod.Post, $"/cards/{cards[i % 2]}/moves", new { listId = i % 2 == 0 ? doing : todo, afterId = cards[2 + (i % 4)] }));
        var answers = await Task.WhenAll(moves);

        Assert.All(answers, a => Assert.Equal(HttpStatusCode.OK, a.StatusCode));
        var read = await team.Member.ReadAsync($"/boards/{board}");
        Assert.Equal(6, read.GetProperty("cards").GetArrayLength());
        foreach (var list in new[] { todo, doing })
        {
            var positions = read.GetProperty("cards").EnumerateArray().Where(c => c.GetProperty("listId").GetInt64() == list).Select(c => c.GetProperty("position").GetDouble()).ToList();
            Assert.Equal(positions.Count, positions.Distinct().Count());
        }
    }

    [Fact]
    public async Task Labels_and_people_go_on_and_off_a_card_once()
    {
        var (team, board, todo, _) = await BoardAsync();
        var label = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("labels")[0].GetProperty("id").GetInt64();
        var card = await TestBoards.CardAsync(team.Member, todo);

        for (var i = 0; i < 2; i++)
        {
            await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/labels/{label}");
            await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Owner.Id}");
        }

        var on = (await team.Member.ReadAsync($"/cards/{card}")).GetProperty("card");
        Assert.Single(on.GetProperty("labelIds").EnumerateArray());
        Assert.Single(on.GetProperty("memberIds").EnumerateArray());
        await team.Member.DoAsync(HttpMethod.Delete, $"/cards/{card}/labels/{label}");
        await team.Member.DoAsync(HttpMethod.Delete, $"/cards/{card}/members/{team.Owner.Id}");
        await team.Member.DoAsync(HttpMethod.Delete, $"/cards/{card}/members/{team.Owner.Id}");
        var off = (await team.Member.ReadAsync($"/cards/{card}")).GetProperty("card");
        Assert.Empty(off.GetProperty("labelIds").EnumerateArray());
        Assert.Empty(off.GetProperty("memberIds").EnumerateArray());
    }

    [Fact]
    public async Task A_card_is_copied_archived_found_again_and_deleted()
    {
        var (team, board, todo, doing) = await BoardAsync();
        var card = await TestBoards.CardAsync(team.Member, todo, "50% off_sale");
        await TestBoards.CardAsync(team.Member, todo, "Nothing alike");

        var copy = await team.Member.PostAsync($"/cards/{card}/copies", new { listId = doing, title = "Second sale" });
        Assert.Equal(doing, copy.GetProperty("listId").GetInt64());
        Assert.NotEqual(1, copy.GetProperty("number").GetInt32());

        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Delete, $"/cards/{card}"), HttpStatusCode.Conflict);
        await team.Member.PatchAsync($"/cards/{card}", new { archived = true });
        await team.Member.PatchAsync($"/cards/{copy.GetProperty("id").GetInt64()}", new { archived = true });

        // % and _ are letters here, not wildcards.
        Assert.Equal(1, (await team.Viewer.ReadAsync($"/boards/{board}/archived-cards?q=50%25%20off_")).GetProperty("totalItems").GetInt32());
        Assert.Equal(0, (await team.Viewer.ReadAsync($"/boards/{board}/archived-cards?q=5%25off")).GetProperty("totalItems").GetInt32());
        Assert.Equal(0, (await team.Viewer.ReadAsync($"/boards/{board}/archived-cards?q=%27%20OR%20%271%27%3D%271")).GetProperty("totalItems").GetInt32());
        Assert.Equal(2, (await team.Viewer.ReadAsync($"/boards/{board}/archived-cards?q=SALE")).GetProperty("totalItems").GetInt32());

        await team.Member.PatchAsync($"/cards/{card}", new { archived = false });
        Assert.Contains("50% off_sale", TestBoards.Titles(await team.Member.ReadAsync($"/boards/{board}"), todo));
        await team.Member.PatchAsync($"/cards/{card}", new { archived = true });
        await team.Member.DoAsync(HttpMethod.Delete, $"/cards/{card}");
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Get, $"/cards/{card}"), HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("outsider", HttpStatusCode.NotFound)]
    public async Task People_who_can_not_write_change_no_card(string who, HttpStatusCode expected)
    {
        var (team, board, todo, _) = await BoardAsync();
        var label = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("labels")[0].GetProperty("id").GetInt64();
        var card = await TestBoards.CardAsync(team.Member, todo);
        var person = team.Of(who);

        (HttpMethod Method, string Path, object? Body)[] writes =
        [
            (HttpMethod.Patch, $"/cards/{card}", new { completed = true }),
            (HttpMethod.Delete, $"/cards/{card}", null),
            (HttpMethod.Post, $"/cards/{card}/moves", new { listId = todo }),
            (HttpMethod.Post, $"/cards/{card}/copies", new { }),
            (HttpMethod.Put, $"/cards/{card}/labels/{label}", null),
            (HttpMethod.Delete, $"/cards/{card}/labels/{label}", null),
            (HttpMethod.Put, $"/cards/{card}/members/{person.Id}", null),
            (HttpMethod.Delete, $"/cards/{card}/members/{person.Id}", null),
        ];
        foreach (var (method, path, body) in writes)
        {
            await ProblemAssert.IsAsync(await person.SendAsync(method, path, body), expected);
        }

        Assert.Equal(who == "viewer" ? HttpStatusCode.OK : HttpStatusCode.NotFound, (await person.SendAsync(HttpMethod.Get, $"/cards/{card}")).StatusCode);
        Assert.Equal(who == "viewer" ? HttpStatusCode.OK : HttpStatusCode.NotFound, (await person.SendAsync(HttpMethod.Get, $"/cards/{card}/activities")).StatusCode);
    }

    [Theory]
    [InlineData("'; DROP TABLE \"Cards\"; --")]
    [InlineData("' OR '1'='1")]
    [InlineData("<img src=x onerror=alert(1)> \\ \" % _")]
    public async Task Hostile_text_is_stored_as_text(string text)
    {
        var (team, board, todo, _) = await BoardAsync();
        var other = await TestBoards.CardAsync(team.Member, todo, "Other");

        var card = (await team.Member.PostAsync($"/board-lists/{todo}/cards", new { title = text, description = text })).GetProperty("id").GetInt64();

        var detail = await team.Member.ReadAsync($"/cards/{card}");
        Assert.Equal(text, detail.GetProperty("card").GetProperty("title").GetString());
        Assert.Equal(text, detail.GetProperty("description").GetString());
        Assert.Equal(["Other", text], TestBoards.Titles(await team.Member.ReadAsync($"/boards/{board}"), todo));
        Assert.Equal("Other", (await team.Member.ReadAsync($"/cards/{other}")).GetProperty("card").GetProperty("title").GetString());
    }
}
