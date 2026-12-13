using Microsoft.EntityFrameworkCore;

namespace Runova.Mail.Data;

/// <summary>How backups are set up and how the last one went. There is one row.</summary>
internal sealed class BackupSetup
{
    public const int OnlyId = 1;

    public int Id { get; set; } = OnlyId;

    /// <summary>Which server's backups these are. It comes along when one is restored.</summary>
    public Guid ServerId { get; set; } = Guid.CreateVersion7();

    /// <summary>Null while there is no place somewhere else.</summary>
    public string? Endpoint { get; set; }

    public string Region { get; set; } = string.Empty;

    public string Bucket { get; set; } = string.Empty;

    public string Folder { get; set; } = string.Empty;

    /// <summary>The name of the account there. Its secret is a <see cref="ServerSecret"/>.</summary>
    public string AccessKey { get; set; } = string.Empty;

    /// <summary>When an owner last looked at the recovery key. Before that, nobody can have written it down.</summary>
    public long? KeyShownAt { get; set; }

    public long? LastTriedAt { get; set; }

    /// <summary>When the last snapshot was made here.</summary>
    public long? LastRunAt { get; set; }

    /// <summary>When everything was last at the place somewhere else.</summary>
    public long? LastCompleteAt { get; set; }

    public string? LastProblem { get; set; }
}

/// <summary>A mail file at the other place that nothing here uses any more. Backups from before still name it.</summary>
internal sealed class BackupLeftover
{
    public string Name { get; set; } = string.Empty;

    /// <summary>When that was first noticed.</summary>
    public long Since { get; set; }
}

internal static class BackupSetupReading
{
    /// <summary>The one row, tracked. It is made the first time.</summary>
    public static async Task<BackupSetup> BackupSetupAsync(this MailDbContext db, CancellationToken cancellationToken)
    {
        if (await db.BackupSetups.SingleOrDefaultAsync(cancellationToken) is { } known)
        {
            return known;
        }

        // Two at once must not make two.
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (await db.BackupSetups.SingleOrDefaultAsync(cancellationToken) is not { } setup)
        {
            setup = new BackupSetup();
            db.BackupSetups.Add(setup);
            await db.SaveChangesAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        return setup;
    }
}
