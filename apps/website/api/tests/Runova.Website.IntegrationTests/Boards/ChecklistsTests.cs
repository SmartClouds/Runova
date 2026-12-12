using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class ChecklistsTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private async Task<(BoardTeam Team, long Board, long List, long Card)> CardAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);
        var list = await TestBoards.ListAsync(team.Member, board);
        return (team, board, list, await TestBoards.CardAsync(team.Member, list));
    }

    private static async Task<JsonElement> ChecklistsAsync(BoardPerson person, long card) =>
        (await person.ReadAsync($"/cards/{card}")).GetProperty("checklists");

    private static string[] Texts(JsonElement checklist) => [.. checklist.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("text").GetString()!)];

    [Fact]
    public async Task Items_are_added_ticked_and_counted_on_the_board()
    {
        var (team, board, _, card) = await CardAsync();
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Before launch" })).GetProperty("id").GetInt64();

        var one = await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Write it", assigneeId = team.Admin.Id, dueAt = "2026-12-20T09:00:00Z" });
        await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Send it" });
        await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Plan it", place = "top" });
        var done = await team.Member.PatchAsync($"/checklist-items/{one.GetProperty("id").GetInt64()}", new { completed = true });

        Assert.Equal(team.Admin.Id, one.GetProperty("assigneeId").GetInt64());
        Assert.Equal(JsonValueKind.String, done.GetProperty("completedAt").ValueKind);
        var shown = Assert.Single((await ChecklistsAsync(team.Viewer, card)).EnumerateArray());
        Assert.Equal("Before launch", shown.GetProperty("name").GetString());
        Assert.Equal(["Plan it", "Write it", "Send it"], Texts(shown));
        var counts = TestBoards.ById((await team.Viewer.ReadAsync($"/boards/{board}")).GetProperty("cards"), card);
        Assert.Equal((3, 1), (counts.GetProperty("checklistItems").GetInt32(), counts.GetProperty("checklistDone").GetInt32()));
    }

    [Fact]
    public async Task Checklists_and_items_are_renamed_moved_and_deleted()
    {
        var (team, _, _, card) = await CardAsync();
        var a = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "A" })).GetProperty("id").GetInt64();
        var b = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "B" })).GetProperty("id").GetInt64();
        var item = (await team.Member.PostAsync($"/checklists/{a}/items", new { text = "Moves" })).GetProperty("id").GetInt64();
        var stays = (await team.Member.PostAsync($"/checklists/{b}/items", new { text = "Stays" })).GetProperty("id").GetInt64();

        await team.Member.PostAsync($"/checklist-items/{item}/moves", new { checklistId = b, afterId = stays }, HttpStatusCode.OK);
        await team.Member.PostAsync($"/checklists/{b}/moves", new { place = "top" }, HttpStatusCode.OK);
        await team.Member.PatchAsync($"/checklists/{b}", new { name = "Second" });
        await team.Member.DoAsync(HttpMethod.Delete, $"/checklists/{a}");

        var left = Assert.Single((await ChecklistsAsync(team.Member, card)).EnumerateArray());
        Assert.Equal("Second", left.GetProperty("name").GetString());
        Assert.Equal(["Stays", "Moves"], Texts(left));
        await team.Member.DoAsync(HttpMethod.Delete, $"/checklist-items/{item}");
        Assert.Equal(["Stays"], Texts((await ChecklistsAsync(team.Member, card))[0]));
    }

    [Fact]
    public async Task A_checklist_is_copied_from_another_card_unticked()
    {
        var (team, _, list, card) = await CardAsync();
        var source = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Release" })).GetProperty("id").GetInt64();
        var item = (await team.Member.PostAsync($"/checklists/{source}/items", new { text = "Tag it" })).GetProperty("id").GetInt64();
        await team.Member.PatchAsync($"/checklist-items/{item}", new { completed = true });
        var other = await TestBoards.CardAsync(team.Member, list, "Next release");
        var secret = await TestBoards.BoardAsync(team.Owner, team.Id, "private", "Secret", "To do");
        var hidden = await TestBoards.CardAsync(team.Owner, (await team.Owner.ReadAsync($"/boards/{secret}")).GetProperty("lists")[0].GetProperty("id").GetInt64());
        var hiddenList = (await team.Owner.PostAsync($"/cards/{hidden}/checklists", new { name = "Hidden" })).GetProperty("id").GetInt64();

        var copy = await team.Member.PostAsync($"/cards/{other}/checklists", new { copyOfId = source });

        Assert.Equal("Release", copy.GetProperty("name").GetString());
        Assert.Equal(["Tag it"], Texts(copy));
        Assert.Equal(JsonValueKind.Null, copy.GetProperty("items")[0].GetProperty("completedAt").ValueKind);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/cards/{other}/checklists", new { copyOfId = hiddenList }), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task An_item_becomes_a_card_below_its_own()
    {
        var (team, board, list, card) = await CardAsync();
        await TestBoards.CardAsync(team.Member, list, "Last");
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        var item = (await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Big enough", assigneeId = team.Admin.Id, dueAt = "2026-12-20T09:00:00Z" })).GetProperty("id").GetInt64();

        var made = await team.Member.PostAsync($"/checklist-items/{item}/cards");

        Assert.Equal("Big enough", made.GetProperty("title").GetString());
        Assert.Equal(team.Admin.Id, made.GetProperty("memberIds")[0].GetInt64());
        Assert.Equal(JsonValueKind.String, made.GetProperty("dueAt").ValueKind);
        Assert.Equal(["Write it up", "Big enough", "Last"], TestBoards.Titles(await team.Member.ReadAsync($"/boards/{board}"), list));
        Assert.Empty(Texts((await ChecklistsAsync(team.Member, card))[0]));
    }

    [Fact]
    public async Task Bad_values_name_their_field_and_people_have_to_read_the_board()
    {
        var (team, _, _, card) = await CardAsync();
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();

        foreach (var (body, field) in new (object, string)[]
        {
            (new { text = " " }, "text"),
            (new { text = new string('a', 1001) }, "text"),
            (new { text = "x", assigneeId = team.Outsider.Id }, "assigneeId"),
        })
        {
            var problem = await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/checklists/{checklist}/items", body), HttpStatusCode.BadRequest);
            Assert.True(problem.GetProperty("errors").TryGetProperty(field, out _), field);
        }
    }

    [Fact]
    public async Task Someone_who_leaves_a_board_comes_off_its_items_and_hears_no_more_of_its_cards()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Launch", "To do");
        await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Admin.Id}", new { role = "member" });
        var card = await TestBoards.CardAsync(team.Member, (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("lists")[0].GetProperty("id").GetInt64());
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Theirs", assigneeId = team.Admin.Id });
        await team.Admin.DoAsync(HttpMethod.Put, $"/cards/{card}/watches/current");
        Assert.Single((await team.Admin.ReadAsync("/accounts/me/assignments")).GetProperty("items").EnumerateArray());
        var since = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();

        await team.Member.DoAsync(HttpMethod.Delete, $"/boards/{board}/members/{team.Admin.Id}");

        var item = (await ChecklistsAsync(team.Member, card))[0].GetProperty("items")[0];
        Assert.Equal(JsonValueKind.Null, item.GetProperty("assigneeId").ValueKind);
        Assert.Equal(card, (await team.Member.ReadAsync($"/boards/{board}/changes?since={since}")).GetProperty("cards")[0].GetProperty("id").GetInt64());
        Assert.Empty((await team.Admin.ReadAsync("/accounts/me/assignments")).GetProperty("items").EnumerateArray());
        Assert.False(await TestBoards.InDatabaseAsync(_factory, db => db.CardWatchers.AnyAsync(w => w.CardId == card, TestContext.Current.CancellationToken)));
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("outsider", HttpStatusCode.NotFound)]
    public async Task People_who_can_not_write_change_no_checklist(string who, HttpStatusCode expected)
    {
        var (team, _, _, card) = await CardAsync();
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        var item = (await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "One" })).GetProperty("id").GetInt64();
        var person = team.Of(who);

        foreach (var (method, path, body) in new (HttpMethod, string, object?)[]
        {
            (HttpMethod.Post, $"/cards/{card}/checklists", new { name = "x" }),
            (HttpMethod.Patch, $"/checklists/{checklist}", new { name = "x" }),
            (HttpMethod.Delete, $"/checklists/{checklist}", null),
            (HttpMethod.Post, $"/checklists/{checklist}/moves", new { place = "top" }),
            (HttpMethod.Post, $"/checklists/{checklist}/items", new { text = "x" }),
            (HttpMethod.Patch, $"/checklist-items/{item}", new { completed = true }),
            (HttpMethod.Delete, $"/checklist-items/{item}", null),
            (HttpMethod.Post, $"/checklist-items/{item}/moves", new { checklistId = checklist }),
            (HttpMethod.Post, $"/checklist-items/{item}/cards", null),
        })
        {
            await ProblemAssert.IsAsync(await person.SendAsync(method, path, body), expected);
        }
    }
}
