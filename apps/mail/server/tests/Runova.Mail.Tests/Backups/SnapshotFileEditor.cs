using System.Formats.Tar;
using System.IO.Compression;
using Microsoft.Data.Sqlite;
using Runova.Mail.Backups;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Backups;

/// <summary>Opens a snapshot with its key, so a test can change what is in it and close it again.</summary>
internal static class SnapshotFileEditor
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public static async Task<Dictionary<string, byte[]>> OpenAsync(byte[] snapshot, string key)
    {
        await using var content = new ObjectCipher(RecoveryKey.Parse(key)!).Decrypt(Snapshots.SealedAs, new MemoryStream(snapshot));
        await using var zip = new GZipStream(content, CompressionMode.Decompress);
        await using var tar = new TarReader(zip);
        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        while (await tar.GetNextEntryAsync(cancellationToken: Cancel) is { } entry)
        {
            using var copy = new MemoryStream();
            await entry.DataStream!.CopyToAsync(copy, Cancel);
            files[entry.Name] = copy.ToArray();
        }

        return files;
    }

    public static async Task<byte[]> CloseAsync(IEnumerable<KeyValuePair<string, byte[]>> files, string key, params TarEntry[] more)
    {
        using var packed = new MemoryStream();
        await using (var zip = new GZipStream(packed, CompressionLevel.Fastest, leaveOpen: true))
        await using (var tar = new TarWriter(zip))
        {
            foreach (var (name, content) in files)
            {
                await tar.WriteEntryAsync(new PaxTarEntry(TarEntryType.RegularFile, name) { DataStream = new MemoryStream(content) }, Cancel);
            }

            foreach (var entry in more)
            {
                await tar.WriteEntryAsync(entry, Cancel);
            }
        }

        return await SealAsync(packed, key);
    }

    /// <summary>A snapshot with more pieces after the archive, which has ended before them.</summary>
    public static async Task<byte[]> LongerAsync(byte[] snapshot, string key)
    {
        using var packed = new MemoryStream();
        await using (var content = new ObjectCipher(RecoveryKey.Parse(key)!).Decrypt(Snapshots.SealedAs, new MemoryStream(snapshot)))
        {
            await content.CopyToAsync(packed, Cancel);
        }

        await packed.WriteAsync(new byte[3 * ObjectCipher.ChunkSize], Cancel);
        return await SealAsync(packed, key);
    }

    private static async Task<byte[]> SealAsync(MemoryStream packed, string key)
    {
        packed.Position = 0;
        using var sealedCopy = new MemoryStream();
        await new ObjectCipher(RecoveryKey.Parse(key)!).Encrypt(Snapshots.SealedAs, packed).CopyToAsync(sealedCopy, Cancel);
        return sealedCopy.ToArray();
    }

    /// <summary>The first column of what some SQL of the test's own finds.</summary>
    public static async Task<List<string>> ReadAsync(byte[] database, string sql)
    {
        var found = new List<string>();
        await WithAsync(database, async connection =>
        {
            await using var command = connection.CreateCommand();
            command.CommandText = sql;
            await using var reader = await command.ExecuteReaderAsync(Cancel);
            while (await reader.ReadAsync(Cancel))
            {
                found.Add(reader.GetString(0));
            }
        });
        return found;
    }

    /// <summary>The database after some SQL of the test's own.</summary>
    public static Task<byte[]> ChangedAsync(byte[] database, string sql) => WithAsync(database, async connection =>
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        await command.ExecuteNonQueryAsync(Cancel);
    });

    private static async Task<byte[]> WithAsync(byte[] database, Func<SqliteConnection, Task> use)
    {
        var path = Path.Combine(Path.GetTempPath(), "runova-mail-tests", Guid.NewGuid().ToString("N") + ".db");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        await File.WriteAllBytesAsync(path, database, Cancel);
        await using (var connection = new SqliteConnection($"Data Source={path};Pooling=False"))
        {
            await connection.OpenAsync(Cancel);
            await use(connection);
        }

        var changed = await File.ReadAllBytesAsync(path, Cancel);
        File.Delete(path);
        return changed;
    }
}
