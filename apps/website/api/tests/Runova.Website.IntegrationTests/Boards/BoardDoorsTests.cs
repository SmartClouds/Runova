using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>
/// Every way into a board, tried by those it is closed to (E146). The routes come from the app
/// itself, so a new one is tried here without anyone thinking of it.
/// </summary>
public sealed partial class BoardDoorsTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    /// <summary>What anyone who can read a board may do to it: these are about themselves, not about the board.</summary>
    private static readonly string[] _personal = ["stars/current", "watches/current", "visits"];

    private sealed record Door(string Method, string Path, object? Body, bool File)
    {
        public bool Reads => Method == "GET";

        public bool Personal => _personal.Any(p => Path.EndsWith(p, StringComparison.Ordinal));
    }

    /// <summary>A board with one of everything on it, and every route that leads to a part of it.</summary>
    private async Task<(long Board, Door[] Doors)> HouseAsync(BoardTeam team, string visibility)
    {
        var me = team.Member;
        var board = await TestBoards.BoardAsync(me, team.Id, visibility, "Launch", "To do", "Done");
        var read = await me.ReadAsync($"/boards/{board}");
        long At(string rows, int i) => read.GetProperty(rows)[i].GetProperty("id").GetInt64();
        var (list, done, label) = (At("lists", 0), At("lists", 1), At("labels", 0));
        var card = await TestBoards.CardAsync(me, list);
        var other = await TestBoards.CardAsync(me, list, "Another");
        async Task<long> MadeAsync(string path, object body) => (await me.PostAsync(path, body)).GetProperty("id").GetInt64();
        var field = await MadeAsync($"/boards/{board}/fields", new { name = "Hours", type = "number" });
        object[] actions = [new { type = "complete" }];
        object[] conditions = [];
        var rule = await MadeAsync($"/boards/{board}/rules", new { name = "Finish", trigger = new { type = "card-button" }, conditions, actions });
        var checklist = await MadeAsync($"/cards/{card}/checklists", new { name = "Steps" });
        var item = await MadeAsync($"/checklists/{checklist}/items", new { text = "First" });
        var comment = await MadeAsync($"/cards/{card}/comments", new { text = "Hello" });
        var link = await MadeAsync($"/cards/{card}/links", new { url = "https://example.com/brief" });

        var ids = new Dictionary<string, long>
        {
            ["boards"] = board,
            ["board-lists"] = list,
            ["board-labels"] = label,
            ["board-fields"] = field,
            ["board-rules"] = rule,
            ["cards"] = card,
            ["card-comments"] = comment,
            ["card-attachments"] = link,
            ["checklists"] = checklist,
            ["checklist-items"] = item,
            ["userId"] = team.Admin.Id,
            ["labelId"] = label,
            ["fieldId"] = field,
            ["otherId"] = other,
        };
        // A body that would do if the door were open, so the answer is about who asks and not about what.
        var bodies = new Dictionary<string, object>
        {
            ["PATCH boards"] = new { name = "Mine now" },
            ["POST boards/copies"] = new { name = "A copy", teamId = team.Id },
            ["POST boards/lists"] = new { name = "New" },
            ["POST boards/labels"] = new { name = "New", color = "red" },
            ["POST boards/fields"] = new { name = "New", type = "text" },
            ["POST boards/rules"] = new { name = "New", trigger = new { type = "card-button" }, conditions, actions },
            ["PUT boards/members"] = new { role = "admin" },
            ["PATCH board-lists"] = new { name = "Mine now" },
            ["POST board-lists/cards"] = new { title = "New" },
            ["POST board-lists/copies"] = new { name = "A copy" },
            ["POST board-lists/moves"] = new { boardId = board, afterId = done },
            ["POST board-lists/sorts"] = new { by = "title" },
            ["POST board-lists/card-moves"] = new { toListId = done },
            ["PATCH board-labels"] = new { name = "Mine now" },
            ["PATCH board-fields"] = new { name = "Mine now" },
            ["POST board-fields/moves"] = new { afterId = (long?)null },
            ["PATCH board-rules"] = new { enabled = false },
            ["POST board-rules/runs"] = new { cardId = card },
            ["PATCH cards"] = new { title = "Mine now" },
            ["POST cards/moves"] = new { listId = done },
            ["POST cards/copies"] = new { title = "A copy", listId = done },
            ["POST cards/checklists"] = new { name = "New" },
            ["POST cards/comments"] = new { text = "New" },
            ["POST cards/links"] = new { url = "https://example.com" },
            ["PUT cards/fields"] = new { value = "3" },
            ["PUT cards/relations"] = new { kind = "relates" },
            ["PATCH checklists"] = new { name = "Mine now" },
            ["POST checklists/items"] = new { text = "New" },
            ["POST checklists/moves"] = new { afterId = (long?)null },
            ["PATCH checklist-items"] = new { text = "Mine now" },
            ["POST checklist-items/moves"] = new { afterId = (long?)null },
            ["PATCH card-comments"] = new { text = "Mine now" },
            ["PATCH card-attachments"] = new { name = "Mine now" },
        };

        var doors = _factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .SelectMany(e => (e.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? []).Select(method => (method, path: e.RoutePattern.RawText!)))
            .Select(e => (e.method, route: Route().Match(e.path)))
            .Where(e => e.route.Success && ids.ContainsKey(e.route.Groups["what"].Value))
            .Select(e =>
            {
                var (what, rest) = (e.route.Groups["what"].Value, e.route.Groups["rest"].Value);
                var path = Hole().Replace(rest, hole => ids.TryGetValue(hole.Groups["name"].Value, out var id)
                    ? TestBoards.Text(id)
                    : hole.Groups["name"].Value switch { "format" => "json", "name" => "heart", var name => throw new InvalidOperationException($"What to put for {name} in {rest}?") });
                var part = rest.Split('/', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
                var file = (e.method, what, part) is ("POST", "cards", "files") or ("PUT", "boards", "backgrounds");
                return new Door(e.method, $"/{what}/{ids[what]}{path}", bodies.GetValueOrDefault($"{e.method} {what}{(part is null ? "" : "/" + part)}"), file);
            })
            .OrderBy(d => d.Path, StringComparer.Ordinal).ThenBy(d => d.Method, StringComparer.Ordinal)
            .ToArray();
        Assert.True(doors.Length > 70, $"Only {doors.Length} routes were found.");
        return (board, doors);
    }

    private static async Task<HttpResponseMessage> KnockAsync(BoardPerson person, Door door)
    {
        if (!door.File)
        {
            return await person.SendAsync(new HttpMethod(door.Method), door.Path, door.Body);
        }

        using var request = new HttpRequestMessage(new HttpMethod(door.Method), TestBoards.Api + door.Path)
        {
            Content = new MultipartFormDataContent { { new ByteArrayContent("hello"u8.ToArray()), "file", "note.txt" } },
        };
        request.Headers.Add(ApiClient.AntiforgeryHeader, person.Client.AntiforgeryToken);
        return await person.Client.Http.SendAsync(request, TestContext.Current.CancellationToken);
    }

    /// <summary>Tries every door, and names those that answered anything but what was expected.</summary>
    private static async Task ExpectAsync(BoardPerson person, IEnumerable<Door> doors, HttpStatusCode expected)
    {
        var wrong = new List<string>();
        foreach (var door in doors)
        {
            using var response = await KnockAsync(person, door);
            if (response.StatusCode != expected)
            {
                wrong.Add($"{door.Method} {door.Path}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken)}");
            }
        }

        Assert.True(wrong.Count == 0, string.Join("\n", wrong));
    }

    private static async Task<JsonElement> StateAsync(BoardPerson person, long board) => await person.ReadAsync($"/boards/{board}");

    [Fact]
    public async Task A_private_board_is_not_there_for_anyone_who_is_not_on_it()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var (board, doors) = await HouseAsync(team, "private");
        var before = await StateAsync(team.Member, board);

        await ExpectAsync(team.Outsider, doors, HttpStatusCode.NotFound);
        await ExpectAsync(team.Viewer, doors, HttpStatusCode.NotFound);

        Assert.Equal(before.GetRawText(), (await StateAsync(team.Member, board)).GetRawText());
    }

    [Fact]
    public async Task Who_may_only_read_a_board_can_change_nothing_on_it()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var (board, doors) = await HouseAsync(team, "team");
        var before = await StateAsync(team.Member, board);

        var writes = doors.Where(d => !d.Reads && !d.Personal).ToArray();
        await ExpectAsync(team.Viewer, writes, HttpStatusCode.Forbidden);

        Assert.Equal(before.GetRawText(), (await StateAsync(team.Member, board)).GetRawText());
    }

    [GeneratedRegex(@"^/api/v1/(?<what>[a-z-]+)/\{id:long\}(?<rest>.*)$")]
    private static partial Regex Route();

    [GeneratedRegex(@"\{(?<name>\w+)(:\w+)?\}")]
    private static partial Regex Hole();
}
