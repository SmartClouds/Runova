using Npgsql;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests;

/// <summary>
/// A test's database goes once the test is over. When they all stayed, one CI shard left over 300
/// of them, 5 GB, and two shards at once filled the runner's disk.
/// </summary>
public sealed class PostgresFixtureTests(PostgresFixture postgres)
{
    private static string NameIn(string connectionString) => new NpgsqlConnectionStringBuilder(connectionString).Database!;

    private static string ThisTest => TestContext.Current.Test!.UniqueID;

    private async Task<bool> ExistsAsync(string database)
    {
        var cancel = TestContext.Current.CancellationToken;
        await using var connection = new NpgsqlConnection(postgres.ConnectionString);
        await connection.OpenAsync(cancel);
        await using var command = new NpgsqlCommand("SELECT EXISTS (SELECT FROM pg_database WHERE datname = $1)", connection)
        {
            Parameters = { new() { Value = database } },
        };
        return (bool)(await command.ExecuteScalarAsync(cancel))!;
    }

    [Fact]
    public async Task A_database_is_dropped_after_its_test_has_ended()
    {
        var first = NameIn(await postgres.CreateDatabaseAsync());
        var second = NameIn(await postgres.CreateDatabaseAsync(migrate: false));
        Assert.True(await ExistsAsync(first), "A running test keeps its databases.");

        PostgresFixture.TestEnded(ThisTest);
        var third = NameIn(await postgres.CreateDatabaseAsync(migrate: false));

        Assert.False(await ExistsAsync(first));
        Assert.False(await ExistsAsync(second));
        Assert.True(await ExistsAsync(third));
    }

    [Fact(Timeout = 30_000)]
    public async Task A_database_still_in_use_stays_until_its_connections_close()
    {
        var cancel = TestContext.Current.CancellationToken;
        var connectionString = await postgres.CreateDatabaseAsync(migrate: false);
        await using (var open = new NpgsqlConnection(connectionString))
        {
            await open.OpenAsync(cancel);
            PostgresFixture.TestEnded(ThisTest);
            await postgres.CreateDatabaseAsync(migrate: false);
            Assert.True(await ExistsAsync(NameIn(connectionString)));
        }

        // The closed connection is idle in its pool, which must not keep the database either. Postgres ends
        // its side a moment later, and until then the database waits for the next call.
        while (true)
        {
            await postgres.CreateDatabaseAsync(migrate: false);
            if (!await ExistsAsync(NameIn(connectionString)))
            {
                break;
            }

            await Task.Delay(50, cancel);
        }
    }
}
