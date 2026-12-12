using System.Net;
using System.Text.Json;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

public sealed class CardCommentsTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    private async Task<(BoardTeam Team, long Board, long Card)> CardAsync()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);
        return (team, board, await TestBoards.CardAsync(team.Member, await TestBoards.ListAsync(team.Member, board)));
    }

    [Fact]
    public async Task Comments_come_newest_first_with_who_wrote_them()
    {
        var (team, board, card) = await CardAsync();
        await team.Member.PostAsync($"/cards/{card}/comments", new { text = "First **one**" });
        await team.Admin.PostAsync($"/cards/{card}/comments", new { text = "Second\nline" });

        var page = await team.Viewer.ReadAsync($"/cards/{card}/comments");

        Assert.Equal(2, page.GetProperty("totalItems").GetInt32());
        Assert.Equal("Second\nline", page.GetProperty("items")[0].GetProperty("text").GetString());
        Assert.Equal("Adam Admin", page.GetProperty("items")[0].GetProperty("authorName").GetString());
        Assert.Equal(2, TestBoards.ById((await team.Viewer.ReadAsync($"/boards/{board}")).GetProperty("cards"), card).GetProperty("comments").GetInt32());
    }

    [Fact]
    public async Task Only_the_author_edits_and_the_author_or_a_board_admin_deletes()
    {
        var (team, _, card) = await CardAsync();
        var other = await TestBoards.PersonAsync(_factory, "Nia New");
        await TestBoards.AddAsync(_factory, team.Id, other, "member");
        var comment = (await team.Member.PostAsync($"/cards/{card}/comments", new { text = "Mine" })).GetProperty("id").GetInt64();

        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Patch, $"/card-comments/{comment}", new { text = "Theirs" }), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await other.SendAsync(HttpMethod.Delete, $"/card-comments/{comment}"), HttpStatusCode.Forbidden);
        var edited = await team.Member.PatchAsync($"/card-comments/{comment}", new { text = "Still mine" });
        Assert.Equal(JsonValueKind.String, edited.GetProperty("editedAt").ValueKind);
        await team.Admin.DoAsync(HttpMethod.Delete, $"/card-comments/{comment}");

        Assert.Equal(0, (await team.Member.ReadAsync($"/cards/{card}/comments")).GetProperty("totalItems").GetInt32());
    }

    [Fact]
    public async Task Reactions_votes_and_watching_count_once_per_person()
    {
        var (team, board, card) = await CardAsync();
        var comment = (await team.Member.PostAsync($"/cards/{card}/comments", new { text = "Ship it" })).GetProperty("id").GetInt64();

        for (var i = 0; i < 2; i++)
        {
            await team.Admin.DoAsync(HttpMethod.Put, $"/card-comments/{comment}/reactions/rocket");
            await team.Admin.DoAsync(HttpMethod.Put, $"/cards/{card}/votes/current");
            await team.Viewer.DoAsync(HttpMethod.Put, $"/cards/{card}/watches/current");
        }

        await team.Member.DoAsync(HttpMethod.Put, $"/card-comments/{comment}/reactions/rocket");
        var reaction = Assert.Single((await team.Viewer.ReadAsync($"/cards/{card}/comments")).GetProperty("items")[0].GetProperty("reactions").EnumerateArray());
        Assert.Equal("rocket", reaction.GetProperty("name").GetString());
        Assert.Equal(2, reaction.GetProperty("userIds").GetArrayLength());
        Assert.Equal(1, TestBoards.ById((await team.Viewer.ReadAsync($"/boards/{board}")).GetProperty("cards"), card).GetProperty("votes").GetInt32());
        Assert.True((await team.Viewer.ReadAsync($"/cards/{card}")).GetProperty("watching").GetBoolean());
        var mine = await team.Admin.ReadAsync($"/cards/{card}");
        Assert.False(mine.GetProperty("watching").GetBoolean());
        Assert.Equal([team.Admin.Id], mine.GetProperty("voterIds").EnumerateArray().Select(v => v.GetInt64()));

        await team.Admin.DoAsync(HttpMethod.Delete, $"/card-comments/{comment}/reactions/rocket");
        await team.Admin.DoAsync(HttpMethod.Delete, $"/cards/{card}/votes/current");
        Assert.Empty((await team.Admin.ReadAsync($"/cards/{card}")).GetProperty("voterIds").EnumerateArray());
        await ProblemAssert.IsAsync(await team.Admin.SendAsync(HttpMethod.Put, $"/card-comments/{comment}/reactions/skull"), HttpStatusCode.NotFound);
    }

    [Theory]
    [InlineData("viewer", HttpStatusCode.Forbidden)]
    [InlineData("outsider", HttpStatusCode.NotFound)]
    public async Task People_who_can_not_write_do_not_comment(string who, HttpStatusCode expected)
    {
        var (team, _, card) = await CardAsync();
        var comment = (await team.Member.PostAsync($"/cards/{card}/comments", new { text = "Hello" })).GetProperty("id").GetInt64();
        var person = team.Of(who);

        foreach (var (method, path, body) in new (HttpMethod, string, object?)[]
        {
            (HttpMethod.Post, $"/cards/{card}/comments", new { text = "x" }),
            (HttpMethod.Patch, $"/card-comments/{comment}", new { text = "x" }),
            (HttpMethod.Delete, $"/card-comments/{comment}", null),
            (HttpMethod.Put, $"/card-comments/{comment}/reactions/heart", null),
            (HttpMethod.Put, $"/cards/{card}/votes/current", null),
        })
        {
            await ProblemAssert.IsAsync(await person.SendAsync(method, path, body), expected);
        }

        Assert.Equal(who == "viewer" ? HttpStatusCode.OK : HttpStatusCode.NotFound, (await person.SendAsync(HttpMethod.Get, $"/cards/{card}/comments")).StatusCode);
        Assert.Equal(who == "viewer" ? HttpStatusCode.NoContent : HttpStatusCode.NotFound, (await person.SendAsync(HttpMethod.Put, $"/cards/{card}/watches/current")).StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   \n ")]
    public async Task An_empty_comment_is_refused(string text)
    {
        var (team, _, card) = await CardAsync();

        var problem = await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Post, $"/cards/{card}/comments", new { text }), HttpStatusCode.BadRequest);

        Assert.True(problem.GetProperty("errors").TryGetProperty("text", out _));
    }
}
