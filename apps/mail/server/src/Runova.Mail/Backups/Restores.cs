using System.Formats.Tar;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Hosting;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

/// <summary>A backup can not be restored, in words for whoever tries.</summary>
internal sealed class RestoreException(string message, int missing = 0, Exception? inner = null) : Exception(message, inner)
{
    /// <summary>How many of its mail files are nowhere to be found.</summary>
    public int Missing { get; } = missing;
}

/// <summary>Where a restore is. <c>Step</c> is <c>snapshot</c>, <c>files</c> or <c>ready</c>.</summary>
internal sealed record RestoreProgress(string Step, int Done, int Total);

/// <summary>
/// Gets the data of a backup ready beside the running server's own, having checked every part of it.
/// Nothing in use is touched. The next start puts it in place (<see cref="TakeOver(string, Action?)"/>)
/// and keeps what was there before.
/// </summary>
internal sealed partial class Restores(MailPaths paths, IObjectStore store, OpenPlace open, TimeProvider time)
{
    private const string NewFolder = "restore.new";
    private const string ReadyFolder = "restore.ready";
    private const string BeforeFile = "before";
    private const string KeysFolder = "keys";
    private const int AtOnce = 4;
    private const int MaxManifest = 64 * 1024;

    /// <summary>
    /// Goes on top of every mailbox's revision. The server before went on counting after the backup, and a
    /// phone that has seen a number must never see it again for something else.
    /// </summary>
    private const long RevisionJump = 1_000_000;

