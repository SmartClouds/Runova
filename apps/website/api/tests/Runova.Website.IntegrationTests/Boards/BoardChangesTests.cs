using System.Collections.Concurrent;
using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Boards;
using Runova.Website.Api.Notifications;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>How a client keeps up: the hub's word that something changed, and the changes themselves.</summary>
public sealed class BoardChangesTests(PostgresFixture postgres) : IDisposable
{
    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    /// <summary>What a client does: keeps rows by id, takes newer ones, drops archived and deleted ones.</summary>
    private sealed class Follower
    {
        private readonly Dictionary<string, Dictionary<long, JsonElement>> _rows = new() { ["list"] = [], ["card"] = [], ["label"] = [] };

        public long Revision { get; private set; }

        public void Load(JsonElement board)
        {
            Revision = board.GetProperty("board").GetProperty("revision").GetInt64();
            Merge(board);
        }

        public void Follow(JsonElement changes)
        {
            Assert.False(changes.GetProperty("reload").GetBoolean());
            Revision = changes.GetProperty("revision").GetInt64();
            Merge(changes);
            foreach (var gone in changes.GetProperty("deleted").EnumerateArray())
            {
                _rows[gone.GetProperty("kind").GetString()!].Remove(gone.GetProperty("id").GetInt64());
            }
        }

        public string Shown()
        {
            var lists = _rows["list"].Values.Where(Open).ToDictionary(l => l.GetProperty("id").GetInt64());
            var cards = _rows["card"].Values.Where(c => Open(c) && lists.ContainsKey(c.GetProperty("listId").GetInt64()));
            return string.Join("\n", lists.Values.Concat(cards).Concat(_rows["label"].Values).Select(r => r.GetRawText()).Order(StringComparer.Ordinal));
        }

        private static bool Open(JsonElement row) => row.GetProperty("archivedAt").ValueKind == JsonValueKind.Null;

        private void Merge(JsonElement source)
        {
            foreach (var (kind, name) in new[] { ("list", "lists"), ("card", "cards"), ("label", "labels") })
            {
                foreach (var row in source.GetProperty(name).EnumerateArray())
                {
                    _rows[kind][row.GetProperty("id").GetInt64()] = row;
                }
            }
        }
    }

    [Fact]
    public async Task Following_the_changes_ends_with_the_same_board_as_reading_it_whole()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var me = team.Member;
        var board = await TestBoards.BoardAsync(me, team.Id, lists: ["A", "B"]);
        var follower = new Follower();
        var start = await me.ReadAsync($"/boards/{board}");
        follower.Load(start);
        var (a, b) = (start.GetProperty("lists")[0].GetProperty("id").GetInt64(), start.GetProperty("lists")[1].GetProperty("id").GetInt64());
        var label = start.GetProperty("labels")[0].GetProperty("id").GetInt64();

        async Task CheckAsync(string step)
        {
            follower.Follow(await me.ReadAsync($"/boards/{board}/changes?since={follower.Revision}"));
            var whole = new Follower();
            whole.Load(await me.ReadAsync($"/boards/{board}"));
            Assert.True(whole.Shown() == follower.Shown(), $"After {step}:\n{whole.Shown()}\n--- followed ---\n{follower.Shown()}");
            Assert.Equal(whole.Revision, follower.Revision);
        }

