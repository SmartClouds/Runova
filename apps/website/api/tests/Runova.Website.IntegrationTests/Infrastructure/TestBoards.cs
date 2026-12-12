using System.Globalization;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Identity;

namespace Runova.Website.IntegrationTests.Infrastructure;

/// <summary>An account in a board test: who it is, and a client signed in as it.</summary>
internal sealed record BoardPerson(AppUser User, ApiClient Client)
{
    public long Id => User.Id;

    public async Task<JsonElement> ReadAsync(string path, HttpStatusCode status = HttpStatusCode.OK) =>
        await ApiClient.ReadJsonAsync(await Client.GetAsync(TestBoards.Api + path), status);

    public Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, object? body = null, string? ifMatch = null) =>
        Client.SendAsync(method, TestBoards.Api + path, body, ifMatch: ifMatch);

    public async Task<JsonElement> PostAsync(string path, object? body = null, HttpStatusCode status = HttpStatusCode.Created) =>
        await ApiClient.ReadJsonAsync(await SendAsync(HttpMethod.Post, path, body), status);

    public async Task<JsonElement> PatchAsync(string path, object body, string? ifMatch = null) =>
        await ApiClient.ReadJsonAsync(await SendAsync(HttpMethod.Patch, path, body, ifMatch), HttpStatusCode.OK);

    /// <summary>Sends and expects an empty 204.</summary>
    public async Task DoAsync(HttpMethod method, string path, object? body = null)
    {
        var response = await SendAsync(method, path, body);
        Assert.True(response.StatusCode == HttpStatusCode.NoContent, $"{method} {path}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken)}");
    }
}

/// <summary>A team with one person per role, put straight in the database, and one outside it.</summary>
internal sealed record BoardTeam(long Id, BoardPerson Owner, BoardPerson Admin, BoardPerson Member, BoardPerson Viewer, BoardPerson Outsider)
{
    public BoardPerson Of(string who) => who switch
    {
        "owner" => Owner,
        "admin" => Admin,
        "member" => Member,
        "viewer" => Viewer,
        _ => Outsider,
    };
}

internal static class TestBoards
{
    public const string Api = "/api/v1";

    public static async Task<BoardPerson> PersonAsync(WebsiteApiFactory factory, string name)
    {
        var user = await TestAccounts.CreateAsync(factory.Services, name);
        return new BoardPerson(user, await TestAccounts.SignedInClientAsync(factory, user));
    }

    public static async Task<BoardTeam> TeamAsync(WebsiteApiFactory factory, string name = "Platform")
    {
        var owner = await PersonAsync(factory, "Olive Owner");
        var admin = await PersonAsync(factory, "Adam Admin");
        var member = await PersonAsync(factory, "Mia Member");
        var viewer = await PersonAsync(factory, "Vic Viewer");
        var outsider = await PersonAsync(factory, "Otto Outside");
        var team = (await owner.PostAsync("/teams", new { name })).GetProperty("id").GetInt64();
        await AddAsync(factory, team, admin, TeamRoles.Admin);
        await AddAsync(factory, team, member, TeamRoles.Member);
        await AddAsync(factory, team, viewer, TeamRoles.Viewer);
        return new BoardTeam(team, owner, admin, member, viewer, outsider);
    }

    public static async Task AddAsync(WebsiteApiFactory factory, long teamId, BoardPerson person, string role) =>
        await InDatabaseAsync(factory, async db =>
        {
            db.TeamMembers.Add(new TeamMember { TeamId = teamId, UserId = person.Id, Role = role, JoinedAt = DateTimeOffset.UtcNow });
            return await db.SaveChangesAsync();
        });

    public static async Task<T> InDatabaseAsync<T>(WebsiteApiFactory factory, Func<AppDbContext, Task<T>> run)
    {
        using var scope = factory.Services.CreateScope();
        return await run(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    /// <summary>A board made by the person, and its id.</summary>
    public static async Task<long> BoardAsync(BoardPerson by, long teamId, string visibility = "team", string name = "Launch", params string[] lists) =>
        (await by.PostAsync("/boards", new { teamId, name, visibility, lists })).GetProperty("id").GetInt64();

    public static async Task<long> ListAsync(BoardPerson by, long boardId, string name = "To do") =>
        (await by.PostAsync($"/boards/{boardId}/lists", new { name })).GetProperty("id").GetInt64();

    public static async Task<long> CardAsync(BoardPerson by, long listId, string title = "Write it up") =>
        (await by.PostAsync($"/board-lists/{listId}/cards", new { title })).GetProperty("id").GetInt64();

    /// <summary>The names or titles of a board's open rows, in the order people see them.</summary>
    public static IReadOnlyList<string> Names(JsonElement rows, string property = "name") =>
        [.. rows.EnumerateArray().OrderBy(r => r.GetProperty("position").GetDouble()).Select(r => r.GetProperty(property).GetString()!)];

    public static IReadOnlyList<string> Titles(JsonElement board, long listId) =>
        [.. board.GetProperty("cards").EnumerateArray()
            .Where(c => c.GetProperty("listId").GetInt64() == listId)
            .OrderBy(c => c.GetProperty("position").GetDouble())
            .Select(c => c.GetProperty("title").GetString()!)];

    public static JsonElement ById(JsonElement rows, long id, string property = "id") =>
        rows.EnumerateArray().Single(r => r.GetProperty(property).GetInt64() == id);

    public static string Text(long id) => id.ToString(CultureInfo.InvariantCulture);
}
