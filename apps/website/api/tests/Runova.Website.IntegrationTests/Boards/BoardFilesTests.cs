using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Website.Api.Boards;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Boards;
using Runova.Website.IntegrationTests.Infrastructure;
using Runova.Website.IntegrationTests.Media;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class BoardFilesTests(PostgresFixture postgres) : IAsyncLifetime
{
    private readonly FakeTimeProvider _time = new(DateTimeOffset.UtcNow);
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "runova-board-files-tests", Guid.NewGuid().ToString("N"));
    private WebsiteApiFactory _factory = null!;

    // A database of its own: the cleanup job looks at every file there is.
    public async ValueTask InitializeAsync() =>
        _factory = new(await postgres.CreateDatabaseAsync(), time: _time, settings: new Dictionary<string, string> { ["Website:BoardFilesPath"] = _folder });

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        if (Directory.Exists(_folder))
        {
            Directory.Delete(_folder, recursive: true);
        }

        return ValueTask.CompletedTask;
    }

    private async Task<(BoardTeam Team, long Board, long Card)> CardAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);
        return (team, board, await TestBoards.CardAsync(team.Member, await TestBoards.ListAsync(team.Member, board)));
    }

    private static async Task<HttpResponseMessage> UploadAsync(
        BoardPerson person, string path, byte[] bytes, string name, string type = "application/octet-stream", HttpMethod? method = null, string part = "file")
    {
        var file = new ByteArrayContent(bytes);
        file.Headers.ContentType = new MediaTypeHeaderValue(type);
        var request = new HttpRequestMessage(method ?? HttpMethod.Post, TestBoards.Api + path) { Content = new MultipartFormDataContent { { file, part, name } } };
        request.Headers.Add(ApiClient.AntiforgeryHeader, person.Client.AntiforgeryToken);
        return await person.Client.Http.SendAsync(request, TestContext.Current.CancellationToken);
    }

    private static Task<HttpResponseMessage> DownloadAsync(BoardPerson person, long file, string what = "downloads") =>
        person.SendAsync(HttpMethod.Get, $"/card-attachments/{file}/{what}");

    private string[] Stored() => Directory.Exists(_folder) ? Directory.GetFiles(_folder, "*", SearchOption.AllDirectories) : [];

    private async Task PurgeAsync()
    {
        using var scope = _factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<BoardFilesPurgeJob>().RunAsync(TestContext.Current.CancellationToken);
    }

    [Fact]
    public async Task A_file_comes_back_as_it_was_to_people_who_can_read_the_board_only()
    {
        var (team, board, card) = await CardAsync();
        var bytes = Encoding.UTF8.GetBytes("Quarterly numbers");

        var made = await ApiClient.ReadJsonAsync(await UploadAsync(team.Member, $"/cards/{card}/files", bytes, "Q4 report.txt", "text/plain"), HttpStatusCode.Created);

        var id = made.GetProperty("id").GetInt64();
        Assert.Equal("Q4 report.txt", made.GetProperty("name").GetString());
        Assert.Equal(bytes.Length, made.GetProperty("size").GetInt64());
        Assert.DoesNotContain("path", made.EnumerateObject().Select(p => p.Name), StringComparer.OrdinalIgnoreCase);
        var download = await DownloadAsync(team.Viewer, id);
        Assert.Equal(bytes, await download.Content.ReadAsByteArrayAsync(TestContext.Current.CancellationToken));
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition?.DispositionType);
        Assert.Equal("Q4 report.txt", download.Content.Headers.ContentDisposition?.FileNameStar);
        Assert.Equal("nosniff", download.Headers.GetValues("X-Content-Type-Options").Single());
        await ProblemAssert.IsAsync(await DownloadAsync(team.Outsider, id), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await DownloadAsync(team.Viewer, id, "previews"), HttpStatusCode.NotFound);
        Assert.Equal(1, TestBoards.ById((await team.Viewer.ReadAsync($"/boards/{board}")).GetProperty("cards"), card).GetProperty("attachments").GetInt32());
        Assert.DoesNotContain("report", Path.GetFileName(Assert.Single(Stored())), StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("page.html", "text/html", "<script>alert(document.domain)</script>")]
    [InlineData("picture.svg", "image/svg+xml", "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>")]
    [InlineData("../../../evil.html", "text/html", "<b>x</b>")]
    public async Task A_file_that_could_run_is_only_ever_downloaded(string name, string type, string content)
    {
        var (team, _, card) = await CardAsync();

        var made = await ApiClient.ReadJsonAsync(await UploadAsync(team.Member, $"/cards/{card}/files", Encoding.UTF8.GetBytes(content), name, type), HttpStatusCode.Created);

        var download = await DownloadAsync(team.Member, made.GetProperty("id").GetInt64());
        Assert.Equal("application/octet-stream", download.Content.Headers.ContentType?.MediaType);
        Assert.Equal("attachment", download.Content.Headers.ContentDisposition?.DispositionType);
        Assert.Equal(JsonValueKind.Null, made.GetProperty("previewWidth").ValueKind);
        Assert.All(Stored(), f => Assert.StartsWith(_folder, Path.GetFullPath(f), StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_picture_gets_a_small_preview_and_can_be_the_cover()
    {
        var (team, _, card) = await CardAsync();
        var made = await ApiClient.ReadJsonAsync(await UploadAsync(team.Member, $"/cards/{card}/files", MediaUploadTests.Png(3000, 1500), "wide.png", "image/png"), HttpStatusCode.Created);
        var id = made.GetProperty("id").GetInt64();

        var preview = await DownloadAsync(team.Viewer, id, "previews");
        var covered = await team.Member.PatchAsync($"/cards/{card}", new { coverFileId = id });

        Assert.Equal((1200, 600), (made.GetProperty("previewWidth").GetInt32(), made.GetProperty("previewHeight").GetInt32()));
        Assert.Equal("image/webp", preview.Content.Headers.ContentType?.MediaType);
        Assert.Equal(id, covered.GetProperty("card").GetProperty("coverFileId").GetInt64());
        var text = (await ApiClient.ReadJsonAsync(await UploadAsync(team.Member, $"/cards/{card}/files", [1, 2, 3], "x.bin"), HttpStatusCode.Created)).GetProperty("id").GetInt64();
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Patch, $"/cards/{card}", new { coverFileId = text }), HttpStatusCode.BadRequest);

        await team.Member.DoAsync(HttpMethod.Delete, $"/card-attachments/{id}");
        Assert.Equal(JsonValueKind.Null, (await team.Member.ReadAsync($"/cards/{card}")).GetProperty("card").GetProperty("coverFileId").ValueKind);
    }

    [Fact]
    public async Task A_picture_goes_along_to_a_board_fewer_people_can_read()
    {
        var (team, _, card) = await CardAsync();
        var picture = (await ApiClient.ReadJsonAsync(await UploadAsync(team.Member, $"/cards/{card}/files", MediaUploadTests.Png(20, 10), "a.png", "image/png"), HttpStatusCode.Created)).GetProperty("id").GetInt64();
        await team.Member.PatchAsync($"/cards/{card}", new { coverFileId = picture });
        var secret = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Secret", "To do");
        var list = (await team.Member.ReadAsync($"/boards/{secret}")).GetProperty("lists")[0].GetProperty("id").GetInt64();

        var copy = await team.Member.PostAsync($"/cards/{card}/copies", new { listId = list });
        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = list }, HttpStatusCode.OK);

        var copied = (await team.Member.ReadAsync($"/cards/{copy.GetProperty("id").GetInt64()}")).GetProperty("attachments")[0].GetProperty("id").GetInt64();
        Assert.NotEqual(picture, copied);
        Assert.Equal(copied, copy.GetProperty("coverFileId").GetInt64());
        Assert.Equal(picture, (await team.Member.ReadAsync($"/cards/{card}")).GetProperty("card").GetProperty("coverFileId").GetInt64());
        foreach (var id in new[] { picture, copied })
        {
            Assert.Equal(HttpStatusCode.OK, (await DownloadAsync(team.Member, id, "previews")).StatusCode);
            await ProblemAssert.IsAsync(await DownloadAsync(team.Admin, id), HttpStatusCode.NotFound);
            await ProblemAssert.IsAsync(await DownloadAsync(team.Admin, id, "previews"), HttpStatusCode.NotFound);
        }
    }

    [Fact]
    public async Task A_team_runs_out_of_room_before_the_server_does()
    {
        var (team, board, card) = await CardAsync();
        await TestBoards.InDatabaseAsync(_factory, async db =>
        {
            db.BoardAttachments.Add(new BoardAttachment { BoardId = board, Name = "Most of it", Size = BoardFiles.MaxTeamBytes - 2, CreatedAt = _time.GetUtcNow() });
            return await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        });

        await ProblemAssert.IsAsync(await UploadAsync(team.Member, $"/cards/{card}/files", [1, 2, 3], "x.bin"), HttpStatusCode.Conflict);

        Assert.Empty(Stored());
        Assert.Equal(HttpStatusCode.Created, (await UploadAsync(team.Member, $"/cards/{card}/files", [1, 2], "x.bin")).StatusCode);
    }

    [Fact]
    public async Task Too_big_and_missing_files_are_refused()
    {
        var (team, _, card) = await CardAsync();

        var big = await UploadAsync(team.Member, $"/cards/{card}/files", new byte[(25 * 1024 * 1024) + 1], "big.bin");
        var none = await UploadAsync(team.Member, $"/cards/{card}/files", [1], "x.bin", part: "other");

        await ProblemAssert.IsAsync(big, HttpStatusCode.RequestEntityTooLarge, "payload-too-large");
        Assert.True((await ProblemAssert.IsAsync(none, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty("file", out _));
        Assert.Equal(HttpStatusCode.UnsupportedMediaType, (await team.Member.SendAsync(HttpMethod.Post, $"/cards/{card}/files", new { file = "x" })).StatusCode);
        await ProblemAssert.IsAsync(await UploadAsync(team.Member, $"/cards/{card}/files", [], "empty.bin"), HttpStatusCode.BadRequest);
        await ProblemAssert.IsAsync(await UploadAsync(team.Viewer, $"/cards/{card}/files", [1], "x.bin"), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await UploadAsync(team.Outsider, $"/cards/{card}/files", [1], "x.bin"), HttpStatusCode.NotFound);
        Assert.Empty(Stored());
    }

    [Fact]
    public async Task A_link_is_a_web_address_with_a_name()
    {
        var (team, _, card) = await CardAsync();

        var named = await team.Member.PostAsync($"/cards/{card}/links", new { url = "example.com/brief", name = "Brief" });
        var plain = await team.Member.PostAsync($"/cards/{card}/links", new { url = "https://example.com/x" });

        Assert.Equal("https://example.com/brief", named.GetProperty("url").GetString());
        Assert.Equal("example.com/x", plain.GetProperty("name").GetString());
        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/cards/{card}/links", new { url = "javascript:alert(1)" }), HttpStatusCode.BadRequest);
        await ProblemAssert.IsAsync(await DownloadAsync(team.Member, named.GetProperty("id").GetInt64()), HttpStatusCode.NotFound);
        var renamed = await team.Member.PatchAsync($"/card-attachments/{named.GetProperty("id").GetInt64()}", new { name = "The brief" });
        Assert.Equal("The brief", renamed.GetProperty("name").GetString());
    }

    [Fact]
    public async Task A_board_has_a_picture_behind_it()
    {
        var (team, board, _) = await CardAsync();

        var set = await ApiClient.ReadJsonAsync(
            await UploadAsync(team.Owner, $"/boards/{board}/backgrounds/current", MediaUploadTests.Png(3000, 2000), "sea.png", "image/png", HttpMethod.Put), HttpStatusCode.OK);

        Assert.Equal(JsonValueKind.Number, set.GetProperty("backgroundFileId").ValueKind);
        var picture = await team.Viewer.SendAsync(HttpMethod.Get, $"/boards/{board}/backgrounds/current");
        Assert.Equal("image/webp", picture.Content.Headers.ContentType?.MediaType);
        await ProblemAssert.IsAsync(await team.Outsider.SendAsync(HttpMethod.Get, $"/boards/{board}/backgrounds/current"), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await UploadAsync(team.Member, $"/boards/{board}/backgrounds/current", MediaUploadTests.Png(4, 4), "a.png", "image/png", HttpMethod.Put), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await UploadAsync(team.Owner, $"/boards/{board}/backgrounds/current", [1, 2], "a.png", "image/png", HttpMethod.Put), HttpStatusCode.BadRequest);

        await team.Owner.DoAsync(HttpMethod.Delete, $"/boards/{board}/backgrounds/current");
        await ProblemAssert.IsAsync(await team.Viewer.SendAsync(HttpMethod.Get, $"/boards/{board}/backgrounds/current"), HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task A_file_stays_while_a_card_has_it_and_is_removed_after_the_last()
    {
        var (team, _, card) = await CardAsync();
        await UploadAsync(team.Member, $"/cards/{card}/files", [1, 2, 3], "x.bin");
        var copy = (await team.Member.PostAsync($"/cards/{card}/copies", new { })).GetProperty("id").GetInt64();
        var copied = (await team.Member.ReadAsync($"/cards/{copy}")).GetProperty("attachments")[0].GetProperty("id").GetInt64();

        await team.Member.PatchAsync($"/cards/{card}", new { archived = true });
        await team.Member.DoAsync(HttpMethod.Delete, $"/cards/{card}");
        File.SetLastWriteTimeUtc(Assert.Single(Stored()), _time.GetUtcNow().UtcDateTime.AddDays(-2));
        await PurgeAsync();

        Assert.Equal(HttpStatusCode.OK, (await DownloadAsync(team.Member, copied)).StatusCode);
        await team.Member.DoAsync(HttpMethod.Delete, $"/card-attachments/{copied}");
        await PurgeAsync();
        Assert.Empty(Stored());
    }

    [Fact]
    public async Task A_file_just_written_is_not_removed_before_its_row_is_there()
    {
        Directory.CreateDirectory(_folder);
        var fresh = Path.Combine(_folder, "fresh");
        await File.WriteAllTextAsync(fresh, "x", TestContext.Current.CancellationToken);
        File.SetLastWriteTimeUtc(fresh, _time.GetUtcNow().UtcDateTime);

        await PurgeAsync();

        Assert.True(File.Exists(fresh));
    }
}
