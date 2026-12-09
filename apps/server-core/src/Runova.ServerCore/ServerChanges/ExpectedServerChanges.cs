using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Runova.ServerCore.Platform;

namespace Runova.ServerCore.ServerChanges;

/// <summary>
/// Runova is about to change a watched place itself (T037). Written before the file, so a check
/// that runs between the two never takes Runova's own change for an attacker's.
/// <list type="bullet">
/// <item>A path marker names one file and the SHA-256 of what Runova writes into it (null for a
/// removal). It covers a change of that file only while the file still holds exactly that, so
/// someone else's edit to the same file is never hidden by it.</item>
/// <item>A source marker names whole sources (units, SUID files, users) while Runova installs or
/// upgrades packages, which add those as they please.</item>
/// </list>
/// Either covers only changes whose file changed between CreatedAt and ExpiresAt.
/// </summary>
internal sealed record ExpectedServerChange(
    Guid Id,
    string? Path,
    string? Sha256,
    string[]? Sources,
    string Reason,
    string Actor,
    long CreatedAtMs,
    long ExpiresAtMs);

[JsonSerializable(typeof(ExpectedServerChange))]
[JsonSourceGenerationOptions(WriteIndented = false)]
internal sealed partial class ExpectedServerChangeJson : JsonSerializerContext;

/// <summary>
/// The markers, as files under the data folder: the SSH revert runs from a systemd timer with the
/// core stopped, and it writes markers too.
/// </summary>
internal sealed class ExpectedServerChanges(string dataDirectory, TimeProvider time)
{
    /// <summary>How long a path marker waits for the check to see its change.</summary>
    public static readonly TimeSpan PathWindow = TimeSpan.FromMinutes(15);

    /// <summary>Markers are kept this long past their end, then swept.</summary>
    public static readonly TimeSpan Keep = TimeSpan.FromDays(1);

    public const string Runova = "Runova";

    /// <summary>A path marker that covers whatever the file holds (the core's own unit, written by the installer).</summary>
    public const string AnyContent = "*";

    private static readonly UnixFileMode _folderMode = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute;

    public static string Folder(string dataDirectory) => System.IO.Path.Combine(dataDirectory, "server-changes", "expected");

    public static string HashOf(byte[] content) => Convert.ToHexStringLower(SHA256.HashData(content));

    public static string HashOf(string content) => HashOf(Encoding.UTF8.GetBytes(content));

    /// <summary>Runova will write <paramref name="content"/> to <paramref name="path"/> (null: remove it).</summary>
    public ExpectedServerChange ExpectFile(string path, byte[]? content, string reason, string actor = Runova) =>
        Write(dataDirectory, time, path, content is null ? null : HashOf(content), reason, actor);

    /// <summary>For the SSH revert, which runs outside the core with only the data folder.</summary>
    public static ExpectedServerChange Write(string dataDirectory, TimeProvider time, string path, string? sha256, string reason, string actor = Runova)
    {
        ArgumentNullException.ThrowIfNull(time);
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        var marker = new ExpectedServerChange(Guid.NewGuid(), path, sha256, null, reason, actor, now, now + (long)PathWindow.TotalMilliseconds);
        Save(dataDirectory, marker);
        return marker;
    }

    /// <summary>Runova starts work that adds to these sources as it likes (a package install); close it when the work ends.</summary>
    public ExpectedServerChange ExpectSources(string[] sources, string reason, TimeSpan longest, string actor = Runova)
    {
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        var marker = new ExpectedServerChange(Guid.NewGuid(), null, null, sources, reason, actor, now, now + (long)longest.TotalMilliseconds);
        Save(dataDirectory, marker);
        return marker;
    }

    /// <summary>The work is over: the marker covers changes up to a short while from now.</summary>
    public void Close(ExpectedServerChange marker, TimeSpan grace)
    {
        ArgumentNullException.ThrowIfNull(marker);
        Save(dataDirectory, marker with { ExpiresAtMs = time.GetUtcNow().ToUnixTimeMilliseconds() + (long)grace.TotalMilliseconds });
    }

