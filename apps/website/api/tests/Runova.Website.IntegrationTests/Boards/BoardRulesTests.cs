using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Website.Api.Boards;
using Runova.Website.Data.Boards;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>What a board does by itself (E140): what sets a rule off, what it does, and who may make one.</summary>
public sealed class BoardRulesTests(PostgresFixture postgres) : IAsyncLifetime
{
    private static readonly object[] _none = [];

    // A Tuesday, 08:00 in Berlin.
    private readonly FakeTimeProvider _time = new(new DateTimeOffset(2026, 12, 15, 7, 0, 0, TimeSpan.Zero));
    private readonly DatabaseWrites _database = new();
    private WebsiteApiFactory _factory = null!;

    // A database of its own: the job runs every rule there is, by this test's clock.
    public async ValueTask InitializeAsync() => _factory = new(await postgres.CreateDatabaseAsync(), time: _time, services: _database.Register);

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    private sealed record Place(BoardTeam Team, long Board, long Todo, long Doing, long Done, long Red, long Green);

    private async Task<Place> BoardAsync(string visibility = "team")
    {
        var team = await TestBoards.TeamAsync(_factory);
        var id = await TestBoards.BoardAsync(team.Owner, team.Id, visibility, "Launch", "To do", "Doing", "Done");
        var board = await team.Owner.ReadAsync($"/boards/{id}");
        long At(string rows, int i) => board.GetProperty(rows)[i].GetProperty("id").GetInt64();
        return new Place(team, id, At("lists", 0), At("lists", 1), At("lists", 2), At("labels", 0), At("labels", 1));
    }

    private static async Task<long> RuleAsync(Place at, object trigger, object[] actions, object[]? conditions = null, string name = "Rule") =>
        (await at.Team.Owner.PostAsync($"/boards/{at.Board}/rules", new { name, trigger, conditions = conditions ?? _none, actions })).GetProperty("id").GetInt64();

    private static async Task<JsonElement> CardAsync(Place at, long id) => (await at.Team.Member.ReadAsync($"/cards/{id}")).GetProperty("card");

    private static async Task<JsonElement[]> RunsAsync(Place at, long rule) =>
        [.. (await at.Team.Member.ReadAsync($"/board-rules/{rule}/runs")).GetProperty("items").EnumerateArray()];

    private static async Task MoveAsync(Place at, long card, long list) =>
        await at.Team.Member.PostAsync($"/cards/{card}/moves", new { listId = list }, HttpStatusCode.OK);

    private async Task TickAsync(TimeSpan later)
    {
        _time.Advance(later);
        using var scope = _factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<BoardRulesJob>().RunAsync(TestContext.Current.CancellationToken);
    }

    /// <summary>The same people signed in again, for after the clock has gone past what a sign-in lasts.</summary>
    private async Task<Place> AgainAsync(Place at)
    {
        async Task<BoardPerson> SignInAsync(BoardPerson person) => person with { Client = await TestAccounts.SignedInClientAsync(_factory, person.User) };
        return at with { Team = at.Team with { Owner = await SignInAsync(at.Team.Owner), Member = await SignInAsync(at.Team.Member) } };
    }

    [Fact]
    public async Task A_rule_acts_in_the_same_change_that_set_it_off()
    {
        var at = await BoardAsync();
        var rule = await RuleAsync(at, new { type = "card-moved", listId = at.Done }, [new { type = "complete" }, new { type = "add-label", labelId = at.Green }], name: "Finish");
        var card = await TestBoards.CardAsync(at.Team.Member, at.Todo);
        var before = (await at.Team.Member.ReadAsync($"/boards/{at.Board}")).GetProperty("board").GetProperty("revision").GetInt64();

        await MoveAsync(at, card, at.Doing);
        Assert.Equal(JsonValueKind.Null, (await CardAsync(at, card)).GetProperty("completedAt").ValueKind);
        await MoveAsync(at, card, at.Done);

        var now = await CardAsync(at, card);
        Assert.Equal(JsonValueKind.String, now.GetProperty("completedAt").ValueKind);
        Assert.Equal(at.Green, Assert.Single(now.GetProperty("labelIds").EnumerateArray()).GetInt64());
        Assert.Equal(before + 2, now.GetProperty("revision").GetInt64());
        var run = Assert.Single(await RunsAsync(at, rule));
        Assert.Equal((card, 1, "Mia Member"), (run.GetProperty("cardId").GetInt64(), run.GetProperty("cards").GetInt32(), run.GetProperty("actorName").GetString()));
        var activity = (await at.Team.Member.ReadAsync($"/cards/{card}/activities")).GetProperty("items").EnumerateArray()
            .ToLookup(a => a.GetProperty("action").GetString()!, a => a.GetProperty("rule").GetString());
        Assert.Equal("Finish", activity["card-completed"].Single());
        Assert.All(activity["card-moved"], Assert.Null);
    }