        var one = await TestBoards.CardAsync(me, a, "One");
        var two = await TestBoards.CardAsync(me, a, "Two");
        await CheckAsync("adding cards");
        await me.DoAsync(HttpMethod.Put, $"/cards/{one}/labels/{label}");
        await me.DoAsync(HttpMethod.Put, $"/cards/{one}/members/{me.Id}");
        await me.PostAsync($"/cards/{one}/moves", new { listId = b }, HttpStatusCode.OK);
        await CheckAsync("a label, a person and a move");
        await me.PatchAsync($"/cards/{two}", new { archived = true });
        await CheckAsync("archiving a card");
        await me.DoAsync(HttpMethod.Delete, $"/cards/{two}");
        await me.DoAsync(HttpMethod.Delete, $"/board-labels/{label}");
        await CheckAsync("deleting a card and a label");
        await me.PostAsync($"/board-lists/{b}/copies", new { name = "C" });
        await me.PatchAsync($"/board-lists/{b}", new { archived = true });
        await CheckAsync("copying and archiving a list");
        await me.PatchAsync($"/board-lists/{b}", new { archived = false });
        await me.PostAsync($"/board-lists/{b}/moves", new { place = "top" }, HttpStatusCode.OK);
        await CheckAsync("restoring and moving a list");
        await CheckAsync("nothing at all");
    }

    [Fact]
    public async Task A_revision_the_board_never_had_means_read_it_again()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id);

        Assert.True((await team.Owner.ReadAsync($"/boards/{board}/changes?since=99999")).GetProperty("reload").GetBoolean());
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Get, $"/boards/{board}/changes"), HttpStatusCode.BadRequest);
        await ProblemAssert.IsAsync(await team.Owner.SendAsync(HttpMethod.Get, $"/boards/{board}/changes?since=-1"), HttpStatusCode.BadRequest);
    }

    private async Task<(HubConnection Hub, ConcurrentQueue<BoardChangedDto> Heard)> ListenAsync(BoardPerson person)
    {
        var token = (await TestPhones.SignInAsync(_factory, person.Client)).AccessToken;
        var heard = new ConcurrentQueue<BoardChangedDto>();
        var hub = new HubConnectionBuilder()
            .WithUrl(new Uri(_factory.Server.BaseAddress, NotificationsHub.Path), options =>
            {
                options.HttpMessageHandlerFactory = _ => _factory.Server.CreateHandler();
                options.Transports = HttpTransportType.LongPolling;
                options.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
        hub.On<BoardChangedDto>(nameof(INotificationsClient.BoardChanged), heard.Enqueue);
        await hub.StartAsync(TestContext.Current.CancellationToken);
        return (hub, heard);
    }

    private static async Task HeardAsync(ConcurrentQueue<BoardChangedDto> heard, Func<BoardChangedDto, bool> expected)
    {
        for (var i = 0; i < 100; i++)
        {
            if (heard.Any(expected))
            {
                return;
            }

            await Task.Delay(50, TestContext.Current.CancellationToken);
        }

        Assert.Fail($"Not heard. Heard: {string.Join("; ", heard)}");
    }

    [Fact]
    public async Task Everyone_who_can_open_the_board_hears_a_change_and_nobody_else_does()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var secret = await TestBoards.BoardAsync(team.Member, team.Id, "private", "Secret", "To do");
        var list = (await team.Member.ReadAsync($"/boards/{secret}")).GetProperty("lists")[0].GetProperty("id").GetInt64();
        await team.Member.SendAsync(HttpMethod.Put, $"/boards/{secret}/members/{team.Viewer.Id}", new { role = "viewer" });
        var (viewerHub, viewer) = await ListenAsync(team.Viewer);
        var (adminHub, admin) = await ListenAsync(team.Admin);
        var (outsiderHub, outsider) = await ListenAsync(team.Outsider);
        await using var _1 = viewerHub;
        await using var _2 = adminHub;
        await using var _3 = outsiderHub;

        await TestBoards.CardAsync(team.Member, list, "Quiet");
        await HeardAsync(viewer, c => c.BoardId == secret && !c.Home);

        // Taken off the board, they hear that one change, so their app closes it.
        await team.Member.DoAsync(HttpMethod.Delete, $"/boards/{secret}/members/{team.Viewer.Id}");
        await HeardAsync(viewer, c => c.BoardId == secret && c.Home);
        await team.Member.PatchAsync($"/boards/{secret}", new { visibility = "team" });
        await HeardAsync(admin, c => c.BoardId == secret);

        Assert.DoesNotContain(admin, c => !c.Home);
        Assert.Empty(outsider);
    }

    [Fact]
    public async Task Only_the_persons_own_devices_hear_that_they_put_their_boards_in_another_order()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var first = await TestBoards.BoardAsync(team.Owner, team.Id, name: "Alpha");
        var second = await TestBoards.BoardAsync(team.Owner, team.Id, name: "Beta");
        var (memberHub, member) = await ListenAsync(team.Member);
        var (ownerHub, owner) = await ListenAsync(team.Owner);
        await using var _1 = memberHub;
        await using var _2 = ownerHub;

        await team.Member.DoAsync(HttpMethod.Put, "/accounts/me/board-order", new { boardIds = new[] { second, first } });

        await HeardAsync(member, c => c.Home);
        Assert.Empty(owner);
    }

    [Fact]
    public async Task Leaving_the_team_takes_someone_off_its_boards_and_cards_at_once()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Owner, team.Id, lists: ["To do"]);
        var start = await team.Owner.ReadAsync($"/boards/{board}");
        var card = (await team.Owner.PostAsync(
            $"/board-lists/{start.GetProperty("lists")[0].GetProperty("id").GetInt64()}/cards",
            new { title = "Mine", memberIds = new[] { team.Member.Id, team.Admin.Id } })).GetProperty("id").GetInt64();
        await team.Member.DoAsync(HttpMethod.Put, $"/boards/{board}/stars/current");
        var since = (await team.Owner.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();

        await team.Member.DoAsync(HttpMethod.Delete, $"/teams/{team.Id}/members/{team.Member.Id}", new { });

        await ProblemAssert.IsAsync(await team.Member.SendAsync(HttpMethod.Get, $"/boards/{board}"), HttpStatusCode.NotFound);
        var changes = await team.Owner.ReadAsync($"/boards/{board}/changes?since={since}");
        Assert.Equal([team.Admin.Id], TestBoards.ById(changes.GetProperty("cards"), card).GetProperty("memberIds").EnumerateArray().Select(m => m.GetInt64()));
        Assert.False(await TestBoards.InDatabaseAsync(_factory, db => db.BoardUserStates.AnyAsync(s => s.BoardId == board && s.UserId == team.Member.Id)));
    }

    [Fact]
    public async Task Deleting_an_account_leaves_what_it_made_without_a_name()
    {
        var team = await TestBoards.TeamAsync(_factory);
        var board = await TestBoards.BoardAsync(team.Member, team.Id, lists: ["To do"]);
        var list = (await team.Owner.ReadAsync($"/boards/{board}")).GetProperty("lists")[0].GetProperty("id").GetInt64();
        var card = (await team.Member.PostAsync($"/board-lists/{list}/cards", new { title = "Stays", memberIds = new[] { team.Member.Id } })).GetProperty("id").GetInt64();
        var since = (await team.Owner.ReadAsync($"/boards/{board}")).GetProperty("board").GetProperty("revision").GetInt64();

        await team.Member.DoAsync(HttpMethod.Delete, "/accounts/me", new { password = TestAccounts.Password });

        var changes = await team.Owner.ReadAsync($"/boards/{board}/changes?since={since}");
        Assert.Empty(TestBoards.ById(changes.GetProperty("cards"), card).GetProperty("memberIds").EnumerateArray());
        var detail = await team.Owner.ReadAsync($"/cards/{card}");
        Assert.Equal(JsonValueKind.Null, detail.GetProperty("createdByName").ValueKind);
        var made = (await team.Owner.ReadAsync($"/cards/{card}/activities")).GetProperty("items")[0];
        Assert.Equal(JsonValueKind.Null, made.GetProperty("actorName").ValueKind);
    }
}
