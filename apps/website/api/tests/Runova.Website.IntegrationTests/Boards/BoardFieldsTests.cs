using System.Net;
using System.Text.Json;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>Custom fields, related cards, and what a card takes along when it is copied or moved.</summary>
public sealed class BoardFieldsTests(PostgresFixture postgres) : IDisposable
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

    private static Dictionary<long, string> Values(JsonElement card) =>
        card.GetProperty("fields").EnumerateArray().ToDictionary(f => f.GetProperty("fieldId").GetInt64(), f => f.GetProperty("value").GetString()!);

    [Fact]
    public async Task Fields_hold_values_on_every_card()
    {
        var (team, board, _, card) = await CardAsync();
        var points = (await team.Member.PostAsync($"/boards/{board}/fields", new { name = "Points", type = "number", onCard = true })).GetProperty("id").GetInt64();
        var stage = await team.Member.PostAsync($"/boards/{board}/fields", new { name = "Stage", type = "select", options = new[] { new { name = "Draft", color = "gray" }, new { name = "Final", color = "green" } } });
        var final = stage.GetProperty("options")[1].GetProperty("id").GetString()!;

        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/fields/{points}", new { value = "8" });
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/fields/{stage.GetProperty("id").GetInt64()}", new { value = final });

        var read = await team.Viewer.ReadAsync($"/boards/{board}");
        Assert.Equal(["Points", "Stage"], TestBoards.Names(read.GetProperty("fields")));
        Assert.True(read.GetProperty("fields")[0].GetProperty("onCard").GetBoolean());
        var values = Values(TestBoards.ById(read.GetProperty("cards"), card));
        Assert.Equal(("8", final), (values[points], values[stage.GetProperty("id").GetInt64()]));

        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/fields/{points}", new { value = (string?)null });
        Assert.DoesNotContain(points, Values((await team.Viewer.ReadAsync($"/cards/{card}")).GetProperty("card")).Keys);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/fields/{points}", new { value = "eight" }), HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_removed_option_and_a_deleted_field_leave_the_cards()
    {
        var (team, board, _, card) = await CardAsync();
        var field = await team.Member.PostAsync($"/boards/{board}/fields", new { name = "Stage", type = "select", options = new[] { new { name = "Draft" }, new { name = "Final" } } });
        var id = field.GetProperty("id").GetInt64();
        var (draft, final) = (field.GetProperty("options")[0].GetProperty("id").GetString()!, field.GetProperty("options")[1].GetProperty("id").GetString()!);
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/fields/{id}", new { value = draft });
        var since = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();

        var changed = await team.Member.PatchAsync($"/board-fields/{id}", new { name = "Step", options = new object[] { new { id = final, name = "Done" }, new { name = "New" } } });

        Assert.Equal("Step", changed.GetProperty("name").GetString());
        Assert.Equal(final, changed.GetProperty("options")[0].GetProperty("id").GetString());
        var changes = await team.Member.ReadAsync($"/boards/{board}/changes?since={since}");
        Assert.Empty(Values(TestBoards.ById(changes.GetProperty("cards"), card)));
        Assert.Equal("Step", changes.GetProperty("fields")[0].GetProperty("name").GetString());

        await team.Member.DoAsync(HttpMethod.Delete, $"/board-fields/{id}");
        var after = await team.Member.ReadAsync($"/boards/{board}/changes?since={since}");
        Assert.Contains(after.GetProperty("deleted").EnumerateArray(), d => d.GetProperty("kind").GetString() == "field" && d.GetProperty("id").GetInt64() == id);
        Assert.Empty((await team.Member.ReadAsync($"/boards/{board}")).GetProperty("fields").EnumerateArray());
    }

    [Theory]
    [InlineData("""{"name":"x","type":"color"}""", "type")]
    [InlineData("""{"name":"","type":"text"}""", "name")]
    [InlineData("""{"name":"x","type":"select"}""", "options")]
    [InlineData("""{"name":"x","type":"select","options":[{"name":" "}]}""", "options")]
    public async Task A_field_that_is_not_valid_names_what_is_wrong(string json, string field)
    {
        var (team, board, _, _) = await CardAsync();

        var response = await team.Member.SendAsync(HttpMethod.Post, $"/boards/{board}/fields", System.Text.Json.Nodes.JsonNode.Parse(json));

        Assert.True((await ProblemAssert.IsAsync(response, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty(field, out _));
    }

    [Fact]
    public async Task Related_cards_show_on_both_sides_but_only_to_people_who_can_read_them()
    {
        var (team, _, list, card) = await CardAsync();
        var other = await TestBoards.CardAsync(team.Member, list, "Waits");
        var secret = await TestBoards.BoardAsync(team.Owner, team.Id, "private", "Secret", "To do");
        var hidden = await TestBoards.CardAsync(team.Owner, (await team.Owner.ReadAsync($"/boards/{secret}")).GetProperty("lists")[0].GetProperty("id").GetInt64(), "Hidden");

        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/relations/{other}", new { kind = "blocks" });
        await team.Owner.DoAsync(HttpMethod.Put, $"/cards/{card}/relations/{hidden}", new { kind = "relates" });

        static string[] Relations(JsonElement detail) =>
            [.. detail.GetProperty("relations").EnumerateArray().Select(r => $"{r.GetProperty("kind").GetString()} {r.GetProperty("title").GetString()}").Order()];
        Assert.Equal(["blocks Waits"], Relations(await team.Member.ReadAsync($"/cards/{card}")));
        Assert.Equal(["blocks Waits", "relates Hidden"], Relations(await team.Owner.ReadAsync($"/cards/{card}")));
        Assert.Equal(["blocked-by Write it up"], Relations(await team.Viewer.ReadAsync($"/cards/{other}")));
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/relations/{hidden}", new { kind = "relates" }), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Put, $"/cards/{card}/relations/{card}", new { kind = "relates" }), HttpStatusCode.BadRequest);

        await team.Member.DoAsync(HttpMethod.Delete, $"/cards/{other}/relations/{card}");
        Assert.Empty(Relations(await team.Member.ReadAsync($"/cards/{card}")));
    }

    [Fact]
    public async Task A_choice_goes_to_the_one_with_the_same_name_on_another_board()
    {
        var (team, board, _, card) = await CardAsync();
        static object Options(params string[] names) => names.Select(n => new { name = n }).ToArray();
        var stage = await team.Member.PostAsync($"/boards/{board}/fields", new { name = "Stage", type = "select", options = Options("Draft", "Final") });
        var path = $"/fields/{stage.GetProperty("id").GetInt64()}";
        var other = await TestBoards.BoardAsync(team.Member, team.Id, "team", "Other", "Inbox");
        var inbox = (await team.Member.ReadAsync($"/boards/{other}")).GetProperty("lists")[0].GetProperty("id").GetInt64();
        await team.Member.PostAsync($"/boards/{other}/fields", new { name = "stage", type = "select", options = Options("final") });

        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}{path}", new { value = stage.GetProperty("options")[1].GetProperty("id").GetString() });
        await team.Member.PostAsync($"/cards/{card}/copies", new { listId = inbox });
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}{path}", new { value = stage.GetProperty("options")[0].GetProperty("id").GetString() });
        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = inbox }, HttpStatusCode.OK);

        var read = await team.Member.ReadAsync($"/boards/{other}");
        var field = Assert.Single(read.GetProperty("fields").EnumerateArray());
        var names = field.GetProperty("options").EnumerateArray().ToDictionary(o => o.GetProperty("id").GetString()!, o => o.GetProperty("name").GetString()!);
        Assert.Equal(["final", "Draft"], names.Values);
        Assert.Equal(["final", "Draft"], read.GetProperty("cards").EnumerateArray().Select(c => names[Values(c)[field.GetProperty("id").GetInt64()]]));
    }

    [Fact]
    public async Task A_card_keeps_its_values_checklists_and_links_when_it_is_copied_or_moved()
    {
        var (team, board, list, card) = await CardAsync();
        var points = (await team.Member.PostAsync($"/boards/{board}/fields", new { name = "Points", type = "number" })).GetProperty("id").GetInt64();
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/fields/{points}", new { value = "5" });
        await team.Member.PatchAsync($"/cards/{card}", new { location = "Berlin" });
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        var item = (await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "One" })).GetProperty("id").GetInt64();
        await team.Member.PatchAsync($"/checklist-items/{item}", new { completed = true });
        await team.Member.PostAsync($"/cards/{card}/links", new { url = "https://example.com/brief", name = "Brief" });
        var other = await TestBoards.BoardAsync(team.Member, team.Id, "team", "Other", "Inbox");
        var inbox = (await team.Member.ReadAsync($"/boards/{other}")).GetProperty("lists")[0].GetProperty("id").GetInt64();

        async Task CheckAsync(long id, long onBoard)
        {
            var detail = await team.Member.ReadAsync($"/cards/{id}");
            Assert.Equal("One", detail.GetProperty("checklists")[0].GetProperty("items")[0].GetProperty("text").GetString());
            Assert.Equal("Brief", detail.GetProperty("attachments")[0].GetProperty("name").GetString());
            Assert.Equal("Berlin", detail.GetProperty("card").GetProperty("location").GetString());
            var field = Assert.Single((await team.Member.ReadAsync($"/boards/{onBoard}")).GetProperty("fields").EnumerateArray());
            Assert.Equal("Points", field.GetProperty("name").GetString());
            Assert.Equal("5", Values(detail.GetProperty("card"))[field.GetProperty("id").GetInt64()]);
        }

        var copy = (await team.Member.PostAsync($"/cards/{card}/copies", new { listId = list })).GetProperty("id").GetInt64();
        await CheckAsync(copy, board);
        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = inbox }, HttpStatusCode.OK);
        await CheckAsync(card, other);
        var far = (await team.Member.PostAsync($"/cards/{copy}/copies", new { listId = inbox })).GetProperty("id").GetInt64();
        await CheckAsync(far, other);
    }
}