    public static TheoryData<string> Triggers =>
    [
        "card-created", "card-moved", "card-added", "card-completed", "card-reopened", "card-archived", "label-added", "label-removed",
        "member-added", "member-removed", "dates-changed", "checklist-completed", "comment-added", "field-changed",
    ];

    [Theory]
    [MemberData(nameof(Triggers))]
    public async Task Every_change_to_a_card_can_set_off_a_rule(string type)
    {
        var at = await BoardAsync();
        var me = at.Team.Member;
        var field = (await at.Team.Owner.PostAsync($"/boards/{at.Board}/fields", new { name = "Size", type = "number" })).GetProperty("id").GetInt64();
        object trigger = type switch
        {
            "checklist-completed" or "comment-added" => new { type, text = "ship" },
            "field-changed" => new { type, fieldId = field, value = "5" },
            _ => new { type },
        };
        var rule = await RuleAsync(at, trigger, [new { type = "set-cover", color = "purple" }]);

        var card = await TestBoards.CardAsync(me, at.Todo);
        await MoveAsync(at, card, at.Doing);
        await me.PatchAsync($"/cards/{card}", new { completed = true });
        await me.PatchAsync($"/cards/{card}", new { completed = false });
        await me.PatchAsync($"/cards/{card}", new { dueAt = "2026-12-20T10:00:00Z" });
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/labels/{at.Red}");
        await me.DoAsync(HttpMethod.Delete, $"/cards/{card}/labels/{at.Red}");
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{at.Team.Admin.Id}");
        await me.DoAsync(HttpMethod.Delete, $"/cards/{card}/members/{at.Team.Admin.Id}");
        await me.PostAsync($"/cards/{card}/comments", new { text = "Not yet" });
        await me.PostAsync($"/cards/{card}/comments", new { text = "SHIP it" });
        await me.SendAsync(HttpMethod.Put, $"/cards/{card}/fields/{field}", new { value = "4" });
        await me.SendAsync(HttpMethod.Put, $"/cards/{card}/fields/{field}", new { value = "5" });
        var list = (await me.PostAsync($"/cards/{card}/checklists", new { name = "Before we ship" })).GetProperty("id").GetInt64();
        var item = (await me.PostAsync($"/checklists/{list}/items", new { text = "Tell everyone" })).GetProperty("id").GetInt64();
        await me.PatchAsync($"/checklist-items/{item}", new { completed = true });
        await me.PatchAsync($"/cards/{card}", new { archived = true });

        Assert.Equal("purple", (await CardAsync(at, card)).GetProperty("coverColor").GetString());

        // Made in a list and moved to one are both "added".
        Assert.Equal(type == "card-added" ? 2 : 1, (await RunsAsync(at, rule)).Length);
    }

