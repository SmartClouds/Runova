using System.Net;
using System.Text.Json;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class CardSearchTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private static async Task<string[]> FindAsync(BoardPerson person, string q) =>
        [.. (await person.ReadAsync($"/cards?q={Uri.EscapeDataString(q)}")).GetProperty("items").EnumerateArray()
            .Select(h => h.GetProperty("card").GetProperty("title").GetString()!).Order(StringComparer.Ordinal)];

    private async Task<BoardTeam> SeedAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var me = team.Member;
        var board = await TestBoards.BoardAsync(me, team.Id, "team", "Launch", "To do", "Done");
        var read = await me.ReadAsync($"/boards/{board}");
        var (todo, done) = (read.GetProperty("lists")[0].GetProperty("id").GetInt64(), read.GetProperty("lists")[1].GetProperty("id").GetInt64());
        var bug = (await me.PostAsync($"/boards/{board}/labels", new { name = "Bug", color = "red" })).GetProperty("id").GetInt64();
        await me.PostAsync($"/board-lists/{todo}/cards", new { title = "Press kit", description = "Logos and a photo", memberIds = new[] { me.Id }, dueAt = DateTimeOffset.UtcNow.AddDays(3) });
        await me.PostAsync($"/board-lists/{todo}/cards", new { title = "Broken link", labelIds = new[] { bug }, memberIds = new[] { team.Admin.Id }, dueAt = DateTimeOffset.UtcNow.AddDays(-1) });
        await me.PostAsync($"/board-lists/{done}/cards", new { title = "50% off_sale", coverColor = "lime" });
        var old = (await me.PostAsync($"/board-lists/{done}/cards", new { title = "Old press note" })).GetProperty("id").GetInt64();
        await me.PatchAsync($"/cards/{old}", new { archived = true });
        var secret = await TestBoards.BoardAsync(team.Owner, team.Id, "private", "Secret", "To do");
        await TestBoards.CardAsync(team.Owner, (await team.Owner.ReadAsync($"/boards/{secret}")).GetProperty("lists")[0].GetProperty("id").GetInt64(), "Press secret");
        return team;
    }

    [Fact]
    public async Task Words_and_operators_find_cards_the_person_can_read()
    {
        var team = await SeedAsync();

        foreach (var (q, expected) in new (string, string[])[]
        {
            ("press", ["Press kit"]),
            ("PHOTO", ["Press kit"]),
            ("press is:archived", ["Old press note"]),
            ("label:bug", ["Broken link"]),
            ("-label:bug list:\"to do\"", ["Press kit"]),
            ("@me", ["Press kit"]),
            ("@adam", ["Broken link"]),
            ("due:overdue", ["Broken link"]),
            ("due:week", ["Press kit"]),
            ("due:none", ["50% off_sale"]),
            ("has:cover", ["50% off_sale"]),
            ("has:description board:launch", ["Press kit"]),
            ("#1", ["Press kit"]),
            ("press kit logos", ["Press kit"]),
            ("\"kit press\"", []),
        })
        {
            var found = string.Join(", ", await FindAsync(team.Member, q));
            Assert.True(found == string.Join(", ", expected), $"{q}: {found}");
        }

        Assert.Equal(["Press kit", "Press secret"], await FindAsync(team.Owner, "press"));
        Assert.Empty(await FindAsync(team.Outsider, "press"));
    }

    [Theory]
    [InlineData("50%", "50% off_sale")]
    [InlineData("off_", "50% off_sale")]
    [InlineData("5%off", null)]
    [InlineData("'; DROP TABLE \"Cards\"; --", null)]
    [InlineData("' OR '1'='1", null)]
    [InlineData("label:\"%\"", null)]
    [InlineData("@%", null)]
    [InlineData("\\", null)]
    public async Task What_people_type_is_text_and_never_a_pattern(string q, string? found)
    {
        var team = await SeedAsync();

        Assert.Equal(found is null ? [] : [found], await FindAsync(team.Member, q));
        Assert.Equal(3, (await FindAsync(team.Member, "is:open")).Length);
    }

    [Fact]
    public async Task Comments_and_checklists_are_searched_too()
    {
        var team = await SeedAsync();
        var card = (await team.Member.ReadAsync("/cards?q=kit")).GetProperty("items")[0].GetProperty("card").GetProperty("id").GetInt64();
        await team.Admin.PostAsync($"/cards/{card}/comments", new { text = "The zebra is wrong" });
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Crop the giraffe" });

        Assert.Equal(["Press kit"], await FindAsync(team.Member, "zebra"));
        Assert.Equal(["Press kit"], await FindAsync(team.Member, "giraffe has:comments has:checklist"));
    }

    [Fact]
    public async Task A_hit_says_where_it_is_and_an_empty_search_finds_nothing()
    {
        var team = await SeedAsync();

        var hit = (await team.Member.ReadAsync("/cards?q=kit")).GetProperty("items")[0];

        Assert.Equal("Launch", hit.GetProperty("boardName").GetString());
        Assert.Equal("To do", hit.GetProperty("listName").GetString());
        Assert.Equal("Platform", hit.GetProperty("teamName").GetString());
        Assert.Empty(await FindAsync(team.Member, " "));
    }

    [Fact]
    public async Task My_work_holds_my_open_cards_and_items_by_due_date()
    {
        var team = await SeedAsync();
        var broken = (await team.Member.ReadAsync("/cards?q=broken")).GetProperty("items")[0].GetProperty("card").GetProperty("id").GetInt64();
        var checklist = (await team.Member.PostAsync($"/cards/{broken}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Mine too", assigneeId = team.Member.Id });
        var ticked = (await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "Ticked", assigneeId = team.Member.Id })).GetProperty("id").GetInt64();
        await team.Member.PatchAsync($"/checklist-items/{ticked}", new { completed = true });

        var work = await team.Member.ReadAsync("/accounts/me/assignments");

        Assert.Equal("Press kit", Assert.Single(work.GetProperty("cards").EnumerateArray()).GetProperty("card").GetProperty("title").GetString());
        var item = Assert.Single(work.GetProperty("items").EnumerateArray());
        Assert.Equal("Mine too", item.GetProperty("text").GetString());
        Assert.Equal("Broken link", item.GetProperty("cardTitle").GetString());
        Assert.Equal(broken, item.GetProperty("cardId").GetInt64());
        Assert.Equal(JsonValueKind.Array, (await team.Outsider.ReadAsync("/accounts/me/assignments")).GetProperty("cards").ValueKind);
    }
}
