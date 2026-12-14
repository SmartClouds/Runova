using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Runova.Mail.Backups;
using Runova.Mail.Data;
using Runova.Mail.Hosting;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Backups;

/// <summary>A new version starts on the data of an old one, or the other way round.</summary>
public sealed class UpdatingTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>A server's data with the database as the version before had it.</summary>
    private static async Task<MailFactory> StoppedAsync(string change)
    {
        var factory = new MailFactory { KeepsData = true };
        await factory.SignedInAsync(MailFactory.OwnerEmail, Security.MailRoles.Owner);
        await factory.WithDbAsync(async db =>
        {
            if (change.Length > 0)
            {
                // The words are this test's own.
                return await db.Database.ExecuteSqlRawAsync(change, Cancel);
            }

            await db.Database.MigrateAsync(db.Database.GetMigrations().SkipLast(1).Last(), Cancel);
            return 0;
        });
        await factory.DisposeAsync();
        return new MailFactory { DataDirectory = factory.DataDirectory, Store = factory.Store, Time = factory.Time };
    }

    [Fact]
    public async Task The_database_is_kept_before_a_new_version_changes_it()
    {
        await using var next = await StoppedAsync(string.Empty);
        next.CreateClient();

        Assert.Empty(await next.WithDbAsync(db => db.Database.GetPendingMigrationsAsync(Cancel)));
        var snapshots = next.Services.GetRequiredService<Snapshots>();
        var kept = Assert.Single(snapshots.List());
        var files = await SnapshotFileEditor.OpenAsync(
            await File.ReadAllBytesAsync(snapshots.Find(kept.Name)!, Cancel), RecoveryKey.Format(await snapshots.KeyAsync(Cancel)));
        var before = await SnapshotFileEditor.ReadAsync(files["mail.db"], "SELECT MigrationId FROM __EFMigrationsHistory");
        Assert.Equal((await next.WithDbAsync(db => db.Database.GetAppliedMigrationsAsync(Cancel))).SkipLast(1), before);
        await next.SignInAsync(MailFactory.OwnerEmail);
    }

    [Fact]
    public async Task The_same_version_again_makes_no_backup()
    {
        await using var next = await StoppedAsync("UPDATE Users SET DisplayName = 'Kim'");
        next.CreateClient();

        Assert.Empty(next.Services.GetRequiredService<Snapshots>().List());
    }

    /// <summary>An old version would read the new tables wrong, or write what the new one cannot read.</summary>
    [Fact]
    public async Task An_old_version_does_not_start_on_newer_data()
    {
        await using var next = await StoppedAsync("INSERT INTO __EFMigrationsHistory VALUES ('29990101000000_Later', '99')");

        var refused = Assert.ThrowsAny<Exception>(() => next.CreateClient());

        Assert.Contains("newer version", refused.Message, StringComparison.Ordinal);
        Assert.Contains("runova-mail restore", refused.Message, StringComparison.Ordinal);
    }

    /// <summary>Whoever did the update puts the old version back, and needs nothing else.</summary>
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task An_update_that_never_started_is_undone_by_the_old_version(bool stoppedWhileUndoing)
    {
        await using var next = await StoppedAsync("INSERT INTO __EFMigrationsHistory VALUES ('29990101000000_Later', '99')");
        var paths = new MailPaths(new ConfigurationBuilder().AddInMemoryCollection([new(MailPaths.DataDirectoryKey, next.DataDirectory)]).Build());
        var before = Path.Combine(Directory.CreateDirectory(paths.UnfinishedUpdate).FullName, "mail.db");
        MailDatabase.ReleasePool(paths.Database);
        File.Copy(paths.Database, before);
        await ChangeAsync(before, "DELETE FROM __EFMigrationsHistory WHERE MigrationId LIKE '2999%'; UPDATE Users SET DisplayName = 'Before'");
        if (stoppedWhileUndoing)
        {
            File.Delete(paths.Database);
        }

        next.CreateClient();

        Assert.Equal("Before", await next.WithDbAsync(db => db.Users.Select(user => user.DisplayName).SingleAsync(Cancel)));
        Assert.False(Directory.Exists(paths.UnfinishedUpdate));
        Assert.Equal(stoppedWhileUndoing ? 0 : 1, Directory.GetDirectories(next.DataDirectory, "failed-update-*").Length);
        await next.SignInAsync(MailFactory.OwnerEmail);
    }

    [Fact]
    public async Task Once_a_new_version_runs_there_is_no_silent_way_back()
    {
        await using var next = await StoppedAsync(string.Empty);
        var seen = false;
        next.More = services => services.AddHostedService(provider => new Look(() =>
            seen = File.Exists(Path.Combine(provider.GetRequiredService<MailPaths>().UnfinishedUpdate, "mail.db"))));

        next.CreateClient();

        Assert.True(seen, "It has to be there while the new version starts.");
        Assert.False(Directory.Exists(next.Services.GetRequiredService<MailPaths>().UnfinishedUpdate));
    }

    private static async Task ChangeAsync(string database, string change)
    {
        await using var connection = new SqliteConnection($"Data Source={database};Pooling=False");
        await connection.OpenAsync(Cancel);
        await using var command = connection.CreateCommand();
        // The words are this file's own.
        command.CommandText = change;
        await command.ExecuteNonQueryAsync(Cancel);
    }

    private sealed class Look(Action look) : IHostedService
    {
        public Task StartAsync(CancellationToken cancellationToken)
        {
            look();
            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    }
}
