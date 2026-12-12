using System.Net;
using Hangfire;
using Hangfire.Storage;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Jobs;
using Runova.Website.Core.Identity;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Jobs;

public sealed class HangfireTests(PostgresFixture postgres) : IDisposable
{
    private const string Dashboard = "/hangfire";

    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task The_dashboard_answers_401_when_signed_out()
    {
        var response = await _factory.CreateApiClient().GetAsync(Dashboard);

        await ProblemAssert.IsProblemAsync(response, HttpStatusCode.Unauthorized, ProblemAssert.Type("unauthorized"), Dashboard);
    }

    [Fact]
    public async Task The_dashboard_answers_403_for_an_Editor()
    {
        var editor = await TestUsers.SignedInClientAsync(_factory, await TestUsers.CreateAsync(_factory.Services, Roles.Editor));

        var response = await editor.GetAsync(Dashboard);

        await ProblemAssert.IsProblemAsync(response, HttpStatusCode.Forbidden, ProblemAssert.Type("forbidden"), Dashboard);
    }

    [Theory]
    [InlineData(Dashboard)]
    [InlineData(Dashboard + "/recurring")]
    public async Task The_dashboard_answers_200_for_an_Admin(string path)
    {
        var admin = await TestUsers.SignedInClientAsync(_factory, await TestUsers.CreateAsync(_factory.Services, Roles.Admin));

        var response = await admin.GetAsync(path);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/html", response.Content.Headers.ContentType?.MediaType);
    }

    [Fact]
    public void The_registry_schedules_every_recurring_job_on_start()
    {
        using var connection = _factory.Services.GetRequiredService<JobStorage>().GetConnection();

        var jobs = connection.GetRecurringJobs().Select(j => KeyValuePair.Create(j.Id, j.Cron)).OrderBy(j => j.Key);

        Assert.Equal(RecurringJobRegistry.Schedules.OrderBy(j => j.Key), jobs);
        Assert.Equal("0 * * * *", RecurringJobRegistry.Schedules[RecurringJobRegistry.InvitationsCleanup]);
    }

    /// <summary>
    /// Hangfire keeps one "current" storage for the whole process. Hosts that start at once must
    /// not end up on each other's, or a job goes into another test's database.
    /// </summary>
    [Fact]
    public async Task Hosts_that_start_at_once_each_queue_jobs_in_their_own_database()
    {
        var databases = new List<string>();
        for (var i = 0; i < 6; i++)
        {
            databases.Add(await postgres.CreateDatabaseAsync());
        }

        var factories = databases.ConvertAll(database => new WebsiteApiFactory(database));
        try
        {
            await Task.WhenAll(factories.Select(factory => Task.Run(
                () => factory.Services.GetRequiredService<IBackgroundJobClient>().Enqueue<IdempotencyPurgeJob>(job => job.RunAsync(CancellationToken.None)),
                TestContext.Current.CancellationToken)));

            foreach (var database in databases)
            {
                Assert.Equal(1, await CountJobsAsync(database));
            }
        }
        finally
        {
            factories.ForEach(factory => factory.Dispose());
        }
    }

    private static async Task<long> CountJobsAsync(string database)
    {
        var cancel = TestContext.Current.CancellationToken;
        await using var connection = new NpgsqlConnection(database);
        await connection.OpenAsync(cancel);
        await using var command = new NpgsqlCommand("SELECT count(*) FROM hangfire.job", connection);
        return (long)(await command.ExecuteScalarAsync(cancel))!;
    }
}