    /// <param name="sealedSnapshot">The snapshot as it was stored.</param>
    /// <param name="key">The recovery key.</param>
    /// <param name="place">Where the mail files are, or null to ask the place the backup itself names.</param>
    /// <param name="allowMissing">Goes on without mail files that are gone or damaged.</param>
    /// <param name="progress">Hears how far it is.</param>
    /// <param name="cancellationToken">Stops it. Nothing stays behind.</param>
    /// <returns>How many mail files are missing.</returns>
    /// <exception cref="RestoreException"></exception>
    public async Task<int> StageAsync(
        Stream sealedSnapshot, byte[] key, IObjectStore? place, bool allowMissing, Action<RestoreProgress>? progress, CancellationToken cancellationToken)
    {
        PrivateFiles.CreateDirectory(paths.DataDirectory);
        Delete(NewFolder);
        using var work = new DatabaseCopy(PathOf(NewFolder));
        progress?.Invoke(new RestoreProgress("snapshot", 0, 0));
        await UnpackAsync(sealedSnapshot, key, work, cancellationToken);
        int missing;
        await using (var db = work.Open())
        {
            await CheckAsync(db, cancellationToken);
            var keys = DataProtectionProvider.Create(
                new DirectoryInfo(Path.Combine(work.Directory, KeysFolder)), builder => builder.SetApplicationName(FrozenIdentifiers.DataProtectionApplicationName));
            var secrets = await SecretsAsync(db, keys, cancellationToken);
            await FitInAsync(db, time.GetUtcNow(), cancellationToken);
            missing = await FetchFilesAsync(db, secrets, place, progress, cancellationToken);
        }

        if (missing > 0 && !allowMissing)
        {
            throw new RestoreException($"{missing} mail {(missing == 1 ? "file" : "files")} of this backup can not be found or are damaged. You can restore it without them.", missing);
        }

        MailDatabase.ReleasePool(work.Database);
        await File.WriteAllTextAsync(
            Path.Combine(work.Directory, BeforeFile), "before-restore-" + time.GetUtcNow().UtcDateTime.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture), cancellationToken);
        Delete(ReadyFolder);
        Directory.Move(work.Directory, PathOf(ReadyFolder));
        progress?.Invoke(new RestoreProgress("ready", 0, 0));
        return missing;
    }

    /// <summary>Throws away what is ready, so the next start changes nothing.</summary>
    public void Discard() => Delete(ReadyFolder);

    /// <summary>
    /// Puts data that is ready in the place of the server's own. Runs before anything opens the
    /// database. When it is stopped anywhere, the next start goes on from there.
    /// </summary>
    /// <param name="dataDirectory">The server's data folder.</param>
    /// <param name="beforeEach">Runs before each step, for a test to stop it there.</param>
    /// <returns>False when nothing was ready.</returns>
    public static bool TakeOver(string dataDirectory, Action? beforeEach = null)
    {
        var ready = Path.Combine(dataDirectory, ReadyFolder);
        if (!Directory.Exists(ready))
        {
            return false;
        }

        void Step(Action action)
        {
            beforeEach?.Invoke();
            action();
        }

        var (newDatabase, newKeys) = (Path.Combine(ready, MailDatabase.FileName), Path.Combine(ready, KeysFolder));
        if (File.Exists(newDatabase) || Directory.Exists(newKeys))
        {
            var before = Path.Combine(dataDirectory, Path.GetFileName(File.ReadAllText(Path.Combine(ready, BeforeFile)).Trim()));
            Step(() => PrivateFiles.CreateDirectory(before));
            if (File.Exists(newDatabase))
            {
                // The database itself goes last: the old log beside a new database would be read into it.
                foreach (var name in new[] { MailDatabase.FileName + "-wal", MailDatabase.FileName + "-shm", MailDatabase.FileName })
                {
                    var old = Path.Combine(dataDirectory, name);
                    if (File.Exists(old))
                    {
                        Step(() => File.Move(old, Path.Combine(before, name)));
                    }
                }

                Step(() => File.Move(newDatabase, Path.Combine(dataDirectory, MailDatabase.FileName)));
            }

            var keys = Path.Combine(dataDirectory, KeysFolder);
            if (Directory.Exists(keys))
            {
                Step(() => Directory.Move(keys, Path.Combine(before, KeysFolder)));
            }

            Step(() => Directory.Move(newKeys, keys));
        }

        Step(() => Directory.Delete(ready, recursive: true));
        return true;
    }

    /// <summary>
    /// Changes what can not simply go on where the backup stopped: phones start over, everybody signs in
    /// again, and mail that was about to go out waits for a person, as it may have gone since.
    /// </summary>
    internal static async Task FitInAsync(MailDbContext db, DateTimeOffset now, CancellationToken cancellationToken)
    {
        await db.Mailboxes.ExecuteUpdateAsync(
            set => set.SetProperty(m => m.ForgottenBefore, m => m.Revision + RevisionJump).SetProperty(m => m.Revision, m => m.Revision + RevisionJump), cancellationToken);
        await db.Sessions.ExecuteDeleteAsync(cancellationToken);
        var due = now.ToUnixTimeMilliseconds();
        var unsure = db.Outgoing.Where(o => o.DueAt <= due || o.FirstTriedAt != null);
        await db.Messages
            .Where(m => (m.SendState == SendStates.Scheduled || m.SendState == SendStates.Sending) && unsure.Any(o => o.Id == m.Id))
            .ExecuteUpdateAsync(
                set => set.SetProperty(m => m.SendState, SendStates.Failed)
                    .SetProperty(m => m.SendAt, (long?)null)
                    .SetProperty(m => m.SendProblem, "The server was restored from a backup. This message may have gone out already. Ask before you send it again."),
                cancellationToken);
        await unsure.ExecuteUpdateAsync(set => set.SetProperty(o => o.DueAt, (long?)null), cancellationToken);
    }

    private static RestoreException Damaged(Exception? inner = null) => new("The backup is damaged, or this is not its recovery key.", inner: inner);

    private static RestoreException NotOne() => new("This is not a backup of Runova Mail.");

    private static RestoreException TooNew() => new("This backup was made by a newer version of Runova Mail. Update this server first.");

    private static async Task UnpackAsync(Stream sealedSnapshot, byte[] key, DatabaseCopy work, CancellationToken cancellationToken)
    {
        SnapshotManifest? manifest = null;
        PrivateFiles.CreateDirectory(Path.Combine(work.Directory, KeysFolder));
        try
        {
            await using var content = new ObjectCipher(key).Decrypt(Snapshots.SealedAs, sealedSnapshot);
            await using (var zip = new GZipStream(content, CompressionMode.Decompress, leaveOpen: true))
            await using (var tar = new TarReader(zip))
            {
                while (await tar.GetNextEntryAsync(copyData: false, cancellationToken) is { } entry)
                {
                    if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile))
                    {
                        throw NotOne();
                    }

                    if (entry.Name == Snapshots.ManifestEntry)
                    {
                        manifest = await ReadManifestAsync(entry, cancellationToken);
                    }
                    else if (entry.Name == MailDatabase.FileName || KeyEntry().IsMatch(entry.Name))
                    {
                        // Both are names of ours, and one that comes twice fails here.
                        var path = Path.Combine(work.Directory, entry.Name);
                        await using var file = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
                        PrivateFiles.Restrict(path);
                        await (entry.DataStream ?? Stream.Null).CopyToAsync(file, cancellationToken);
                    }
                    else
                    {
                        throw NotOne();
                    }
                }
            }

            // The last piece says whether it is all there, and the archive may end before it.
            await content.CopyToAsync(Stream.Null, cancellationToken);
        }
        catch (Exception error) when (error is ObjectDamagedException or InvalidDataException or EndOfStreamException or FormatException or JsonException)
        {
            throw Damaged(error);
        }

        if (manifest is null || !File.Exists(work.Database) || !Directory.EnumerateFiles(Path.Combine(work.Directory, KeysFolder)).Any())
        {
            throw NotOne();
        }
    }

    private static async Task<SnapshotManifest> ReadManifestAsync(TarEntry entry, CancellationToken cancellationToken)
    {
        if (entry.DataStream is null || entry.Length > MaxManifest)
        {
            throw NotOne();
        }

        var manifest = await JsonSerializer.DeserializeAsync<SnapshotManifest>(entry.DataStream, cancellationToken: cancellationToken);
        return manifest?.Format switch
        {
            SnapshotManifest.CurrentFormat => manifest,
            > SnapshotManifest.CurrentFormat => throw TooNew(),
            _ => throw NotOne(),
        };
    }

    /// <summary>Whole, of a version this server knows, brought up to date, and with somebody in charge.</summary>
    private static async Task CheckAsync(MailDbContext db, CancellationToken cancellationToken)
    {
        db.Database.SetCommandTimeout(TimeSpan.FromHours(2));
        try
        {
            if (await db.Database.SqlQueryRaw<string>("SELECT integrity_check AS Value FROM pragma_integrity_check").FirstAsync(cancellationToken) != "ok")
            {
                throw Damaged();
            }

            var applied = (await db.Database.GetAppliedMigrationsAsync(cancellationToken)).ToList();
            if (applied.Except(db.Database.GetMigrations()).Any())
            {
                throw TooNew();
            }

            if (applied.Count == 0)
            {
                throw NotOne();
            }

            await db.Database.MigrateAsync(cancellationToken);
            if (!await db.Users.AnyAsync(u => u.Role == MailRoles.Owner && u.DisabledAt == null, cancellationToken))
            {
                throw new RestoreException("There is no owner in this backup who could sign in.");
            }
        }
        catch (SqliteException error)
        {
            throw Damaged(error);
        }
    }

    /// <summary>Opens every secret once, which only the right keys can.</summary>
    private static async Task<OpenedSecrets> SecretsAsync(MailDbContext db, IDataProtectionProvider keys, CancellationToken cancellationToken)
    {
        ObjectCipher? cipher = null;
        string? placeKey = null;
        try
        {
            foreach (var secret in await db.Secrets.AsNoTracking().ToListAsync(cancellationToken))
            {
                if (secret.Name == MailFiles.KeyName)
                {
                    cipher = MailFiles.Open(keys, secret);
                    continue;
                }

                var value = ServerSecrets.Open(keys, secret);
                placeKey = secret.Name == BackupPlaces.SecretName ? value : placeKey;
            }
        }
        catch (Exception error) when (error is CryptographicException or InvalidOperationException)
        {
            throw new RestoreException("The keys in this backup do not open what is in it.", inner: error);
        }

        return new OpenedSecrets(cipher, placeKey);
    }

    private async Task<int> FetchFilesAsync(
        MailDbContext db, OpenedSecrets secrets, IObjectStore? place, Action<RestoreProgress>? progress, CancellationToken cancellationToken)
    {
        // The place the backup itself was sent to may have what this server's store has not.
        FolderStore? own = null;
        if (place is null && secrets.PlaceKey is { } placeKey && await db.BackupSetups.AsNoTracking().SingleOrDefaultAsync(cancellationToken) is { Endpoint: not null } setup)
        {
            place = own = new FolderStore(open(BackupMapper.ToOptions(setup, placeKey)), setup.Folder);
        }

        using (own)
        {
            var total = await MailFileNames.CountAsync(db, cancellationToken);
            var (done, missing) = (0, 0);
            void Count() => progress?.Invoke(new RestoreProgress("files", Interlocked.Increment(ref done), total));
            progress?.Invoke(new RestoreProgress("files", 0, total));
            await Parallel.ForEachAsync(
                MailFileNames.MissingAsync(db, store, _ => Count(), null, cancellationToken),
                new ParallelOptions { MaxDegreeOfParallelism = AtOnce, CancellationToken = cancellationToken },
                async (name, token) =>
                {
                    if (place is null || !await FetchAsync(name, place, secrets.Cipher, isNamed: own is null, token))
                    {
                        Interlocked.Increment(ref missing);
                    }

                    Count();
                });
            return missing;
        }
    }

    /// <param name="isNamed">Somebody named this place, so it not answering is theirs to hear about.</param>
    private async Task<bool> FetchAsync(string name, IObjectStore place, ObjectCipher? cipher, bool isNamed, CancellationToken cancellationToken)
    {
        var whole = new MemoryStream();
        try
        {
            await using var content = await place.OpenAsync(name, cancellationToken);
            if (content is null || cipher is null)
            {
                return false;
            }

            await content.CopyToAsync(whole, cancellationToken);
            whole.Position = 0;
            // Opened once here, or a damaged one would only be noticed by whoever opens the message.
            await using var opened = cipher.Decrypt(name, new MemoryStream(whole.GetBuffer(), 0, (int)whole.Length, writable: false));
            await opened.CopyToAsync(Stream.Null, cancellationToken);
        }
        catch (ObjectDamagedException)
        {
            return false;
        }
        catch (ObjectStoreUnavailableException) when (!isNamed)
        {
            return false;
        }

        await store.PutAsync(name, whole, whole.Length, cancellationToken);
        return true;
    }

    private string PathOf(string folder) => Path.Combine(paths.DataDirectory, folder);

    private void Delete(string folder)
    {
        if (Directory.Exists(PathOf(folder)))
        {
            MailDatabase.ReleasePool(MailDatabase.PathIn(PathOf(folder)));
            Directory.Delete(PathOf(folder), recursive: true);
        }
    }

    [GeneratedRegex(@"^keys/(key|revocation)-[0-9A-Za-z-]{1,80}\.xml\z", RegexOptions.CultureInvariant)]
    private static partial Regex KeyEntry();

    private sealed record OpenedSecrets(ObjectCipher? Cipher, string? PlaceKey);
}
