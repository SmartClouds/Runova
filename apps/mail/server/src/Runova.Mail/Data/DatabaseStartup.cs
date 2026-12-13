using Microsoft.EntityFrameworkCore;
using Runova.Mail.Hosting;

namespace Runova.Mail.Data;

/// <summary>Migrates the database before the server listens, so "healthy" means it is usable.</summary>
internal sealed class DatabaseStartup(IDbContextFactory<MailDbContext> contexts, MailPaths paths) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await MailDatabase.PrepareAsync(db, paths.Database, cancellationToken);
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
