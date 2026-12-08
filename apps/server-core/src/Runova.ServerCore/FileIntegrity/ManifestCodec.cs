using System.IO.Compression;
using System.Text.Json;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// A manifest as stored (T032): one gzipped JSON array per release, so a tree of tens of thousands
/// of files is one row of a few megabytes at most rather than a row per file.
/// </summary>
internal static class ManifestCodec
{
    public static byte[] Write<T>(IReadOnlyList<T> items)
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Optimal, leaveOpen: true))
        {
            JsonSerializer.Serialize(gzip, items, CoreJson.Options);
        }

        return buffer.ToArray();
    }

    public static IReadOnlyList<ManifestEntry> Read(byte[] data) => Read<ManifestEntry>(data);

    public static IReadOnlyList<T> Read<T>(byte[] data)
    {
        ArgumentNullException.ThrowIfNull(data);
        using var gzip = new GZipStream(new MemoryStream(data), CompressionMode.Decompress);
        return JsonSerializer.Deserialize<T[]>(gzip, CoreJson.Options) ?? [];
    }
}
