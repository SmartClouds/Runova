using System.Formats.Tar;
using System.IO.Compression;
using System.IO.Pipelines;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Hosting;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

/// <summary>A backup could not be made or read, in words for whoever is in charge.</summary>
internal sealed class BackupException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>What a snapshot says about itself. <c>Migration</c> is the newest one its database has.</summary>
internal sealed record SnapshotManifest(int Format, string Version, long MadeAt, string? Migration)
{
    public const int CurrentFormat = 1;
}

/// <summary>A sealed snapshot in the server's own folder.</summary>
internal sealed record SnapshotFile(string Name, DateTimeOffset At, long Size);

/// <summary>
/// The database and the keys that open what is sealed in it, in one sealed file. The database is
/// copied by SQLite itself, so the copy is one moment of it while the server goes on working.
/// </summary>
/// <remarks>The file is a gzipped tar with <c>manifest.json</c>, <c>mail.db</c> and <c>keys/</c>, sealed by
/// <see cref="ObjectCipher"/> under the recovery key.</remarks>
internal sealed class Snapshots(IDbContextFactory<MailDbContext> contexts, MailPaths paths, ServerSecrets secrets, TimeProvider time)
{
    public const string ManifestEntry = "manifest.json";
    public const string KeysEntry = "keys/";

    /// <summary>What <see cref="ObjectCipher"/> takes as the name. A file may be renamed, so its own name is no part of it.</summary>
    public const string SealedAs = "snapshot";

    private const string KeyName = "backup.recoveryKey";
    private const string WorkPrefix = "backup-work-";

    /// <summary>Left free after a copy, for the mail that comes meanwhile.</summary>
    private const long SpareBytes = 100L * 1024 * 1024;

    /// <summary>The one key all backups of this server are sealed with. Made the first time it is needed.</summary>
    public async Task<byte[]> KeyAsync(CancellationToken cancellationToken) =>
        Convert.FromHexString(await secrets.ReadOrMakeAsync(KeyName, cancellationToken));

