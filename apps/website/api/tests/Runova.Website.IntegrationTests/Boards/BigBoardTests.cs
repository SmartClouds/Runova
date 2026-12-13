using System.Globalization;
using System.Net;
using System.Text.Json;
using Runova.Website.Data.Boards;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Boards;

/// <summary>
/// A board of a thousand cards (E146). What it costs is counted in database commands and not in
/// seconds, so the test says the same on a busy machine: more cards never mean more commands.
/// </summary>
public sealed class BigBoardTests(PostgresFixture postgres) : IDisposable
{
    private const int Many = 1000;

    private readonly DatabaseWrites _commands = new();
    private WebsiteApiFactory? _factory;

    private WebsiteApiFactory Factory => _factory ??= new(postgres.ConnectionString, services: _commands.Register);

    public void Dispose() => _factory?.Dispose();

    /// <summary>The fewest commands of three tries: a job of the app may ask for something of its own in between.</summary>
    private async Task<int> CostAsync(Func<Task> act)
    {
        var least = int.MaxValue;
        for (var i = 0; i < 3; i++)
        {
            var before = _commands.All;
            await act();
            least = Math.Min(least, _commands.All - before);
        }

        return least;
    }

    [Fact]
    public async Task A_thousand_cards_take_no_more_commands_than_two()
    {
        var team = await TestBoards.TeamAsync(Factory);
        var me = team.Member;
        var board = await TestBoards.BoardAsync(me, team.Id, "team", "Launch", "To do", "Done");
        var read = await me.ReadAsync($"/boards/{board}");
        var (list, done) = (read.GetProperty("lists")[0].GetProperty("id").GetInt64(), read.GetProperty("lists")[1].GetProperty("id").GetInt64());
        var label = read.GetProperty("labels")[0].GetProperty("id").GetInt64();
        var cards = new[] { await TestBoards.CardAsync(me, list, "First"), await TestBoards.CardAsync(me, list, "Second") };
        foreach (var card in cards)
        {
            await DressAsync(me, card, label);
        }

        (string Name, Func<Task<JsonElement>> Act)[] reads =
        [
            ("the board", () => me.ReadAsync($"/boards/{board}")),
            ("what changed", () => me.ReadAsync($"/boards/{board}/changes?since=1")),
            ("a search", () => me.ReadAsync("/cards?q=is%3Aopen")),
            ("my work", () => me.ReadAsync("/accounts/me/assignments")),
            ("the boards", () => me.ReadAsync("/boards")),
        ];
        // Once without counting, so what is only read the first time is not taken for the price.
        foreach (var each in reads)
        {
            await each.Act();
        }

        var few = new Dictionary<string, int>();
        foreach (var each in reads)
        {
            few[each.Name] = await CostAsync(each.Act);
        }

        var to = list;
        Task MoveAsync()
        {
            to = to == list ? done : list;
            return me.PostAsync($"/cards/{cards[0]}/moves", new { listId = to, place = "top" }, HttpStatusCode.OK);
        }

        var fewMoves = await CostAsync(MoveAsync);

        await TestBoards.InDatabaseAsync(Factory, async db =>
        {
            var now = DateTimeOffset.UtcNow;
            var rows = Enumerable.Range(3, Many).Select(i => new Card
            {
                BoardId = board,
                ListId = list,
                Number = i,
                Title = $"Card {i.ToString(CultureInfo.InvariantCulture)}",
                Position = i * 65536d,
                CreatedAt = now,
                UpdatedAt = now,
                Revision = 1,
                DueAt = now.AddDays(i % 30),
            }).ToList();
            db.Cards.AddRange(rows);
            await db.SaveChangesAsync();
            db.CardMembers.AddRange(rows.Select(c => new CardMember { CardId = c.Id, UserId = me.Id, AssignedAt = now }));
            db.CardLabels.AddRange(rows.Select(c => new CardLabel { CardId = c.Id, LabelId = label }));
            return await db.SaveChangesAsync();
        });

        Assert.Equal(Many + 2, (await me.ReadAsync($"/boards/{board}")).GetProperty("cards").GetArrayLength());
        foreach (var each in reads)
        {
            var cost = await CostAsync(each.Act);
            Assert.True(cost <= few[each.Name], $"Reading {each.Name} took {cost} commands, and {few[each.Name]} with two cards.");
        }

        var moves = await CostAsync(MoveAsync);
        Assert.True(moves <= fewMoves, $"A move took {moves} commands, and {fewMoves} with two cards.");
    }

    private static async Task DressAsync(BoardPerson me, long card, long label)
    {
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/members/{me.Id}");
        await me.DoAsync(HttpMethod.Put, $"/cards/{card}/labels/{label}");
        await me.PostAsync($"/cards/{card}/comments", new { text = "Hello" });
    }
}