    [Fact]
    public async Task A_rule_does_everything_it_can_to_a_card()
    {
        var at = await BoardAsync();
        var field = (await at.Team.Owner.PostAsync($"/boards/{at.Board}/fields", new { name = "Stage", type = "select", options = new[] { new { name = "Draft" } } }));
        var option = field.GetProperty("options")[0].GetProperty("id").GetString();
        var rule = await RuleAsync(
            at,
            new { type = "card-button", color = "lime" },
            [
                new { type = "move", listId = at.Doing, place = "top" },
                new { type = "add-label", labelId = at.Red },
                new { type = "add-member" },
                new { type = "add-member", userId = at.Team.Admin.Id },
                new { type = "set-due", days = 2, minutes = 17 * 60, timeZone = "Europe/Berlin" },
                new { type = "set-field", fieldId = field.GetProperty("id").GetInt64(), value = option },
                new { type = "add-checklist", text = "Steps", items = new[] { "Write", "Review" } },
                new { type = "comment", text = "{person} started {card} in {list}" },
                new { type = "notify", text = "{card} is under way", userId = at.Team.Viewer.Id },
            ]);
        await TestBoards.CardAsync(at.Team.Member, at.Doing, "Older");
        var card = await TestBoards.CardAsync(at.Team.Member, at.Todo);

        await at.Team.Member.PostAsync($"/board-rules/{rule}/runs", new { cardId = card });

        var detail = await at.Team.Member.ReadAsync($"/cards/{card}");
        var now = detail.GetProperty("card");
        Assert.Equal(at.Doing, now.GetProperty("listId").GetInt64());
        Assert.Equal(["Write it up", "Older"], TestBoards.Titles(await at.Team.Member.ReadAsync($"/boards/{at.Board}"), at.Doing));
        Assert.Equal(at.Red, Assert.Single(now.GetProperty("labelIds").EnumerateArray()).GetInt64());
        Assert.Equal(new[] { at.Team.Member.Id, at.Team.Admin.Id }.Order(), now.GetProperty("memberIds").EnumerateArray().Select(m => m.GetInt64()).Order());
        Assert.Equal(new DateTimeOffset(2026, 12, 17, 16, 0, 0, TimeSpan.Zero), now.GetProperty("dueAt").GetDateTimeOffset());
        Assert.Equal(option, now.GetProperty("fields")[0].GetProperty("value").GetString());
        Assert.Equal(2, now.GetProperty("checklistItems").GetInt32());
        var comment = (await at.Team.Member.ReadAsync($"/cards/{card}/comments")).GetProperty("items")[0];
        Assert.Equal("Mia Member started Write it up in Doing", comment.GetProperty("text").GetString());
        Assert.Equal(("rule", "Rule"), (comment.GetProperty("via").GetString(), comment.GetProperty("authorName").GetString()));
        Assert.Equal(JsonValueKind.Null, comment.GetProperty("authorId").ValueKind);
        var notice = (await at.Team.Viewer.ReadAsync("/notifications")).GetProperty("items")[0];
        Assert.Equal("Write it up is under way", notice.GetProperty("title").GetString());

        var undo = await RuleAsync(at, new { type = "card-button" }, [
            new { type = "remove-label" }, new { type = "remove-member" }, new { type = "clear-due" }, new { type = "complete" }, new { type = "reopen" }, new { type = "archive" },
        ]);
        await at.Team.Member.PostAsync($"/board-rules/{undo}/runs", new { cardId = card });

        now = await CardAsync(at, card);
        Assert.Empty(now.GetProperty("labelIds").EnumerateArray());
        Assert.Empty(now.GetProperty("memberIds").EnumerateArray());
        Assert.Equal(JsonValueKind.Null, now.GetProperty("dueAt").ValueKind);
        Assert.Equal(JsonValueKind.Null, now.GetProperty("completedAt").ValueKind);
        Assert.Equal(JsonValueKind.String, now.GetProperty("archivedAt").ValueKind);
    }

