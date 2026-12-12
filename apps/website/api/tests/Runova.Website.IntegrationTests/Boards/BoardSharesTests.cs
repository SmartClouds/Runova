using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Website.IntegrationTests.Infrastructure;
using Runova.Website.IntegrationTests.Media;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>The read-only link (E140): who turns it on, and what a stranger who has it sees.</summary>
public sealed class BoardSharesTests(PostgresFixture postgres) : IAsyncLifetime
{
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "runova-board-shares-tests", Guid.NewGuid().ToString("N"));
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

    private static async Task<string> ShareAsync(BoardPerson person, long board)
    {
        var share = await ApiClient.ReadJsonAsync(await person.SendAsync(HttpMethod.Put, $"/boards/{board}/shares/current"), HttpStatusCode.OK);
        var url = new Uri(share.GetProperty("url").GetString()!);
        Assert.StartsWith("/b/", url.AbsolutePath, StringComparison.Ordinal);
        return url.AbsolutePath["/b/".Length..];
    }

    private async Task<HttpResponseMessage> StrangerAsync(string path, string? etag = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, TestBoards.Api + path);
        if (etag is not null)
        {
            request.Headers.TryAddWithoutValidation("If-None-Match", etag);
        }

        return await _factory.CreateClient().SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static async Task<HttpResponseMessage> UploadAsync(BoardPerson person, HttpMethod method, string path, byte[] bytes, string name)
    {
        var request = new HttpRequestMessage(method, TestBoards.Api + path) { Content = new MultipartFormDataContent { { new ByteArrayContent(bytes), "file", name } } };
        request.Headers.Add(ApiClient.AntiforgeryHeader, person.Client.AntiforgeryToken);
        return await person.Client.Http.SendAsync(request, TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task A_stranger_reads_the_work_and_never_the_people()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var me = team.Member;
        var id = await TestBoards.BoardAsync(me, team.Id, "private", "Roadmap", "Next", "Old");
        var board = await me.ReadAsync($"/boards/{id}");
        var lists = board.GetProperty("lists").EnumerateArray().Select(l => l.GetProperty("id").GetInt64()).ToList();
        var card = await TestBoards.CardAsync(me, lists[0], "Dark mode");
        await me.PatchAsync($"/cards/{card}", new { description = "For **everyone**" }, "*");
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{me.Id}");
        await me.PostAsync($"/cards/{card}/comments", new { text = "Not for strangers" });
        var checklist = (await me.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        var item = (await me.PostAsync($"/checklists/{checklist}/items", new { text = "Colors" })).GetProperty("id").GetInt64();
        await me.PatchAsync($"/checklist-items/{item}", new { assigneeId = me.Id, completed = true });
        await me.PostAsync($"/cards/{card}/links", new { url = "https://example.com/spec", name = "Spec" });
        var picture = (await ApiClient.ReadJsonAsync(await UploadAsync(me, HttpMethod.Post, $"/cards/{card}/files", MediaUploadTests.Png(900, 600), "shot.png"), HttpStatusCode.Created)).GetProperty("id").GetInt64();
        var secret = (await ApiClient.ReadJsonAsync(await UploadAsync(me, HttpMethod.Post, $"/cards/{card}/files", "numbers"u8.ToArray(), "salaries.txt"), HttpStatusCode.Created)).GetProperty("id").GetInt64();
        var template = await TestBoards.CardAsync(me, lists[0], "Template");
        await me.PatchAsync($"/cards/{template}", new { isTemplate = true });
        var archived = await TestBoards.CardAsync(me, lists[0], "Archived");
        await me.PatchAsync($"/cards/{archived}", new { archived = true });
        var hidden = await TestBoards.CardAsync(me, lists[1], "On an archived list");
        await me.PatchAsync($"/board-lists/{lists[1]}", new { archived = true });

        var token = await ShareAsync(me, id);
        var answer = await StrangerAsync($"/shared-boards/{token}");

        var shared = await ApiClient.ReadJsonAsync(answer, HttpStatusCode.OK);
        Assert.Equal("noindex, nofollow", answer.Headers.GetValues("X-Robots-Tag").Single());
        Assert.Equal("Roadmap", shared.GetProperty("name").GetString());
        Assert.Equal(["Next"], TestBoards.Names(shared.GetProperty("lists")));
        Assert.Equal("Dark mode", Assert.Single(shared.GetProperty("cards").EnumerateArray()).GetProperty("title").GetString());
        var detail = await ApiClient.ReadJsonAsync(await StrangerAsync($"/shared-boards/{token}/cards/{card}"), HttpStatusCode.OK);
        Assert.Equal("For **everyone**", detail.GetProperty("description").GetString());
        Assert.True(detail.GetProperty("checklists")[0].GetProperty("items")[0].GetProperty("completed").GetBoolean());
        Assert.Equal("shot.png", Assert.Single(detail.GetProperty("pictures").EnumerateArray()).GetProperty("name").GetString());
        Assert.Equal("https://example.com/spec", Assert.Single(detail.GetProperty("links").EnumerateArray()).GetProperty("url").GetString());
        foreach (var json in new[] { shared.GetRawText(), detail.GetRawText() })
        {
            foreach (var leak in new[] { "Mia", "member", "comment", "salaries", "Not for strangers", "createdBy", "assignee", "@" })
            {
                Assert.DoesNotContain(leak, json, StringComparison.OrdinalIgnoreCase);
            }
        }

        Assert.Equal("image/webp", (await StrangerAsync($"/shared-boards/{token}/previews/{picture}")).Content.Headers.ContentType?.MediaType);
        foreach (var path in new[] { $"cards/{template}", $"cards/{archived}", $"cards/{hidden}", $"previews/{secret}", "backgrounds/current" })
        {
            await ProblemAssert.IsAsync(await StrangerAsync($"/shared-boards/{token}/{path}"), HttpStatusCode.NotFound);
        }

        // The link opens this board for reading, and nothing else.
        Assert.Equal(HttpStatusCode.Unauthorized, (await StrangerAsync($"/boards/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await StrangerAsync($"/card-attachments/{picture}/downloads")).StatusCode);
    }

    [Fact]
    public async Task A_link_shows_one_board_and_no_card_of_another()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var shared = await TestBoards.BoardAsync(team.Member, team.Id, lists: ["To do"]);
        var other = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Secret");
        var card = await TestBoards.CardAsync(team.Member, await TestBoards.ListAsync(team.Member, other));
        var picture = (await ApiClient.ReadJsonAsync(await UploadAsync(team.Member, HttpMethod.Post, $"/cards/{card}/files", MediaUploadTests.Png(90, 60), "x.png"), HttpStatusCode.Created)).GetProperty("id").GetInt64();
        var token = await ShareAsync(team.Owner, shared);

        await ProblemAssert.IsAsync(await StrangerAsync($"/shared-boards/{token}/cards/{card}"), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await StrangerAsync($"/shared-boards/{token}/previews/{picture}"), HttpStatusCode.NotFound);
        foreach (var guess in new[] { "x", new string('A', 43), Uri.EscapeDataString("' OR '1'='1"), token.ToUpperInvariant() })
        {
            await ProblemAssert.IsAsync(await StrangerAsync($"/shared-boards/{guess}"), HttpStatusCode.NotFound);
        }
    }

    [Fact]
    public async Task A_shared_background_is_there_and_an_unchanged_board_is_not_sent_again()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var id = await TestBoards.BoardAsync(team.Member, team.Id, lists: ["To do"]);
        await UploadAsync(team.Member, HttpMethod.Put, $"/boards/{id}/backgrounds/current", MediaUploadTests.Png(800, 600), "sea.png");
        var token = await ShareAsync(team.Member, id);

        var first = await StrangerAsync($"/shared-boards/{token}");
        Assert.True((await ApiClient.ReadJsonAsync(first, HttpStatusCode.OK)).GetProperty("hasPicture").GetBoolean());
        Assert.Equal(HttpStatusCode.OK, (await StrangerAsync($"/shared-boards/{token}/backgrounds/current")).StatusCode);
        var etag = first.Headers.ETag!.ToString();
        Assert.Equal(HttpStatusCode.NotModified, (await StrangerAsync($"/shared-boards/{token}", etag)).StatusCode);

        await TestBoards.ListAsync(team.Member, id, "New");

        Assert.Equal(HttpStatusCode.OK, (await StrangerAsync($"/shared-boards/{token}", etag)).StatusCode);
    }

    [Fact]
    public async Task Only_board_admins_turn_it_on_and_it_stops_working_at_once()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var id = await TestBoards.BoardAsync(team.Owner, team.Id);
        foreach (var method in new[] { HttpMethod.Get, HttpMethod.Put, HttpMethod.Delete })
        {
            await ProblemAssert.IsAsync(await team.Member.SendAsync(method, $"/boards/{id}/shares/current"), HttpStatusCode.Forbidden);
            await ProblemAssert.IsAsync(await team.Outsider.SendAsync(method, $"/boards/{id}/shares/current"), HttpStatusCode.NotFound);
        }

        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Get, $"/boards/{id}/shares/current"), HttpStatusCode.NotFound);
        var token = await ShareAsync(team.Admin, id);
        Assert.Equal(token, await ShareAsync(team.Owner, id));
        Assert.EndsWith(token, (await team.Owner.ReadAsync($"/boards/{id}/shares/current")).GetProperty("url").GetString(), StringComparison.Ordinal);
        Assert.True((await team.Viewer.ReadAsync($"/boards/{id}")).GetProperty("board").GetProperty("shared").GetBoolean());

        // The database alone does not give the link away.
        var row = await TestBoards.InDatabaseAsync(_factory, db => db.BoardShares.AsNoTracking().SingleAsync(s => s.BoardId == id, TestContext.Current.CancellationToken));
        Assert.DoesNotContain(token, row.ProtectedToken, StringComparison.Ordinal);

        // Closing takes it off the web too, and a closed board's link can still be turned off.
        await team.Owner.PatchAsync($"/boards/{id}", new { closed = true });
        await ProblemAssert.IsAsync(await StrangerAsync($"/shared-boards/{token}"), HttpStatusCode.NotFound);
        await team.Owner.PatchAsync($"/boards/{id}", new { closed = false });
        Assert.Equal(HttpStatusCode.OK, (await StrangerAsync($"/shared-boards/{token}")).StatusCode);

        await team.Owner.DoAsync(HttpMethod.Delete, $"/boards/{id}/shares/current");
        await team.Owner.DoAsync(HttpMethod.Delete, $"/boards/{id}/shares/current");
        await ProblemAssert.IsAsync(await StrangerAsync($"/shared-boards/{token}"), HttpStatusCode.NotFound);
        Assert.NotEqual(token, await ShareAsync(team.Owner, id));
    }

    [Fact]
    public async Task A_private_boards_name_stays_out_of_the_teams_activity()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var id = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Reorganisation");
        await ShareAsync(team.Member, id);
        await team.Member.DoAsync(HttpMethod.Delete, $"/boards/{id}/shares/current");

        var rows = await TestBoards.InDatabaseAsync(_factory, db => db.AccountActivities.AsNoTracking()
            .Where(a => a.TeamId == team.Id && a.Action.StartsWith("board-")).Select(a => new { a.Action, a.Details }).ToListAsync(TestContext.Current.CancellationToken));

        Assert.Equal(["board-created", "board-shared", "board-unshared"], rows.Select(r => r.Action).Order(StringComparer.Ordinal));
        Assert.DoesNotContain("Reorganisation", JsonSerializer.Serialize(rows), StringComparison.Ordinal);
    }
}