    /// <summary>A copy of the database as it is now, in a folder that goes away with it.</summary>
    public async Task<DatabaseCopy> CopyAsync(CancellationToken cancellationToken)
    {
        // Made before the copy, so that the first backup has it too. A server restored without it would
        // go on with another key than the one somebody wrote down.
        await KeyAsync(cancellationToken);
        var size = new[] { paths.Database, paths.Database + "-wal" }.Where(File.Exists).Sum(path => new FileInfo(path).Length);
        if (new DriveInfo(paths.DataDirectory).AvailableFreeSpace < (size * 2) + SpareBytes)
        {
            throw new BackupException("The server's disk is too full to make a backup.");
        }

        var copy = new DatabaseCopy(Path.Combine(paths.DataDirectory, WorkPrefix + Guid.NewGuid().ToString("N")));
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            db.Database.SetCommandTimeout(TimeSpan.FromHours(2));
            await db.Database.ExecuteSqlAsync($"VACUUM INTO {copy.Database}", cancellationToken);
            PrivateFiles.Restrict(copy.Database);
            return copy;
        }
        catch
        {
            copy.Dispose();
            throw;
        }
    }

    /// <summary>Seals a copy into the folder of backups.</summary>
    public async Task<SnapshotFile> SealAsync(DatabaseCopy copy, CancellationToken cancellationToken)
    {
        var at = time.GetUtcNow();
        string? migration;
        await using (var db = copy.Open())
        {
            migration = (await db.Database.GetAppliedMigrationsAsync(cancellationToken)).LastOrDefault();
        }

        MailDatabase.ReleasePool(copy.Database);
        var work = Path.Combine(copy.Directory, "sealed");
        var pipe = new Pipe();
        var packing = PackAsync(pipe.Writer, copy, new SnapshotManifest(SnapshotManifest.CurrentFormat, MailApplication.Version, at.ToUnixTimeMilliseconds(), migration), cancellationToken);
        await using (var file = new FileStream(work, FileMode.CreateNew, FileAccess.Write, FileShare.None))
        {
            PrivateFiles.Restrict(work);
            await using var content = new ObjectCipher(await KeyAsync(cancellationToken)).Encrypt(SealedAs, pipe.Reader.AsStream());
            await content.CopyToAsync(file, cancellationToken);
            file.Flush(flushToDisk: true);
        }

        await packing;
        PrivateFiles.CreateDirectory(paths.Backups);
        var target = Path.Combine(paths.Backups, BackupName.At(at));
        File.Move(work, target, overwrite: true);
        return new SnapshotFile(Path.GetFileName(target), at, new FileInfo(target).Length);
    }

    /// <summary>The snapshots in the server's folder, newest first.</summary>
    public IReadOnlyList<SnapshotFile> List() => !Directory.Exists(paths.Backups)
        ? []
        :
        [
            .. new DirectoryInfo(paths.Backups).EnumerateFiles()
                .Select(file => BackupName.TimeOf(file.Name) is { } at && SizeOf(file) is { } size ? new SnapshotFile(file.Name, at, size) : null)
                .OfType<SnapshotFile>()
                .OrderByDescending(file => file.At),
        ];

    /// <summary>
    /// The size of a file, or null when it is gone. A backup that ends drops the old ones while someone may be
    /// listing them, and on Linux the size is only read after the folder was.
    /// </summary>
    internal static long? SizeOf(FileInfo file)
    {
        try
        {
            return file.Length;
        }
        catch (FileNotFoundException)
        {
            return null;
        }
    }

    /// <summary>The file of a snapshot, or null when there is none with this name.</summary>
    public string? Find(string? name) =>
        BackupName.TimeOf(name) is not null && Path.Combine(paths.Backups, name!) is var path && File.Exists(path) ? path : null;

    /// <summary>Those of the last days stay. They are for mistakes and updates, and the disk is the mail's.</summary>
    public void DropOld()
    {
        var all = List();
        var kept = Retention.Kept([.. all.Select(file => file.At)], time.GetUtcNow(), Retention.Days, weeks: 0, months: 0);
        foreach (var file in all.Where(file => !kept.Contains(file.At)))
        {
            File.Delete(Path.Combine(paths.Backups, file.Name));
        }
    }

    /// <summary>Takes away what a server that was stopped in the middle left unsealed.</summary>
    public void CleanUp()
    {
        if (Directory.Exists(paths.DataDirectory))
        {
            foreach (var directory in Directory.EnumerateDirectories(paths.DataDirectory, WorkPrefix + "*"))
            {
                Directory.Delete(directory, recursive: true);
            }
        }
    }

    private async Task PackAsync(PipeWriter writer, DatabaseCopy copy, SnapshotManifest manifest, CancellationToken cancellationToken)
    {
        Exception? failed = null;
        try
        {
            await using var zip = new GZipStream(writer.AsStream(leaveOpen: true), CompressionLevel.Fastest);
            await using var tar = new TarWriter(zip);
            await tar.WriteEntryAsync(
                new PaxTarEntry(TarEntryType.RegularFile, ManifestEntry) { DataStream = new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(manifest)) }, cancellationToken);
            foreach (var key in Directory.EnumerateFiles(paths.Keys, "*.xml"))
            {
                await AddAsync(tar, key, KeysEntry + Path.GetFileName(key), cancellationToken);
            }

            await AddAsync(tar, copy.Database, MailDatabase.FileName, cancellationToken);
        }
        catch (Exception error)
        {
            failed = error;
            throw;
        }
        finally
        {
            // Whoever reads the other end gets the error as well, and not a file that ends too soon.
            await writer.CompleteAsync(failed);
        }
    }

    /// <summary>Only the content. Whose file it was and when it was changed is nobody's business.</summary>
    private static async Task AddAsync(TarWriter tar, string path, string name, CancellationToken cancellationToken)
    {
        await using var content = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        await tar.WriteEntryAsync(new PaxTarEntry(TarEntryType.RegularFile, name) { DataStream = content }, cancellationToken);
    }
}

/// <summary>A database file in a folder of its own, which is deleted with it.</summary>
internal sealed class DatabaseCopy : IDisposable
{
    public DatabaseCopy(string directory)
    {
        Directory = directory;
        PrivateFiles.CreateDirectory(directory);
    }

    public string Directory { get; }

    public string Database => MailDatabase.PathIn(Directory);

    public MailDbContext Open()
    {
        var options = new DbContextOptionsBuilder<MailDbContext>();
        MailDatabase.Configure(options, Database);
        return new MailDbContext(options.Options);
    }

    public void Dispose()
    {
        MailDatabase.ReleasePool(Database);
        if (System.IO.Directory.Exists(Directory))
        {
            System.IO.Directory.Delete(Directory, recursive: true);
        }
    }
}
