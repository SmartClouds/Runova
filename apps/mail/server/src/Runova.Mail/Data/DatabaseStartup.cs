using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Backups;
using Runova.Mail.Hosting;

namespace Runova.Mail.Data;

/// <summary>
/// Migrates the database before the server listens, so "healthy" means it is usable. A version that
/// changed the database and never got to listen is undone by the old one, once that is back: nobody
/// has used the new database, so nothing is lost.
/// </summary>
internal sealed partial class DatabaseStartup(
    IDbContextFactory<MailDbContext> contexts, MailPaths paths, Snapshots snapshots, TimeProvider time, ILogger<DatabaseStartup> logger) : IHostedLifecycleService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        if (File.Exists(paths.Database))
        {
            await CheckVersionAsync(cancellationToken);
        }
        else if (File.Exists(Before))
        {
            // Stopped in the middle of going back.
            GoBack();
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await MailDatabase.PrepareAsync(db, paths.Database, cancellationToken);
    }

    /// <summary>The server listens now, so mail comes into the new database and there is no silent way back.</summary>
    public Task StartedAsync(CancellationToken cancellationToken)
    {
        if (Directory.Exists(paths.UnfinishedUpdate))
        {
            Directory.Delete(paths.UnfinishedUpdate, recursive: true);
        }

        return Task.CompletedTask;
    }

    public Task StartingAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task StoppingAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    public Task StoppedAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    private string Before => MailDatabase.PathIn(paths.UnfinishedUpdate);

    private void GoBack()
    {
        MailDatabase.ReleasePool(paths.Database);
        if (File.Exists(paths.Database))
        {
            var failed = Path.Combine(paths.DataDirectory, "failed-update-" + time.GetUtcNow().UtcDateTime.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture));
            PrivateFiles.CreateDirectory(failed);
            // The database itself goes last: its log beside the old database would be read into that.
            foreach (var path in (string[])[paths.Database + "-wal", paths.Database + "-shm", paths.Database])
            {
                if (File.Exists(path))
                {
                    File.Move(path, Path.Combine(failed, Path.GetFileName(path)));
                }
            }
        }

        File.Move(Before, paths.Database);
        Directory.Delete(paths.UnfinishedUpdate, recursive: true);
        LogUndone(logger);
    }

    /// <summary>Keeps a database of an older version as it is, before this one changes it. Whoever does the update can forget to.</summary>
    private async Task CheckVersionAsync(CancellationToken cancellationToken)
    {
        List<string> applied, known;
        await using (var db = await contexts.CreateDbContextAsync(cancellationToken))
        {
            applied = [.. await db.Database.GetAppliedMigrationsAsync(cancellationToken)];
            known = [.. db.Database.GetMigrations()];
        }

        if (applied.Except(known).Any())
        {
            if (File.Exists(Before))
            {
                GoBack();
                return;
            }

            throw new InvalidOperationException(
                "A newer version of Runova Mail has used this data, and this version cannot read it. Install the newer version again, "
                + "or go back to the backup from before the update with \"runova-mail restore\". \"runova-mail backups\" lists them.");
        }

        if (applied.Count == 0 || applied.Count == known.Count)
        {
            return;
        }

        try
        {
            using var copy = await snapshots.CopyAsync(cancellationToken);
            var kept = await snapshots.SealAsync(copy, cancellationToken);
            LogKept(logger, kept.Name);
            if (!File.Exists(Before))
            {
                MailDatabase.ReleasePool(copy.Database);
                PrivateFiles.CreateDirectory(paths.UnfinishedUpdate);
                File.Move(copy.Database, Before);
            }
        }
        catch (BackupException error)
        {
            // Mail that does not come in is worse than an update without a way back.
            LogNotKept(logger, error.Message);
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Before the update the database was kept as {Name}.")]
    private static partial void LogKept(ILogger logger, string name);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The update to a newer version did not finish, so the database is as it was before it.")]
    private static partial void LogUndone(ILogger logger);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The database is updated without a backup. {Problem}")]
    private static partial void LogNotKept(ILogger logger, string problem);
}
