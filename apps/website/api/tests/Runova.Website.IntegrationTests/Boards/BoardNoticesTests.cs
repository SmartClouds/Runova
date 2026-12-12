using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Website.Api.Boards;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>Who hears what about a card, and when: notices, reminders, repeats and emails.</summary>
public sealed class BoardNoticesTests(PostgresFixture postgres) : IAsyncLifetime
{
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 12, 15, 5, 0, 0, TimeSpan.Zero));
    private WebsiteApiFactory _factory = null!;

    // A database of its own: the jobs look at every card there is, by this test's clock.
    public async ValueTask InitializeAsync() => _factory = new(await postgres.CreateDatabaseAsync(), time: _time);

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    private async Task<(BoardTeam Team, long Board, long List, long Card)> CardAsync(string visibility = "team")
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id, visibility, "Launch", "To do", "Doing");
        var list = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("lists")[0].GetProperty("id").GetInt64();
        return (team, board, list, await TestBoards.CardAsync(team.Member, list));
    }

    private static async Task<string[]> HeardAsync(BoardPerson person) =>
        [.. (await person.ReadAsync("/notifications")).GetProperty("items").EnumerateArray()
            .Where(n => n.GetProperty("kind").GetString()!.StartsWith("board-", StringComparison.Ordinal))
            .Select(n => n.GetProperty("title").GetString()!)];

    private async Task RunAsync<TJob>(Func<TJob, Task> run)
        where TJob : notnull
    {
        using var scope = _factory.Services.CreateScope();
        await run(scope.ServiceProvider.GetRequiredService<TJob>());
    }

    private Task RemindAsync() => RunAsync<CardReminderJob>(j => j.RunAsync(TestContext.Current.CancellationToken));

    private Task EmailAsync() => RunAsync<BoardEmailJob>(j => j.RunAsync(TestContext.Current.CancellationToken));

    [Fact]
    public async Task Someone_put_on_a_card_hears_it_and_the_one_who_did_it_does_not()
    {
        var (team, _, _, card) = await CardAsync();

        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Admin.Id}");
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Member.Id}");

        Assert.Equal(["Mia Member put you on Write it up"], await HeardAsync(team.Admin));
        Assert.Empty(await HeardAsync(team.Member));
        var notice = (await team.Admin.ReadAsync("/notifications")).GetProperty("items")[0];
        Assert.Equal("board-assigned", notice.GetProperty("kind").GetString());
        Assert.Equal($"card-{card}", notice.GetProperty("itemId").GetString());
    }

    [Fact]
    public async Task A_mention_reaches_only_people_who_can_read_the_board()
    {
        var (team, board, _, card) = await CardAsync("private");
        await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Viewer.Id}", new { role = "viewer" });

        await team.Member.PostAsync($"/cards/{card}/comments", new
        {
            text = $"Look @[Vic](user:{team.Viewer.Id}), @[Adam](user:{team.Admin.Id}), @[Otto](user:{team.Outsider.Id})",
        });
        await team.Member.PostAsync($"/cards/{card}/comments", new { text = "@[Everyone](user:all) done" });

        var heard = await team.Viewer.ReadAsync("/notifications");
        Assert.Equal(["Mia Member mentioned you on Write it up", "Mia Member mentioned you on Write it up"], await HeardAsync(team.Viewer));
        Assert.Equal("Look @Vic, @Adam, @Otto", heard.GetProperty("items")[1].GetProperty("body").GetString());
        Assert.Empty(await HeardAsync(team.Admin));
        Assert.Empty(await HeardAsync(team.Outsider));
    }

    [Fact]
    public async Task People_on_a_card_and_those_who_watch_hear_once_per_change()
    {
        var (team, board, _, card) = await CardAsync();
        await team.Admin.DoAsync(HttpMethod.Put, $"/cards/{card}/watches/current");
        await team.Owner.DoAsync(HttpMethod.Put, $"/boards/{board}/watches/current");
        var doing = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("lists")[1].GetProperty("id").GetInt64();

        await team.Member.PostAsync($"/cards/{card}/comments", new { text = $"Hi @[Adam](user:{team.Admin.Id})" });
        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = doing }, HttpStatusCode.OK);
        await team.Member.PatchAsync($"/cards/{card}", new { completed = true });

        Assert.Equal(["Mia Member completed Write it up", "Mia Member moved Write it up to Doing", "Mia Member mentioned you on Write it up"], await HeardAsync(team.Admin));
        Assert.Equal(["Mia Member completed Write it up", "Mia Member moved Write it up to Doing", "Mia Member commented on Write it up"], await HeardAsync(team.Owner));
        Assert.Empty(await HeardAsync(team.Viewer));
    }

    [Fact]
    public async Task A_reminder_goes_out_once_and_again_when_the_date_moves()
    {
        var (team, _, _, card) = await CardAsync();
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Admin.Id}");
        await team.Member.PatchAsync($"/cards/{card}", new { dueAt = "2026-12-15T09:00:00Z", remindMinutes = 60 });

        async Task<string[]> RemindedAsync() => [.. (await HeardAsync(team.Admin)).Where(t => t.Contains(" is due ", StringComparison.Ordinal))];
        await RemindAsync();
        Assert.Empty(await RemindedAsync());
        _time.SetUtcNow(new DateTimeOffset(2026, 12, 15, 8, 0, 30, TimeSpan.Zero));
        await RemindAsync();
        await RemindAsync();
        Assert.Equal(["Write it up is due in 1 hour"], await RemindedAsync());
        await team.Member.PatchAsync($"/cards/{card}", new { location = "Berlin" });
        await RemindAsync();
        Assert.Single(await RemindedAsync());

        await team.Member.PatchAsync($"/cards/{card}", new { dueAt = "2026-12-15T12:00:00Z" });
        _time.SetUtcNow(new DateTimeOffset(2026, 12, 15, 11, 0, 30, TimeSpan.Zero));
        await RemindAsync();
        Assert.Equal(2, (await RemindedAsync()).Length);
    }

    [Fact]
    public async Task A_completed_or_archived_card_reminds_nobody()
    {
        var (team, _, list, card) = await CardAsync();
        var other = await TestBoards.CardAsync(team.Member, list, "Archived");
        foreach (var id in new[] { card, other })
        {
            await team.Member.DoAsync(HttpMethod.Put, $"/cards/{id}/members/{team.Member.Id}");
            await team.Member.PatchAsync($"/cards/{id}", new { dueAt = "2026-12-15T09:00:00Z", remindMinutes = 0 });
        }

        await team.Member.PatchAsync($"/cards/{card}", new { completed = true });
        await team.Member.PatchAsync($"/cards/{other}", new { archived = true });
        _time.SetUtcNow(new DateTimeOffset(2026, 12, 15, 9, 1, 0, TimeSpan.Zero));
        await RemindAsync();

        Assert.Empty(await HeardAsync(team.Member));
    }

    [Fact]
    public async Task Completing_a_card_that_repeats_makes_the_next_one()
    {
        var (team, board, list, card) = await CardAsync();
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Member.Id}");
        var checklist = (await team.Member.PostAsync($"/cards/{card}/checklists", new { name = "Steps" })).GetProperty("id").GetInt64();
        var item = (await team.Member.PostAsync($"/checklists/{checklist}/items", new { text = "One" })).GetProperty("id").GetInt64();
        await team.Member.PatchAsync($"/checklist-items/{item}", new { completed = true });
        var repeated = await team.Member.PatchAsync($"/cards/{card}", new
        {
            startAt = "2026-12-14T09:00:00Z",
            dueAt = "2026-12-15T09:00:00Z",
            remindMinutes = 60,
            repeat = new { unit = "week", every = 1, offsetMinutes = 210 },
        });
        Assert.Equal("week", repeated.GetProperty("repeat").GetProperty("unit").GetString());
        var doing = (await team.Member.ReadAsync($"/boards/{board}")).GetProperty("lists")[1].GetProperty("id").GetInt64();
        await team.Member.PostAsync($"/cards/{card}/moves", new { listId = doing }, HttpStatusCode.OK);

        await team.Member.PatchAsync($"/cards/{card}", new { completed = true });
        await team.Member.PatchAsync($"/cards/{card}", new { completed = false });
        await team.Member.PatchAsync($"/cards/{card}", new { completed = true });

        // Back in the list it was set to repeat in, once, with everything a week on.
        var read = await team.Member.ReadAsync($"/boards/{board}");
        Assert.Equal(["Write it up"], TestBoards.Titles(read, list));
        var next = read.GetProperty("cards").EnumerateArray().Single(c => c.GetProperty("listId").GetInt64() == list);
        Assert.Equal(new DateTimeOffset(2026, 12, 22, 9, 0, 0, TimeSpan.Zero), next.GetProperty("dueAt").GetDateTimeOffset());
        Assert.Equal(new DateTimeOffset(2026, 12, 21, 9, 0, 0, TimeSpan.Zero), next.GetProperty("startAt").GetDateTimeOffset());
        Assert.Equal((1, 0), (next.GetProperty("checklistItems").GetInt32(), next.GetProperty("checklistDone").GetInt32()));
        Assert.True(next.GetProperty("repeats").GetBoolean());
        Assert.False(TestBoards.ById(read.GetProperty("cards"), card).GetProperty("repeats").GetBoolean());
        var detail = await team.Member.ReadAsync($"/cards/{next.GetProperty("id").GetInt64()}");
        Assert.Equal(60, detail.GetProperty("remindMinutes").GetInt32());
    }

    [Theory]
    [InlineData("""{"repeat":{"unit":"week","every":1}}""", "repeat")]
    [InlineData("""{"dueAt":"2026-12-15T09:00:00Z","repeat":{"unit":"hour","every":1}}""", "repeat")]
    [InlineData("""{"dueAt":"2026-12-15T09:00:00Z","repeat":"weekly"}""", "repeat")]
    [InlineData("""{"dueAt":"2026-12-15T09:00:00Z","remindMinutes":-5}""", "remindMinutes")]
    public async Task Repeats_and_reminders_that_are_not_valid_are_named(string json, string field)
    {
        var (team, _, _, card) = await CardAsync();

        var response = await team.Member.SendAsync(HttpMethod.Patch, $"/cards/{card}", System.Text.Json.Nodes.JsonNode.Parse(json));

        Assert.True((await ProblemAssert.IsAsync(response, HttpStatusCode.BadRequest)).GetProperty("errors").TryGetProperty(field, out _));
    }

    [Fact]
    public async Task Emails_wait_an_hour_and_leave_out_what_was_read()
    {
        var (team, _, list, card) = await CardAsync();
        var second = await TestBoards.CardAsync(team.Member, list, "Second & <b>last</b>");
        var email = team.Admin.User.Email!;
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Admin.Id}");
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{second}/members/{team.Admin.Id}");
        var first = (await team.Admin.ReadAsync("/notifications")).GetProperty("items").EnumerateArray().Single(n => n.GetProperty("itemId").GetString() == $"card-{card}");
        await team.Admin.PatchAsync($"/notifications/{first.GetProperty("id").GetInt64()}", new { read = true });

        await EmailAsync();
        Assert.Empty(await TestAccounts.EmailsToAsync(_factory.Services, email));
        _time.Advance(TimeSpan.FromMinutes(61));
        await EmailAsync();
        await EmailAsync();

        var sent = Assert.Single(await TestAccounts.EmailsToAsync(_factory.Services, email));
        Assert.Contains("put you on Second", sent.TextBody, StringComparison.Ordinal);
        Assert.DoesNotContain("Write it up", sent.TextBody, StringComparison.Ordinal);
        Assert.Contains("Second &amp; &lt;b&gt;last&lt;/b&gt;", sent.HtmlBody, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Emails_can_come_at_once_or_not_at_all()
    {
        var (team, _, _, card) = await CardAsync();
        Assert.Equal("hourly", (await team.Admin.ReadAsync("/accounts/me/board-preferences")).GetProperty("emails").GetString());
        await ApiClient.ReadJsonAsync(await team.Admin.SendAsync(HttpMethod.Put, "/accounts/me/board-preferences", new { emails = "instant" }), HttpStatusCode.OK);
        await ApiClient.ReadJsonAsync(await team.Owner.SendAsync(HttpMethod.Put, "/accounts/me/board-preferences", new { emails = "off" }), HttpStatusCode.OK);
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Put, "/accounts/me/board-preferences", new { emails = "weekly" }), HttpStatusCode.BadRequest);
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Put, "/accounts/me/board-preferences", new { emails = "'; DROP TABLE \"BoardEmailPreferences\"; --" }), HttpStatusCode.BadRequest);
        Assert.Equal("off", (await team.Owner.ReadAsync("/accounts/me/board-preferences")).GetProperty("emails").GetString());

        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Admin.Id}");
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Owner.Id}");
        await EmailAsync();
        _time.Advance(TimeSpan.FromMinutes(61));
        await EmailAsync();

        Assert.Single(await TestAccounts.EmailsToAsync(_factory.Services, team.Admin.User.Email!));
        Assert.Empty(await TestAccounts.EmailsToAsync(_factory.Services, team.Owner.User.Email!));
        Assert.Single(await HeardAsync(team.Owner));
    }

    [Fact]
    public async Task Someone_taken_off_the_board_gets_no_email_about_it()
    {
        var (team, board, _, card) = await CardAsync("private");
        await team.Member.SendAsync(HttpMethod.Put, $"/boards/{board}/members/{team.Admin.Id}", new { role = "member" });
        await team.Member.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{team.Admin.Id}");

        await team.Member.DoAsync(HttpMethod.Delete, $"/boards/{board}/members/{team.Admin.Id}");
        _time.Advance(TimeSpan.FromMinutes(61));
        await EmailAsync();

        Assert.Empty(await TestAccounts.EmailsToAsync(_factory.Services, team.Admin.User.Email!));
    }
}
