using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace Runova.Mail.Data;

/// <summary>
/// Where the database lives and how it is opened. Write-ahead logging lets readers carry on while
/// one writer works, and a write transaction takes SQLite's write lock as it begins, so a read and
/// the write that depends on it can not be split.
/// </summary>
internal static class MailDatabase
{
    public const string FileName = "mail.db";

    private const int BusyTimeoutSeconds = 30;

    public static string PathIn(string dataDirectory) => Path.Combine(dataDirectory, FileName);

    public static string ConnectionString(string path) => new SqliteConnectionStringBuilder
    {
        DataSource = path,
        Mode = SqliteOpenMode.ReadWriteCreate,
        Pooling = true,
        ForeignKeys = true,
        DefaultTimeout = BusyTimeoutSeconds,
    }.ToString();

    public static void Configure(DbContextOptionsBuilder options, string path) =>
        options.UseSqlite(ConnectionString(path));

    /// <summary>A BEGIN IMMEDIATE transaction: the write lock is held from the first statement until commit.</summary>
    public static async Task<IDbContextTransaction> BeginWriteAsync(this MailDbContext db, CancellationToken cancellationToken)
    {
        var connection = (SqliteConnection)db.Database.GetDbConnection();
        if (connection.State != System.Data.ConnectionState.Open)
        {
            await db.Database.OpenConnectionAsync(cancellationToken);
        }

        return await db.Database.UseTransactionAsync(connection.BeginTransaction(deferred: false), cancellationToken)
            ?? throw new InvalidOperationException("Could not start a write transaction.");
    }

    /// <summary>
    /// Closes the pooled connections to one file, so it can be moved or deleted. Never
    /// ClearAllPools: that can take back a connection another thread still uses (dotnet/efcore#39008).
    /// </summary>
    public static void ReleasePool(string path)
    {
        using var connection = new SqliteConnection(ConnectionString(path));
        SqliteConnection.ClearPool(connection);
    }

    /// <summary>Creates or upgrades the database, in write-ahead mode and readable by its owner alone.</summary>
    public static async Task PrepareAsync(MailDbContext db, string path, CancellationToken cancellationToken)
    {
        PrivateFiles.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(path))!);
        await db.Database.MigrateAsync(cancellationToken);
        // Persistent in the file once set, so this does nothing after the first start.
        await db.Database.ExecuteSqlRawAsync("PRAGMA journal_mode=WAL;", cancellationToken);
        foreach (var file in new[] { path, path + "-wal", path + "-shm" })
        {
            PrivateFiles.Restrict(file);
        }
    }
}

/// <summary>Files and folders that only the service's own user may read.</summary>
internal static class PrivateFiles
{
    public static void CreateDirectory(string directory)
    {
        if (OperatingSystem.IsWindows())
        {
            Directory.CreateDirectory(directory);
        }
        else if (!Directory.Exists(directory))
        {
            Directory.CreateDirectory(directory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }
    }

    public static void Restrict(string file)
    {
        if (!OperatingSystem.IsWindows() && File.Exists(file))
        {
            File.SetUnixFileMode(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }
    }
}
