using System.Collections.Concurrent;
using System.Data.Common;
using System.Net;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Data;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Api;

/// <summary>
/// What a mailbox of a hundred thousand letters costs (E168). It is read from how SQLite goes about
/// each question and not from a clock, so it says the same on a busy machine and needs no such mailbox.
/// </summary>
public sealed class BigMailboxTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>Walks through every letter of the server, or puts those of a mailbox in order to show a few.</summary>
    private static bool IsSlow(string step, string sql) =>
        (step.StartsWith("SCAN \"m\"", StringComparison.Ordinal) || step.StartsWith("SCAN m", StringComparison.Ordinal) || step.Contains("SCAN Messages", StringComparison.Ordinal))
        || (step.Contains("TEMP B-TREE FOR ORDER BY", StringComparison.Ordinal) && sql.Contains("LIMIT", StringComparison.Ordinal) && !sql.Contains("GROUP BY", StringComparison.Ordinal));

    [Fact]
    public async Task No_question_walks_through_a_whole_mailbox()
    {
        var asked = new Questions();
        await using var world = new MailWorld(new MailFactory { More = services => services.ConfigureDbContext<MailDbContext>(options => options.AddInterceptors(asked)) });
        var sam = await MailPerson.JoinAsync(world);
        var letter = await sam.GetsAsync("one@x", "Keys");
        await sam.GetsAsync("two@x", "Re: Keys", headers: "References: <one@x>");
        var inbox = (await sam.FolderAsync("inbox")).Id;

        (string Name, Func<Task> Act)[] all =
        [
            ("the folders", () => ReadAsync("")),
            ("the inbox", () => ReadAsync($"/threads?folder={inbox}")),
            ("its next page", () => ReadAsync($"/threads?folder={inbox}&cursor=99")),
            ("what is unread", () => ReadAsync($"/threads?folder={inbox}&view=unread")),
            ("all mail", () => ReadAsync("/threads")),
            ("a search", () => ReadAsync("/threads?q=words")),
            ("the first sync", () => ReadAsync("/changes?limit=1")),
            ("a later sync", () => ReadAsync("/changes?since=1&limit=1")),
            ("people", () => ReadAsync("/contacts?q=ki")),
            ("a conversation", () => ReadAsync($"/threads/{letter.ThreadId}")),
            ("a letter", () => ReadAsync($"/messages/{letter.Id}")),
            ("an action", () => sam.DoAsync("star", letter)),
            ("a delivery", () => world.DeliverAsync(MailWorld.Message("three@x", "Re: Keys", headers: "References: <one@x>"))),
        ];
        var slow = new List<string>();
        foreach (var (name, act) in all)
        {
            asked.All.Clear();
            await act();
            Assert.NotEmpty(asked.All);
            foreach (var question in asked.All)
            {
                var steps = await world.Factory.WithDbAsync(db => PlanAsync(db, question));
                slow.AddRange(steps.Where(step => IsSlow(step, question.Sql)).Select(step => $"{name}: {step}\n{question.Sql}\n"));
            }
        }

        Assert.True(slow.Count == 0, string.Join('\n', slow));

        async Task ReadAsync(string path) =>
            Assert.Equal(HttpStatusCode.OK, (await sam.Client.GetAsync("/api/v1/mail" + path, Cancel)).StatusCode);
    }

    [Fact]
    public async Task Counting_and_listing_open_no_letter()
    {
        var asked = new Questions();
        await using var world = new MailWorld(new MailFactory { More = services => services.ConfigureDbContext<MailDbContext>(options => options.AddInterceptors(asked)) });
        var sam = await MailPerson.JoinAsync(world);
        await sam.GetsAsync("one@x", "Keys");
        var inbox = (await sam.FolderAsync("inbox")).Id;

        asked.All.Clear();
        await sam.MailboxAsync();
        await sam.ListAsync($"?folder={inbox}");
        await sam.ListAsync($"?folder={inbox}&view=unread");
        await sam.ListAsync();

        var grouped = asked.All.Where(question => question.Sql.Contains("GROUP BY", StringComparison.Ordinal)).ToList();
        Assert.Equal(4, grouped.Count);
        foreach (var question in grouped)
        {
            // What they need is in an index, which is a hundred times smaller than the letters.
            var plan = await world.Factory.WithDbAsync(db => PlanAsync(db, question));
            Assert.Contains(plan, step => step.Contains("USING COVERING INDEX", StringComparison.Ordinal));
        }
    }

    private static async Task<List<string>> PlanAsync(MailDbContext db, Question question)
    {
        await db.Database.OpenConnectionAsync(Cancel);
        await using var command = db.Database.GetDbConnection().CreateCommand();
        command.CommandText = "EXPLAIN QUERY PLAN " + question.Sql;
        foreach (var (name, value) in question.Values)
        {
            command.Parameters.Add(new SqliteParameter(name, value));
        }

        var steps = new List<string>();
        await using var reader = await command.ExecuteReaderAsync(Cancel);
        while (await reader.ReadAsync(Cancel))
        {
            steps.Add(reader.GetString(3));
        }

        return steps;
    }

    private sealed record Question(string Sql, (string Name, object? Value)[] Values);

    /// <summary>Writes down what is read from the database, and the changes that name a letter.</summary>
    private sealed class Questions : DbCommandInterceptor
    {
        public ConcurrentQueue<Question> All { get; } = new();

        private void Note(DbCommand command)
        {
            if (command.CommandText.Contains("Messages", StringComparison.Ordinal) && command.CommandText.TrimStart().StartsWith("SELECT", StringComparison.Ordinal))
            {
                All.Enqueue(new Question(command.CommandText, [.. command.Parameters.Cast<DbParameter>().Select(p => (p.ParameterName, p.Value))]));
            }
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Note(command);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