    /// <summary>Every marker not yet swept. Those long past their end are removed on the way.</summary>
    public IReadOnlyList<ExpectedServerChange> All()
    {
        var folder = Folder(dataDirectory);
        if (!Directory.Exists(folder))
        {
            return [];
        }

        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        var markers = new List<ExpectedServerChange>();
        foreach (var file in Directory.EnumerateFiles(folder, "*.json"))
        {
            ExpectedServerChange? marker;
            try
            {
                marker = JsonSerializer.Deserialize(File.ReadAllText(file), ExpectedServerChangeJson.Default.ExpectedServerChange);
            }
            catch (Exception error) when (error is IOException or JsonException or UnauthorizedAccessException)
            {
                marker = null;
            }

            if (marker is null || marker.ExpiresAtMs + (long)Keep.TotalMilliseconds < now)
            {
                TryDelete(file);
                continue;
            }

            markers.Add(marker);
        }

        return markers;
    }

    /// <summary>
    /// Whether a marker covers a change of this source in this file: the file changed inside the
    /// marker's window and, for a path marker, holds exactly what Runova wrote.
    /// </summary>
    public static bool Covers(ExpectedServerChange marker, string source, string? file, long? changedAtMs, Func<string, string?> currentHash)
    {
        ArgumentNullException.ThrowIfNull(marker);
        ArgumentNullException.ThrowIfNull(currentHash);
        if (changedAtMs is not { } at || at < marker.CreatedAtMs || at > marker.ExpiresAtMs)
        {
            return false;
        }

        if (marker.Sources is { } sources)
        {
            return sources.Contains(source, StringComparer.Ordinal);
        }

        return file is not null && marker.Path == file && (marker.Sha256 == AnyContent || currentHash(file) == marker.Sha256);
    }

    private static void Save(string dataDirectory, ExpectedServerChange marker)
    {
        var folder = Folder(dataDirectory);
        if (OperatingSystem.IsWindows())
        {
            Directory.CreateDirectory(folder);
        }
        else
        {
            Directory.CreateDirectory(folder, _folderMode);
        }

        var target = System.IO.Path.Combine(folder, $"{marker.Id:N}.json");
        var temporary = target + ".tmp";
        File.WriteAllText(temporary, JsonSerializer.Serialize(marker, ExpectedServerChangeJson.Default.ExpectedServerChange));
        File.Move(temporary, target, overwrite: true);
    }

    private static void TryDelete(string file)
    {
        try
        {
            File.Delete(file);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            // Swept again next time.
        }
    }
}

/// <summary>
/// The core's system files, with a path marker written before every write to a watched place:
/// the firewall's files, cloudflared's unit, the apt sources and the rest go through here.
/// </summary>
internal sealed class ExpectingSystemFiles(ISystemFiles inner, ExpectedServerChanges expected) : ISystemFiles
{
    public string? ReadText(string path) => inner.ReadText(path);

    public bool Exists(string path) => inner.Exists(path);

    public void WriteText(string path, string content, UnixFileMode mode)
    {
        ArgumentNullException.ThrowIfNull(content);
        if (WatchedPaths.IsWatched(path))
        {
            expected.ExpectFile(path, Encoding.UTF8.GetBytes(content), $"Runova wrote {path}");
        }

        inner.WriteText(path, content, mode);
    }

    public void Delete(string path)
    {
        if (WatchedPaths.IsWatched(path))
        {
            expected.ExpectFile(path, null, $"Runova removed {path}");
        }

        inner.Delete(path);
    }
}

/// <summary>Whether a path is one the check reads, so a write to it needs a marker.</summary>
internal static class WatchedPaths
{
    private static readonly string[] _files =
    [
        UsersSource.PasswdPath, SudoGroupsSource.GroupPath, "/etc/sudoers", ShadowSource.ShadowPath, "/etc/crontab",
        PreloadSource.PreloadPath, "/etc/ssh/sshd_config",
    ];

    private static readonly string[] _folders =
    [
        "/etc/sudoers.d/", "/etc/cron.d/", "/etc/cron.hourly/", "/etc/cron.daily/", "/var/spool/cron/", UnitsSource.Folder + "/",
        "/etc/ssh/sshd_config.d/",
    ];

    public static bool IsWatched(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        return _files.Contains(path, StringComparer.Ordinal)
            || _folders.Any(folder => path.StartsWith(folder, StringComparison.Ordinal))
            || (path.EndsWith("/.ssh/authorized_keys", StringComparison.Ordinal) || path.EndsWith("/.ssh/authorized_keys2", StringComparison.Ordinal));
    }
}