    [Fact]
    public async Task A_rule_only_acts_on_cards_that_meet_its_conditions()
    {
        var at = await BoardAsync();
        var rule = await RuleAsync(at, new { type = "card-completed" }, [new { type = "archive" }], [new { type = "label", labelId = at.Red }, new { type = "text", text = "keep", not = true }]);
        var plain = await TestBoards.CardAsync(at.Team.Member, at.Todo, "Plain");
        var kept = await TestBoards.CardAsync(at.Team.Member, at.Todo, "Keep me");
        var red = await TestBoards.CardAsync(at.Team.Member, at.Todo, "Red");
        await at.Team.Member.DoAsync(HttpMethod.Put, $"/cards/{kept}/labels/{at.Red}");
        await at.Team.Member.DoAsync(HttpMethod.Put, $"/cards/{red}/labels/{at.Red}");

        foreach (var card in new[] { plain, kept, red })
        {
            await at.Team.Member.PatchAsync($"/cards/{card}", new { completed = true });
        }

        Assert.Equal(red, Assert.Single(await RunsAsync(at, rule)).GetProperty("cardId").GetInt64());
        Assert.Equal(JsonValueKind.Null, (await CardAsync(at, plain)).GetProperty("archivedAt").ValueKind);
    }

    [Fact]
    public async Task One_rule_sets_off_the_next_and_two_that_undo_each_other_stop()
    {
        var at = await BoardAsync();
        var there = await RuleAsync(at, new { type = "card-added", listId = at.Doing }, [new { type = "move", listId = at.Done }]);
        var back = await RuleAsync(at, new { type = "card-added", listId = at.Done }, [new { type = "move", listId = at.Doing }]);
        var card = await TestBoards.CardAsync(at.Team.Member, at.Todo);

        await MoveAsync(at, card, at.Doing);

        Assert.Equal(at.Doing, (await CardAsync(at, card)).GetProperty("listId").GetInt64());
        Assert.Single(await RunsAsync(at, there));
        Assert.Single(await RunsAsync(at, back));
    }

