using System.Collections.Concurrent;
using System.Reflection;
using DotNet.Testcontainers.Builders;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Runova.Website.Data;
using Runova.Website.Data.Identity;
using Testcontainers.PostgreSql;
using Xunit.v3;

[assembly: AssemblyFixture(typeof(Runova.Website.IntegrationTests.Infrastructure.PostgresFixture))]
[assembly: Runova.Website.IntegrationTests.Infrastructure.ReleaseTestDatabases]

namespace Runova.Website.IntegrationTests.Infrastructure;

/// <summary>
/// One PostgreSQL container for the whole test assembly. Its default database is migrated once
/// and shared; a test that needs a database to itself asks <see cref="CreateDatabaseAsync"/>,
/// which copies a template migrated at start rather than migrating every new database again. A
/// database is over 10 MB before a test writes to it, so each is dropped once its test has ended.
/// </summary>
public sealed class PostgresFixture : IAsyncLifetime
{
    /// <summary>The official image at the major version compose runs.</summary>
    public const string Image = "postgres:18";

    private const string TemplateName = "runova_template";

    private readonly PostgreSqlContainer _container = Create();

    /// <summary>
    /// The databases of the tests still running, by the test's id. Static, like the next one, since
    /// the assembly has one fixture and <see cref="ReleaseTestDatabasesAttribute"/> cannot reach it.
    /// </summary>
    private static readonly ConcurrentDictionary<string, ConcurrentQueue<string>> _inUse = new();

    /// <summary>The databases of the tests that have ended, until they are dropped.</summary>
    private static readonly ConcurrentQueue<string> _ended = new();

    private readonly SemaphoreSlim _dropping = new(1, 1);

    public string ConnectionString => _container.GetConnectionString();

    public static PostgreSqlContainer Create() => new PostgreSqlBuilder(Image)
        // Copying the template goes through the write-ahead log, which by default grows to 1 GB.
        .WithCommand("-c", "max_wal_size=256MB")
        .Build();

    public async ValueTask InitializeAsync()
    {
        await StartAsync(_container);
        await MigrateAsync(ConnectionString);

        // Postgres copies a database only while nobody is connected to it, so the template's
        // pooled connections are closed once it is migrated and nothing opens it again.
        await ExecuteAsync($"CREATE DATABASE \"{TemplateName}\"");
        var template = DatabaseConnectionString(TemplateName);
        await MigrateAsync(template);
        using var connection = new NpgsqlConnection(template);
        NpgsqlConnection.ClearPool(connection);
    }

    public async ValueTask DisposeAsync()
    {
        _dropping.Dispose();
        await _container.DisposeAsync();
    }

    /// <summary>
    /// A new database in the shared container, migrated unless asked not to. It belongs to the test
    /// that asks for it, and is dropped when another is made after that test has ended.
    /// </summary>
    public async Task<string> CreateDatabaseAsync(bool migrate = true)
    {
        await DropEndedAsync();
        var name = "test_" + Guid.NewGuid().ToString("N");
        await ExecuteAsync(migrate ? $"CREATE DATABASE \"{name}\" TEMPLATE \"{TemplateName}\"" : $"CREATE DATABASE \"{name}\"");
        if (TestContext.Current.Test is { } test)
        {
            _inUse.GetOrAdd(test.UniqueID, _ => new()).Enqueue(name);
        }

        return DatabaseConnectionString(name);
    }

    /// <summary>Lets go of the databases a test made (see <see cref="ReleaseTestDatabasesAttribute"/>).</summary>
    internal static void TestEnded(string testId)
    {
        if (_inUse.TryRemove(testId, out var names))
        {
            foreach (var name in names)
            {
                _ended.Enqueue(name);
            }
        }
    }

    /// <summary>
    /// Drops the databases of tests that have ended. One that still has a connection, since its
    /// test is only now disposing its host, waits for the next call.
    /// </summary>
    private async Task DropEndedAsync()
    {
        var cancel = TestContext.Current.CancellationToken;
        await _dropping.WaitAsync(cancel);
        try
        {
            for (var left = _ended.Count; left > 0 && _ended.TryDequeue(out var name); left--)
            {
                using (var pooled = new NpgsqlConnection(DatabaseConnectionString(name)))
                {
                    NpgsqlConnection.ClearPool(pooled);
                }

                if (await HasConnectionsAsync(name, cancel))
                {
                    _ended.Enqueue(name);
                    continue;
                }

                try
                {
                    await ExecuteAsync($"DROP DATABASE \"{name}\"");
                }
                catch (PostgresException e) when (e.SqlState == PostgresErrorCodes.ObjectInUse)
                {
                    _ended.Enqueue(name);
                }
            }
        }
        finally
        {
            _dropping.Release();
        }
    }

    private async Task<bool> HasConnectionsAsync(string database, CancellationToken cancel)
    {
        await using var connection = new NpgsqlConnection(ConnectionString);
        await connection.OpenAsync(cancel);
        await using var command = new NpgsqlCommand("SELECT EXISTS (SELECT FROM pg_stat_activity WHERE datname = $1)", connection)
        {
            Parameters = { new() { Value = database } },
        };
        return (bool)(await command.ExecuteScalarAsync(cancel))!;
    }

    private string DatabaseConnectionString(string database) =>
        new NpgsqlConnectionStringBuilder(ConnectionString) { Database = database }.ConnectionString;

    private async Task ExecuteAsync(string sql)
    {
        var cancel = TestContext.Current.CancellationToken;
        await using var connection = new NpgsqlConnection(ConnectionString);
        await connection.OpenAsync(cancel);
        await using var command = new NpgsqlCommand(sql, connection);
        await command.ExecuteNonQueryAsync(cancel);
    }

    /// <summary>Starts a container, or fails with a message that says Docker is needed.</summary>
    public static async Task StartAsync(PostgreSqlContainer container)
    {
        try
        {
            await container.StartAsync(TestContext.Current.CancellationToken);
        }
        catch (DockerUnavailableException e)
        {
            throw new InvalidOperationException(
                "The website API integration tests need Docker to run PostgreSQL. Start Docker and run them again.", e);
        }
    }

    private static async Task MigrateAsync(string connectionString)
    {
        var options = new DbContextOptionsBuilder<AppDbContext>().UseNpgsql(connectionString).WithIdentitySchema().Options;
        await using var db = new AppDbContext(options);
        await db.Database.MigrateAsync(TestContext.Current.CancellationToken);
    }
}

/// <summary>
/// Tells the <see cref="PostgresFixture"/> that a test has ended. On the whole assembly, so no test
/// class has to remember to.
/// </summary>
[AttributeUsage(AttributeTargets.Assembly)]
public sealed class ReleaseTestDatabasesAttribute : BeforeAfterTestAttribute
{
    public override void After(MethodInfo methodUnderTest, IXunitTest test) => PostgresFixture.TestEnded(test.UniqueID);
}
