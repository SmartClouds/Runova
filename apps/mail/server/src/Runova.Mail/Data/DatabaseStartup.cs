using Microsoft.EntityFrameworkCore;
using Runova.Mail.Backups;
using Runova.Mail.Hosting;

namespace Runova.Mail.Data;

/// <summary>Migrates the database before the server listens, so "healthy" means it is usable.</summary>
internal sealed partial class DatabaseStartup(
    IDbContextFactory<MailDbContext> contexts, MailPaths paths, Snapshots snapshots, ILogger<DatabaseStartup> logger) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        if (File.Exists(paths.Database))
        {
            await CheckVersionAsync(db, cancellationToken);
        }

        await MailDatabase.PrepareAsync(db, paths.Database, cancellationToken);
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    /// <summary>Keeps a database of an older version as it is, before this one changes it. Whoever does the update can forget to.</summary>
    private async Task CheckVersionAsync(MailDbContext db, CancellationToken cancellationToken)
    {
        var applied = (await db.Database.GetAppliedMigrationsAsync(cancellationToken)).ToList();
        var known = db.Database.GetMigrations().ToList();
        if (applied.Except(known).Any())
        {
            throw new InvalidOperationException(
                "A newer version of Runova Mail has used this data, and this version can not read it. Install the newer version again, "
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
        }
        catch (BackupException error)
        {
            // Mail that does not come in is worse than an update without a way back.
            LogNotKept(logger, error.Message);
        }
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Before the update the database was kept as {Name}.")]
    private static partial void LogKept(ILogger logger, string name);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The database is updated without a backup. {Problem}")]
    private static partial void LogNotKept(ILogger logger, string problem);
}