    [Fact]
    public async Task One_change_can_not_set_off_rules_without_end()
    {
        var at = await BoardAsync();

        // Each card it makes sets it off again, and each of those is a card it has not run for.
        var rule = await RuleAsync(at, new { type = "card-created" }, [new { type = "create-card", listId = at.Doing, text = "Another" }]);
        var before = _database.All;

        await TestBoards.CardAsync(at.Team.Member, at.Todo);

        // The board is locked all this time. Eleven trips a run took minutes on a busy server.
        Assert.InRange(_database.All - before, BoardAutomation.MaxRuns, BoardAutomation.MaxRuns * 5);

        var board = await at.Team.Member.ReadAsync($"/boards/{at.Board}");
        Assert.Equal(BoardAutomation.MaxRuns + 1, board.GetProperty("cards").GetArrayLength());
        Assert.Contains("too many", (await RunsAsync(at, rule))[0].GetProperty("problem").GetString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_card_made_right_after_a_sort_goes_below_the_sorted_cards()
    {
        var at = await BoardAsync();
        var me = at.Team.Member;
        foreach (var title in new[] { "Gamma", "Beta", "Alpha" })
        {
            await TestBoards.CardAsync(me, at.Todo, title);
        }

        var rule = await RuleAsync(
            at,
            new { type = "board-button" },
            [new { type = "sort-list", listId = at.Todo, value = "title" }, new { type = "create-card", listId = at.Todo, text = "New" }]);

        await me.PostAsync($"/board-rules/{rule}/runs", new { });

        Assert.Equal(["Alpha", "Beta", "Gamma", "New"], TestBoards.Titles(await me.ReadAsync($"/boards/{at.Board}"), at.Todo));
    }

    [Fact]
    public async Task A_long_list_that_moves_gets_its_rule_for_every_card()
    {
        var at = await BoardAsync();
        await RuleAsync(at, new { type = "card-moved", listId = at.Done }, [new { type = "set-cover", color = "green" }]);
        const int Many = BoardAutomation.MaxRuns + 10;
        await TestBoards.InDatabaseAsync(_factory, async db =>
        {
            db.Cards.AddRange(Enumerable.Range(1, Many).Select(i => new Card
            {
                BoardId = at.Board,
                ListId = at.Todo,
                Number = i,
                Title = $"Card {i}",
                Position = i,
                CreatedAt = _time.GetUtcNow(),
                UpdatedAt = _time.GetUtcNow(),
            }));
            return await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        });

        await at.Team.Member.DoAsync(HttpMethod.Post, $"/board-lists/{at.Todo}/card-moves", new { toListId = at.Done });

        var cards = (await at.Team.Member.ReadAsync($"/boards/{at.Board}")).GetProperty("cards").EnumerateArray().ToList();
        Assert.Equal(Many, cards.Count);
        Assert.All(cards, c => Assert.Equal("green", c.GetProperty("coverColor").GetString()));
    }

    [Fact]
    public async Task A_board_button_acts_on_every_card_that_fits_and_makes_and_sorts_cards_once()
    {
        var at = await BoardAsync();
        var me = at.Team.Member;
        var template = await TestBoards.CardAsync(me, at.Todo, "Weekly");
        await me.PatchAsync($"/cards/{template}", new { isTemplate = true, coverColor = "sky" });
        foreach (var title in new[] { "Beta", "Alpha" })
        {
            await me.PatchAsync($"/cards/{await TestBoards.CardAsync(me, at.Todo, title)}", new { completed = true });
        }

        await TestBoards.CardAsync(me, at.Todo, "Open");
        var rule = await RuleAsync(
            at,
            new { type = "board-button" },
            [
                new { type = "move", listId = at.Done },
                new { type = "sort-list", listId = at.Done, value = "title" },
                new { type = "create-card", listId = at.Doing, text = "Week of {date}", cardId = template },
            ],
            [new { type = "completed" }]);

        var run = await me.PostAsync($"/board-rules/{rule}/runs", new { });

        Assert.Equal(2, run.GetProperty("cards").GetInt32());
        var board = await me.ReadAsync($"/boards/{at.Board}");
        Assert.Equal(["Alpha", "Beta"], TestBoards.Titles(board, at.Done));
        Assert.Equal(["Weekly", "Open"], TestBoards.Titles(board, at.Todo));
        var made = board.GetProperty("cards").EnumerateArray().Single(c => c.GetProperty("listId").GetInt64() == at.Doing);
        Assert.Equal("Week of 2026-12-15", made.GetProperty("title").GetString());
        Assert.Equal("sky", made.GetProperty("coverColor").GetString());
        Assert.False(made.GetProperty("isTemplate").GetBoolean());
    }

    [Fact]
    public async Task A_schedule_runs_at_its_time_once_and_makes_up_for_a_pause_once()
    {
        var at = await BoardAsync();

        // Every day at 09:00 in Berlin, which is 08:00 UTC in December.
        var rule = await RuleAsync(at, new { type = "schedule", unit = "day", minutes = 9 * 60, timeZone = "Europe/Berlin" }, [new { type = "create-card", listId = at.Todo, text = "Stand-up" }]);
        async Task<int> MadeAsync() => (await at.Team.Member.ReadAsync($"/boards/{at.Board}")).GetProperty("cards").GetArrayLength();

        await TickAsync(TimeSpan.FromMinutes(59));
        Assert.Equal(0, await MadeAsync());
        await TickAsync(TimeSpan.FromMinutes(1));
        Assert.Equal(1, await MadeAsync());
        await TickAsync(TimeSpan.FromMinutes(1));
        Assert.Equal(1, await MadeAsync());

        await TickAsync(TimeSpan.FromDays(5));
        at = await AgainAsync(at);
        Assert.Equal(2, await MadeAsync());
        await TickAsync(TimeSpan.FromMinutes(1));
        Assert.Equal(2, await MadeAsync());

        var dto = (await at.Team.Member.ReadAsync($"/boards/{at.Board}/rules")).GetProperty("items")[0];
        Assert.Equal(new DateTimeOffset(2026, 12, 21, 8, 0, 0, TimeSpan.Zero), dto.GetProperty("nextRunAt").GetDateTimeOffset());
        Assert.Equal(2, dto.GetProperty("runCount").GetInt32());
        Assert.Equal(JsonValueKind.Null, (await RunsAsync(at, rule))[0].GetProperty("actorId").ValueKind);

        // Turned off it waits for nothing, and turned on again it makes up for nothing.
        await at.Team.Owner.PatchAsync($"/board-rules/{rule}", new { enabled = false });
        await TickAsync(TimeSpan.FromDays(3));
        at = await AgainAsync(at);
        await at.Team.Owner.PatchAsync($"/board-rules/{rule}", new { enabled = true });
        await TickAsync(TimeSpan.FromMinutes(1));
        Assert.Equal(2, await MadeAsync());
    }

    [Fact]
    public async Task Nothing_runs_by_the_clock_on_a_closed_board_or_a_template()
    {
        var at = await BoardAsync();
        var rule = await RuleAsync(at, new { type = "schedule", unit = "day", minutes = 9 * 60, timeZone = "UTC" }, [new { type = "create-card", listId = at.Todo, text = "Stand-up" }]);

        await at.Team.Owner.PatchAsync($"/boards/{at.Board}", new { isTemplate = true });
        await TickAsync(TimeSpan.FromDays(2));
        at = await AgainAsync(at);
        await at.Team.Owner.PatchAsync($"/boards/{at.Board}", new { isTemplate = false, closed = true });
        await TickAsync(TimeSpan.FromDays(2));
        at = await AgainAsync(at);

        Assert.Empty(await RunsAsync(at, rule));
    }

    [Fact]
    public async Task A_rule_runs_around_a_due_date_once_for_each_card_that_is_still_open()
    {
        var at = await BoardAsync();
        var me = at.Team.Member;
        var before = await RuleAsync(at, new { type = "due", minutes = -60 }, [new { type = "add-label", labelId = at.Red }], name: "Soon");
        var after = await RuleAsync(at, new { type = "due", minutes = 30 }, [new { type = "move", listId = at.Doing, place = "top" }], name: "Late");
        var late = await TestBoards.CardAsync(me, at.Todo, "Late");
        var done = await TestBoards.CardAsync(me, at.Todo, "Done");
        foreach (var card in new[] { late, done })
        {
            await me.PatchAsync($"/cards/{card}", new { dueAt = "2026-12-15T10:00:00Z" });
        }

        await TickAsync(TimeSpan.FromHours(1));
        Assert.Empty(await RunsAsync(at, before));
        await TickAsync(TimeSpan.FromHours(1));
        await TickAsync(TimeSpan.FromMinutes(1));
        Assert.Equal(2, (await RunsAsync(at, before)).Length);
        await me.PatchAsync($"/cards/{done}", new { completed = true });
        await TickAsync(TimeSpan.FromHours(2));

        Assert.Equal(late, Assert.Single(await RunsAsync(at, after)).GetProperty("cardId").GetInt64());
        Assert.Equal(at.Doing, (await CardAsync(at, late)).GetProperty("listId").GetInt64());
        Assert.Equal(at.Todo, (await CardAsync(at, done)).GetProperty("listId").GetInt64());
    }

    [Fact]
    public async Task A_rule_whose_list_is_gone_says_so_and_does_nothing()
    {
        var at = await BoardAsync();
        var rule = await RuleAsync(at, new { type = "card-completed" }, [new { type = "add-label", labelId = at.Red }, new { type = "move", listId = at.Done }]);
        await at.Team.Owner.PatchAsync($"/board-lists/{at.Done}", new { archived = true });
        var card = await TestBoards.CardAsync(at.Team.Member, at.Todo);

        await at.Team.Member.PatchAsync($"/cards/{card}", new { completed = true });

        Assert.Empty((await CardAsync(at, card)).GetProperty("labelIds").EnumerateArray());
        Assert.Contains("list", Assert.Single(await RunsAsync(at, rule)).GetProperty("problem").GetString(), StringComparison.Ordinal);
        Assert.Contains("list", (await at.Team.Member.ReadAsync($"/boards/{at.Board}/rules")).GetProperty("items")[0].GetProperty("problem").GetString(), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_rule_is_checked_before_it_is_kept()
    {
        var at = await BoardAsync();
        var other = await BoardAsync();
        async Task<string[]> WrongAsync(object rule)
        {
            var answer = await at.Team.Owner.SendAsync(HttpMethod.Post, $"/boards/{at.Board}/rules", rule);
            return [.. (await ProblemAssert.IsAsync(answer, HttpStatusCode.BadRequest)).GetProperty("errors").EnumerateObject().Select(e => e.Name).Order(StringComparer.Ordinal)];
        }

        Assert.Equal(["actions", "name", "trigger"], await WrongAsync(new { }));
        Assert.Equal(["actions[0]"], await WrongAsync(new { name = "x", trigger = new { type = "card-created" }, actions = new[] { new { type = "move", listId = other.Todo } } }));
        Assert.Equal(["actions[0]"], await WrongAsync(new { name = "x", trigger = new { type = "card-created" }, actions = new[] { new { type = "notify", text = "x", userId = at.Team.Outsider.Id } } }));
        Assert.Equal(["conditions"], await WrongAsync(new { name = "x", trigger = new { type = "board-button" }, actions = new[] { new { type = "archive" } } }));
        Assert.Equal(["trigger"], await WrongAsync(new { name = "x", trigger = new { type = "schedule", unit = "day", minutes = 1, timeZone = "Mars/Base" }, actions = new[] { new { type = "create-card", listId = at.Todo, text = "x" } } }));
    }

    [Fact]
    public async Task Board_admins_make_rules_members_press_buttons_and_viewers_look()
    {
        var at = await BoardAsync();
        object rule = new { name = "Go", trigger = new { type = "card-button" }, conditions = _none, actions = new[] { new { type = "complete" } } };
        await ProblemAssert.IsAsync(await at.Team.Member.SendAsync(HttpMethod.Post, $"/boards/{at.Board}/rules", rule), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await at.Team.Outsider.SendAsync(HttpMethod.Post, $"/boards/{at.Board}/rules", rule), HttpStatusCode.NotFound);
        var id = (await at.Team.Admin.PostAsync($"/boards/{at.Board}/rules", rule)).GetProperty("id").GetInt64();
        var card = await TestBoards.CardAsync(at.Team.Member, at.Todo);

        Assert.Equal("Go", (await at.Team.Viewer.ReadAsync($"/boards/{at.Board}")).GetProperty("buttons")[0].GetProperty("name").GetString());
        Assert.Single((await at.Team.Viewer.ReadAsync($"/boards/{at.Board}/rules")).GetProperty("items").EnumerateArray());
        await ProblemAssert.IsAsync(await at.Team.Outsider.SendAsync(HttpMethod.Get, $"/boards/{at.Board}/rules"), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await at.Team.Outsider.SendAsync(HttpMethod.Get, $"/board-rules/{id}/runs"), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await at.Team.Viewer.SendAsync(HttpMethod.Post, $"/board-rules/{id}/runs", new { cardId = card }), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await at.Team.Outsider.SendAsync(HttpMethod.Post, $"/board-rules/{id}/runs", new { cardId = card }), HttpStatusCode.NotFound);
        await ProblemAssert.IsAsync(await at.Team.Member.SendAsync(HttpMethod.Patch, $"/board-rules/{id}", new { name = "x" }), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await at.Team.Member.SendAsync(HttpMethod.Delete, $"/board-rules/{id}"), HttpStatusCode.Forbidden);
        await ProblemAssert.IsAsync(await at.Team.Outsider.SendAsync(HttpMethod.Delete, $"/board-rules/{id}"), HttpStatusCode.NotFound);

        Assert.Equal(HttpStatusCode.BadRequest, (await at.Team.Member.SendAsync(HttpMethod.Post, $"/board-rules/{id}/runs", new { })).StatusCode);
        var elsewhere = await BoardAsync();
        var foreign = await TestBoards.CardAsync(elsewhere.Team.Member, elsewhere.Todo);
        await ProblemAssert.IsAsync(await at.Team.Member.SendAsync(HttpMethod.Post, $"/board-rules/{id}/runs", new { cardId = foreign }), HttpStatusCode.NotFound);
        await at.Team.Member.PostAsync($"/board-rules/{id}/runs", new { cardId = card });
        Assert.Equal(JsonValueKind.String, (await CardAsync(at, card)).GetProperty("completedAt").ValueKind);
    }

    [Fact]
    public async Task An_open_board_hears_about_buttons_only_when_a_rule_changed()
    {
        var at = await BoardAsync();
        async Task<JsonElement> SinceAsync(long revision) => await at.Team.Member.ReadAsync($"/boards/{at.Board}/changes?since={revision}");
        var start = (await at.Team.Member.ReadAsync($"/boards/{at.Board}")).GetProperty("board").GetProperty("revision").GetInt64();

        var rule = await RuleAsync(at, new { type = "card-button", color = "lime" }, [new { type = "complete" }], name: "Go");
        var made = await SinceAsync(start);
        await TestBoards.CardAsync(at.Team.Member, at.Todo);
        var card = await SinceAsync(made.GetProperty("board").GetProperty("revision").GetInt64());
        await at.Team.Owner.PatchAsync($"/board-rules/{rule}", new { enabled = false });
        var off = await SinceAsync(card.GetProperty("board").GetProperty("revision").GetInt64());

        Assert.Equal("lime", Assert.Single(made.GetProperty("buttons").EnumerateArray()).GetProperty("color").GetString());
        Assert.Equal(JsonValueKind.Null, card.GetProperty("buttons").ValueKind);
        Assert.Empty(off.GetProperty("buttons").EnumerateArray());
        await ProblemAssert.IsAsync(await at.Team.Member.SendAsync(HttpMethod.Post, $"/board-rules/{rule}/runs", new { cardId = 1 }), HttpStatusCode.Conflict);
        await at.Team.Owner.DoAsync(HttpMethod.Delete, $"/board-rules/{rule}");
        Assert.Empty((await at.Team.Member.ReadAsync($"/boards/{at.Board}/rules")).GetProperty("items").EnumerateArray());
    }

    [Fact]
    public async Task Templates_are_nobodys_work_and_no_rule_touches_them()
    {
        var at = await BoardAsync();
        var me = at.Team.Member;
        var rule = await RuleAsync(at, new { type = "label-added" }, [new { type = "complete" }]);
        var template = await TestBoards.CardAsync(me, at.Todo, "How we do it");
        await me.DoAsync(HttpMethod.Put, $"/cards/{template}/members/{me.Id}");
        Assert.Single((await me.ReadAsync("/accounts/me/assignments")).GetProperty("cards").EnumerateArray());

        await me.PatchAsync($"/cards/{template}", new { isTemplate = true });
        await me.DoAsync(HttpMethod.Put, $"/cards/{template}/labels/{at.Red}");

        Assert.Empty((await me.ReadAsync("/accounts/me/assignments")).GetProperty("cards").EnumerateArray());
        Assert.Empty(await RunsAsync(at, rule));
        Assert.Equal(template, (await me.ReadAsync("/cards?q=is:template")).GetProperty("items")[0].GetProperty("card").GetProperty("id").GetInt64());
        var copy = await me.PostAsync($"/cards/{template}/copies", new { listId = at.Doing });
        Assert.False(copy.GetProperty("isTemplate").GetBoolean());
    }

    [Fact]
    public async Task What_rules_did_is_forgotten_after_a_month()
    {
        var at = await BoardAsync();
        var rule = await RuleAsync(at, new { type = "card-created" }, [new { type = "complete" }]);
        await TestBoards.CardAsync(at.Team.Member, at.Todo);
        _time.Advance(TimeSpan.FromDays(20));
        at = await AgainAsync(at);
        await TestBoards.CardAsync(at.Team.Member, at.Todo);
        _time.Advance(TimeSpan.FromDays(20));

        using var scope = _factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<BoardRuleRunsPurgeJob>().RunAsync(TestContext.Current.CancellationToken);

        Assert.Equal(1, await TestBoards.InDatabaseAsync(_factory, db => db.BoardRuleRuns.CountAsync(r => r.RuleId == rule, TestContext.Current.CancellationToken)));
    }
}
