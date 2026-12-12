using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Runova.Website.IntegrationTests.Infrastructure;
using Runova.Website.IntegrationTests.Media;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>Boards made out of something (E140): a template, another board, a file. And written to a file.</summary>
public sealed class BoardCopiesTests(PostgresFixture postgres) : IAsyncLifetime
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "runova-board-copies-tests", Guid.NewGuid().ToString("N"));
    private WebsiteApiFactory _factory = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new(postgres.ConnectionString, settings: new Dictionary<string, string> { ["Website:BoardFilesPath"] = _folder });
        return ValueTask.CompletedTask;
    }

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        if (Directory.Exists(_folder))
        {
            Directory.Delete(_folder, recursive: true);
        }

        return ValueTask.CompletedTask;
    }

    private static async Task<HttpResponseMessage> UploadAsync(BoardPerson person, HttpMethod method, string path, byte[] bytes, string name)
    {
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        var request = new HttpRequestMessage(method, TestBoards.Api + path) { Content = new MultipartFormDataContent { { file, "file", name } } };
        request.Headers.Add(ApiClient.AntiforgeryHeader, person.Client.AntiforgeryToken);
        return await person.Client.Http.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static Task<HttpResponseMessage> ImportAsync(BoardPerson person, long team, string json, string more = "") =>
        UploadAsync(person, HttpMethod.Post, $"/board-imports?teamId={team}{more}", Encoding.UTF8.GetBytes(json), "board.json");

    private static long[] Ids(JsonElement rows) => [.. rows.EnumerateArray().Select(r => r.GetProperty("id").GetInt64())];

    [Fact]
    public async Task Every_template_becomes_a_board()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var templates = (await team.Viewer.ReadAsync("/board-templates")).GetProperty("items").EnumerateArray().ToList();
        Assert.True(templates.Count >= 10);

        foreach (var template in templates)
        {
            var id = (await team.Member.PostAsync("/boards", new { teamId = team.Id, template = template.GetProperty("key").GetString() })).GetProperty("id").GetInt64();

            var board = await team.Member.ReadAsync($"/boards/{id}");
            Assert.Equal(template.GetProperty("name").GetString(), board.GetProperty("board").GetProperty("name").GetString());
            Assert.Equal(template.GetProperty("lists").EnumerateArray().Select(l => l.GetString()), TestBoards.Names(board.GetProperty("lists")));
            Assert.Equal(template.GetProperty("cards").GetInt32(), board.GetProperty("cards").GetArrayLength());
        }
    }

    [Fact]
    public async Task A_template_can_be_renamed_completes_cards_in_its_last_list_and_brings_its_own_lists()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var id = (await team.Member.PostAsync("/boards", new { teamId = team.Id, template = "kanban", name = "Ours", background = "forest" })).GetProperty("id").GetInt64();
        var board = await team.Member.ReadAsync($"/boards/{id}");
        Assert.Equal(("Ours", "forest"), (board.GetProperty("board").GetProperty("name").GetString(), board.GetProperty("board").GetProperty("background").GetString()));
        var lists = Ids(board.GetProperty("lists"));

        var card = await TestBoards.CardAsync(team.Member, lists[0]);
        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = lists[^1] }, HttpStatusCode.OK);

        Assert.Equal(JsonValueKind.String, (await team.Member.ReadAsync($"/cards/{card}")).GetProperty("card").GetProperty("completedAt").ValueKind);
        var both = await team.Member.SendAsync(HttpMethod.Post, "/boards", new { teamId = team.Id, template = "kanban", lists = new[] { "x" } });
        Assert.True((await ProblemAssert.IsAsync(both, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("lists", out _));
        var unknown = await team.Member.SendAsync(HttpMethod.Post, "/boards", new { teamId = team.Id, template = "'; DROP TABLE \"Boards\"; --" });
        Assert.True((await ProblemAssert.IsAsync(unknown, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("template", out _));
    }

    [Fact]
    public async Task A_board_is_copied_with_everything_but_its_history()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var me = team.Member;
        var id = await TestBoards.BoardAsync(me, team.Id, "private", "Launch", "To do", "Doing", "Old");
        var board = await me.ReadAsync($"/boards/{id}");
        var lists = Ids(board.GetProperty("lists"));
        var label = Ids(board.GetProperty("labels"))[0];
        await me.PatchAsync($"/board-labels/{label}", new { name = "Bug" });
        Assert.Equal(HttpStatusCode.OK, (await UploadAsync(me, HttpMethod.Put, $"/boards/{id}/backgrounds/current", MediaUploadTests.Png(800, 600), "sea.png")).StatusCode);
        var field = await me.PostAsync($"/boards/{id}/fields", new { name = "Stage", type = "select", options = new[] { new { name = "Draft" }, new { name = "Final" } } });
        var fieldId = field.GetProperty("id").GetInt64();
        var card = await TestBoards.CardAsync(me, lists[0], "One");
        await TestBoards.CardAsync(me, lists[0], "Two");
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/labels/{label}");
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{me.Id}");
        await me.SendAsync(HttpMethod.Put, $"/cards/{card}/fields/{fieldId}", new { value = field.GetProperty("options")[1].GetProperty("id").GetString() });
        var checklist = (await me.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        await me.PostAsync($"/checklists/{checklist}/items", new { text = "Write" });
        await me.PostAsync($"/cards/{card}/comments", new { text = "Private talk" });
        var template = await TestBoards.CardAsync(me, lists[1], "Template");
        await me.PatchAsync($"/cards/{template}", new { isTemplate = true });
        await me.PostAsync($"/boards/{id}/rules", new
        {
            name = "Kept",
            trigger = new { type = "card-added", listId = lists[1] },
            actions = new object[] { new { type = "add-label", labelId = label }, new { type = "create-card", listId = lists[0], cardId = template } },
        });
        await me.PostAsync($"/boards/{id}/rules", new { name = "With its list", trigger = new { type = "card-added", listId = lists[2] }, actions = new[] { new { type = "complete" } } });
        await me.PatchAsync($"/board-lists/{lists[2]}", new { archived = true });

        var copyId = (await me.PostAsync($"/boards/{id}/copies", new { name = "Launch 2" })).GetProperty("id").GetInt64();

        var copy = await me.ReadAsync($"/boards/{copyId}");
        Assert.Equal(("Launch 2", "private"), (copy.GetProperty("board").GetProperty("name").GetString(), copy.GetProperty("board").GetProperty("visibility").GetString()));
        var newLists = Ids(copy.GetProperty("lists"));
        Assert.Equal(["To do", "Doing"], TestBoards.Names(copy.GetProperty("lists")));
        Assert.Equal(["One", "Two"], TestBoards.Titles(copy, newLists[0]));
        var one = copy.GetProperty("cards").EnumerateArray().Single(c => c.GetProperty("title").GetString() == "One");
        var newLabel = copy.GetProperty("labels").EnumerateArray().Single(l => l.GetProperty("name").GetString() == "Bug").GetProperty("id").GetInt64();
        Assert.Equal(newLabel, Assert.Single(one.GetProperty("labelIds").EnumerateArray()).GetInt64());
        Assert.NotEqual(label, newLabel);
        Assert.Equal((1, 0), (one.GetProperty("checklistItems").GetInt32(), one.GetProperty("comments").GetInt32()));
        Assert.Equal(field.GetProperty("options")[1].GetProperty("id").GetString(), one.GetProperty("fields")[0].GetProperty("value").GetString());
        Assert.Equal(copy.GetProperty("fields")[0].GetProperty("id").GetInt64(), one.GetProperty("fields")[0].GetProperty("fieldId").GetInt64());
        var picture = await me.SendAsync(HttpMethod.Get, $"/boards/{copyId}/backgrounds/current");
        Assert.Equal(HttpStatusCode.OK, picture.StatusCode);

        // The rule is the copy's own: it names the copy's list, label and template.
        var rules = (await me.ReadAsync($"/boards/{copyId}/rules")).GetProperty("items").EnumerateArray().ToList();
        Assert.Equal("Kept", Assert.Single(rules).GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, rules[0].GetProperty("problem").ValueKind);
        await me.PostAsync($"/cards/{one.GetProperty("id").GetInt64()}/moves", new { listId = newLists[1] }, HttpStatusCode.OK);
        var after = await me.ReadAsync($"/boards/{copyId}");
        Assert.Equal(["Two", "Template"], TestBoards.Titles(after, newLists[0]));
        Assert.Equal(["One", "Two"], TestBoards.Titles(await me.ReadAsync($"/boards/{id}"), lists[0]));

        // Without cards there is no template for that rule either.
        var bare = (await me.PostAsync($"/boards/{id}/copies", new { cards = false, visibility = "team" })).GetProperty("id").GetInt64();
        Assert.Empty((await team.Viewer.ReadAsync($"/boards/{bare}")).GetProperty("cards").EnumerateArray());
        Assert.Empty((await me.ReadAsync($"/boards/{bare}/rules")).GetProperty("items").EnumerateArray());
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Post, $"/boards/{id}/copies", new { }), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await team.Viewer.SendAsync(HttpMethod.Post, $"/boards/{bare}/copies", new { }), HttpStatusCode.Forbidden);
    }

    private const string Trello = """
        {
          "name": "Trip <b>2027</b>", "desc": "Where to go", "prefs": { "permissionLevel": "private", "background": "blue" },
          "lists": [ { "id": "l1", "name": "Ideas", "pos": 2, "closed": false }, { "id": "l0", "name": "Booked", "pos": 1, "closed": false } ],
          "labels": [ { "id": "b1", "name": "Fun", "color": "green" } ],
          "members": [ { "id": "m1", "fullName": "Mia Member", "username": "mia" }, { "id": "m2", "fullName": "Someone Else", "username": "else" } ],
          "checklists": [ { "id": "c1", "idCard": "k1", "name": "Pack", "checkItems": [ { "name": "Passport", "state": "complete", "pos": 1 }, { "name": "'; DROP TABLE \"Cards\"; --", "state": "incomplete", "pos": 2 } ] } ],
          "cards": [
            { "id": "k1", "idList": "l1", "name": "Lisbon", "desc": "By *train*", "pos": 1, "closed": false, "due": "2027-03-01T10:00:00.000Z", "dueComplete": false, "idLabels": ["b1"], "idMembers": ["m1", "m2"], "attachments": [ { "name": "Map", "url": "https://example.com/map" } ] },
            { "id": "k2", "idList": "l0", "name": "' OR '1'='1", "desc": "", "pos": 1, "closed": true, "idLabels": [], "idMembers": [] }
          ],
          "actions": [ { "type": "commentCard", "date": "2026-11-01T09:00:00.000Z", "memberCreator": { "fullName": "Someone Else" }, "data": { "text": "Book early", "card": { "id": "k1" } } } ]
        }
        """;

    [Fact]
    public async Task A_trello_board_is_imported()
    {
        var team = await TestBoards.TeamAsync(_factory);

        var made = await ApiClient.ReadJsonAsync(await ImportAsync(team.Member, team.Id, Trello), HttpStatusCode.Created);

        Assert.Equal((2, 2, 1), (made.GetProperty("lists").GetInt32(), made.GetProperty("cards").GetInt32(), made.GetProperty("comments").GetInt32()));
        var id = made.GetProperty("board").GetProperty("id").GetInt64();
        var board = await team.Viewer.ReadAsync($"/boards/{id}");
        Assert.Equal("Trip <b>2027</b>", board.GetProperty("board").GetProperty("name").GetString());
        Assert.Equal(["Booked", "Ideas"], TestBoards.Names(board.GetProperty("lists")));
        var card = Assert.Single(board.GetProperty("cards").EnumerateArray());
        Assert.Equal("Lisbon", card.GetProperty("title").GetString());
        Assert.Equal(team.Member.Id, Assert.Single(card.GetProperty("memberIds").EnumerateArray()).GetInt64());
        Assert.Equal((2, 1, 1, 1), (card.GetProperty("checklistItems").GetInt32(), card.GetProperty("checklistDone").GetInt32(), card.GetProperty("comments").GetInt32(), card.GetProperty("attachments").GetInt32()));
        var detail = await team.Viewer.ReadAsync($"/cards/{card.GetProperty("id").GetInt64()}");
        Assert.Equal("'; DROP TABLE \"Cards\"; --", detail.GetProperty("checklists")[0].GetProperty("items")[1].GetProperty("text").GetString());
        var comment = (await team.Viewer.ReadAsync($"/cards/{card.GetProperty("id").GetInt64()}/comments")).GetProperty("items")[0];
        Assert.Equal(("Someone Else", "import"), (comment.GetProperty("authorName").GetString(), comment.GetProperty("via").GetString()));
        Assert.Equal(new DateTimeOffset(2026, 11, 1, 9, 0, 0, TimeSpan.Zero), comment.GetProperty("createdAt").GetDateTimeOffset());

        // Nobody is told about work that was there before.
        Assert.Empty((await team.Member.ReadAsync("/notifications")).GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task Only_a_board_is_imported_and_only_by_someone_who_may_make_one()
    {
        var team = await TestBoards.TeamAsync(_factory);

        foreach (var junk in new[] { "", "not json", "[]", "{}", "null", """{"name":"x"}""" })
        {
            var answer = await ImportAsync(team.Member, team.Id, junk);
            Assert.True((await ProblemAssert.IsAsync(answer, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("file", out _), junk);
        }

        await ProblemAssert.IsAsync(await ImportAsync(team.Viewer, team.Id, Trello), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await ImportAsync(team.Outsider, team.Id, Trello), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await ImportAsync(team.Member, team.Id, Trello, "&visibility=public"), HttpStatusCode.BadRequest);
        var mine = await ApiClient.ReadJsonAsync(await ImportAsync(team.Member, team.Id, Trello, "&visibility=private&name=Mine"), HttpStatusCode.Created);
        Assert.Equal("Mine", mine.GetProperty("board").GetProperty("name").GetString());
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Get, $"/boards/{mine.GetProperty("board").GetProperty("id").GetInt64()}"), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task An_export_imports_as_the_same_board()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var first = (await ApiClient.ReadJsonAsync(await ImportAsync(team.Member, team.Id, Trello), HttpStatusCode.Created)).GetProperty("board").GetProperty("id").GetInt64();
        var board = await team.Member.ReadAsync($"/boards/{first}");
        var field = await team.Member.PostAsync($"/boards/{first}/fields", new { name = "Stage", type = "select", options = new[] { new { name = "Draft" } } });
        var card = Ids(board.GetProperty("cards"))[0];
        await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/fields/{field.GetProperty("id").GetInt64()}", new { value = field.GetProperty("options")[0].GetProperty("id").GetString() });

        var file = await team.Viewer.SendAsync(HttpMethod.Get, $"/boards/{first}/exports/json");
        Assert.Equal("attachment", file.Content.Headers.ContentDisposition?.DispositionType);
        var json = await file.Content.ReadAsStringAsync(TestContext.Current.CancellationToken);
        var again = await ApiClient.ReadJsonAsync(await ImportAsync(team.Member, team.Id, json), HttpStatusCode.Created);
        var second = again.GetProperty("board").GetProperty("id").GetInt64();

        Assert.Empty(again.GetProperty("notes").EnumerateArray());
        Assert.Equal(json, await (await team.Viewer.SendAsync(HttpMethod.Get, $"/boards/{second}/exports/json")).Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        Assert.Contains("Draft", json, StringComparison.Ordinal);
        Assert.DoesNotContain("@", json, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_spreadsheet_gets_a_row_per_card_and_no_formulas()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var id = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Plans / 2027", "To do");
        var list = Ids((await team.Member.ReadAsync($"/boards/{id}")).GetProperty("lists"))[0];
        await TestBoards.CardAsync(team.Member, list, "=HYPERLINK(\"https://evil.example\")");
        await TestBoards.CardAsync(team.Member, list, "Plain, with a comma");

        var file = await team.Member.SendAsync(HttpMethod.Get, $"/boards/{id}/exports/csv");

        Assert.Equal("text/csv", file.Content.Headers.ContentType?.MediaType);
        Assert.Equal("Plans - 2027.csv", file.Content.Headers.ContentDisposition?.FileNameStar);
        var rows = Encoding.UTF8.GetString(await file.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken)).TrimEnd().Split("\r\n");
        Assert.Equal(3, rows.Length);
        Assert.StartsWith("﻿Number,Title,List", rows[0], StringComparison.Ordinal);
        Assert.StartsWith("1,\"'=HYPERLINK(\"\"https://evil.example\"\")\",To do", rows[1], StringComparison.Ordinal);
        Assert.StartsWith("2,\"Plain, with a comma\",To do", rows[2], StringComparison.Ordinal);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Get, $"/boards/{id}/exports/xlsx"), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Get, $"/boards/{id}/exports/csv"), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Two_fields_with_one_name_both_come_along_when_a_card_moves_to_another_board()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var from = await TestBoards.BoardAsync(team.Member, team.Id);
        var to = await TestBoards.BoardAsync(team.Member, team.Id, name: "Other");
        var card = await TestBoards.CardAsync(team.Member, await TestBoards.ListAsync(team.Member, from));
        foreach (var value in new[] { "1", "2" })
        {
            var field = (await team.Member.PostAsync($"/boards/{from}/fields", new { name = "Size", type = "number" })).GetProperty("id").GetInt64();
            await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/fields/{field}", new { value });
        }

        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = await TestBoards.ListAsync(team.Member, to) }, HttpStatusCode.OK);

        var fields = (await team.Member.ReadAsync($"/cards/{card}")).GetProperty("card").GetProperty("fields").EnumerateArray().Select(f => f.GetProperty("value").GetString());
        Assert.Equal(["1", "2"], fields.Order(StringComparer.Ordinal));
    }
}
