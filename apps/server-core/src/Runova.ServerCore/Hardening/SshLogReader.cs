using System.Globalization;
using System.IO.Hashing;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Runova.ServerCore.Execution;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// Where the SSH log reader stopped: the journald cursor of the last entry it took and that
/// entry's time (to fall back on when journald no longer knows the cursor), or the syslog file,
/// the offset after its last whole line and a fingerprint of its first bytes (a file that starts
/// differently is a new file).
/// </summary>
internal sealed record SshLogPosition(
    string? Cursor,
    long LastAtUs,
    string? File,
    long Offset,
    string Fingerprint,
    int FingerprintLength)
{
    public static readonly SshLogPosition Start = new(null, 0, null, 0, string.Empty, 0);

    public string ToJson() => JsonSerializer.Serialize(this, SshLogPositionJson.Default.SshLogPosition);

    /// <summary>The saved position, or <see cref="Start"/> when there is none or it cannot be read.</summary>
    public static SshLogPosition FromJson(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return Start;
        }

        try
        {
            return JsonSerializer.Deserialize(json, SshLogPositionJson.Default.SshLogPosition) ?? Start;
        }
        catch (JsonException)
        {
            return Start;
        }
    }
}

[JsonSerializable(typeof(SshLogPosition))]
internal sealed partial class SshLogPositionJson : JsonSerializerContext;

/// <summary>What one read found, where to go on from, and whether more was waiting. Problem: there was no log to read.</summary>
internal sealed record SshLogBatch(IReadOnlyList<SshEvent> Events, SshLogPosition Position, bool More, string? Problem = null);

internal sealed record SshLogReaderOptions(
    int FirstLookBackHours = 24,
    int MaxJournalBytes = 4 * 1024 * 1024,
    int FirstReadBytes = 2 * 1024 * 1024,
    int ChunkBytes = 512 * 1024,
    int MaxFileBytesPerRead = 4 * 1024 * 1024,
    TimeZoneInfo? Zone = null);

/// <summary>Reads sshd's events from where the last read stopped.</summary>
internal interface ISshLog
{
    Task<SshLogBatch> ReadAsync(SshLogPosition position, CancellationToken cancellationToken);
}

/// <summary>
/// sshd's log, read on from a saved position: the journal (sshd before OpenSSH 9.8, sshd-session
/// and sshd-auth after) with `--after-cursor`, or, where there is no journalctl, the syslog file
/// (auth.log on the Debian family, secure on the RHEL family) by offset, following rotation to
/// "name.1" or "name-YYYYMMDD". The first read looks back a day. Journal entries must come from
/// root (journald's own `_UID`, which a client cannot set), so `logger -t sshd` from a local user
/// cannot frame an address. The syslog files carry no such proof; they are only the fallback.
/// </summary>
internal sealed partial class SshLogReader(IProcessRunner runner, LogFiles files, TimeProvider time, SshLogReaderOptions options) : ISshLog
{
    public static readonly IReadOnlyList<string> SyslogFiles = ["/var/log/auth.log", "/var/log/secure"];

    public const string NoLog = "The core cannot read sshd's log: journalctl did not run and there is no /var/log/auth.log or /var/log/secure.";

    private const int FingerprintBytes = 64;
    private static readonly TimeSpan _journalRetry = TimeSpan.FromMinutes(10);

    private DateTimeOffset _journalMissingUntil = DateTimeOffset.MinValue;

    public async Task<SshLogBatch> ReadAsync(SshLogPosition position, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(position);
        if (time.GetUtcNow() >= _journalMissingUntil && await FromJournalAsync(position, cancellationToken) is { } batch)
        {
            return batch;
        }

        _journalMissingUntil = time.GetUtcNow() + _journalRetry;
        return FromFiles(position);
    }

    private async Task<SshLogBatch?> FromJournalAsync(SshLogPosition position, CancellationToken cancellationToken)
    {
        var cursor = IsCursor(position.Cursor) ? position.Cursor : null;
        var result = await JournalAsync(cursor, position, cancellationToken);
        if (result is { Succeeded: false, OutputTruncated: false } && cursor is not null)
        {
            // journald vacuumed the entry the cursor pointed at (or the machine id changed): go on
            // from the last time read, skipping what was taken at or before it.
            cursor = null;
            result = await JournalAsync(null, position, cancellationToken);
        }

        if (result is null || result is { Succeeded: false, OutputTruncated: false })
        {
            return null;
        }

        var events = new List<SshEvent>();
        var lastCursor = position.Cursor;
        var lastAt = position.LastAtUs;
        var output = result.StandardOutput;
        var start = 0;
        while (start < output.Length)
        {
            var end = output.IndexOf('\n', start);
            if (end < 0)
            {
                // A line the output cap cut short: it is read again next time.
                break;
            }

            var line = output.AsSpan(start, end - start);
            start = end + 1;
            if (Entry(line) is not { } entry)
            {
                continue;
            }

            lastCursor = entry.Cursor;
            if (cursor is null && entry.AtUs <= position.LastAtUs)
            {
                continue;
            }

            lastAt = Math.Max(lastAt, entry.AtUs);
            if (entry.Trusted && SshEventLines.Parse(entry.Message, entry.AtUs / 1000) is { } found)
            {
                events.Add(found);
            }
        }

        return new SshLogBatch(events, position with { Cursor = lastCursor, LastAtUs = lastAt }, result.OutputTruncated);
    }

    private async Task<ProcessResult?> JournalAsync(string? cursor, SshLogPosition position, CancellationToken cancellationToken)
    {
        string selector;
        if (cursor is not null)
        {
            selector = "--after-cursor=" + cursor;
        }
        else
        {
            var lookBack = time.GetUtcNow().AddHours(-options.FirstLookBackHours).ToUnixTimeSeconds();
            var since = Math.Max(lookBack, position.LastAtUs / 1_000_000);
            selector = "--since=@" + since.ToString(CultureInfo.InvariantCulture);
        }

        try
        {
            return await runner.RunAsync(
                new ProcessSpec
                {
                    Program = "journalctl",
                    Arguments = ["--no-pager", "--quiet", "-o", "json", selector, "-t", "sshd", "-t", "sshd-session", "-t", "sshd-auth"],
                    Timeout = TimeSpan.FromSeconds(30),
                    MaxOutputBytes = options.MaxJournalBytes,
                },
                onLine: null,
                cancellationToken);
        }
        catch (ProcessStartException)
        {
            return null;
        }
    }

    private sealed record JournalEntry(string Cursor, long AtUs, string? Message, bool Trusted);

    private static JournalEntry? Entry(ReadOnlySpan<char> line)
    {
        if (line.IsWhiteSpace())
        {
            return null;
        }

        try
        {
            using var entry = JsonDocument.Parse(line.ToString());
            var root = entry.RootElement;
            if (root.ValueKind != JsonValueKind.Object
                || !root.TryGetProperty("__CURSOR", out var cursorValue) || cursorValue.GetString() is not { } cursor || !IsCursor(cursor)
                || !root.TryGetProperty("__REALTIME_TIMESTAMP", out var stamp)
                || !long.TryParse(stamp.GetString(), NumberStyles.None, CultureInfo.InvariantCulture, out var atUs))
            {
                return null;
            }

            var trusted = !root.TryGetProperty("_UID", out var uid) || uid.GetString() == "0";
            return new JournalEntry(cursor, atUs, Message(root), trusted);
        }
        catch (JsonException)
        {
            return null;
        }
        catch (InvalidOperationException)
        {
            // A field of another type than journald writes.
            return null;
        }
    }

    /// <summary>MESSAGE is a string, or an array of bytes when it is not valid UTF-8 or holds control characters.</summary>
    private static string? Message(JsonElement root)
    {
        if (!root.TryGetProperty("MESSAGE", out var message))
        {
            return null;
        }

        if (message.ValueKind == JsonValueKind.String)
        {
            return message.GetString();
        }

        if (message.ValueKind != JsonValueKind.Array || message.GetArrayLength() > 16 * 1024)
        {
            return null;
        }

        var bytes = new byte[message.GetArrayLength()];
        var i = 0;
        foreach (var item in message.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Number || !item.TryGetByte(out var value))
            {
                return null;
            }

            bytes[i++] = value;
        }

        return Encoding.UTF8.GetString(bytes);
    }

    /// <summary>A journald cursor: "s=...;i=...;b=...;m=...;t=...;x=..." in letters, digits, "=" and ";".</summary>
    public static bool IsCursor(string? text) => !string.IsNullOrEmpty(text) && text.Length <= 512 && CursorText().IsMatch(text);

    private SshLogBatch FromFiles(SshLogPosition position)
    {
        var path = position.File is { } known && files.LengthOf(known) is not null
            ? known
            : SyslogFiles.FirstOrDefault(candidate => files.LengthOf(candidate) is not null);
        if (path is null || files.LengthOf(path) is not { } length)
        {
            return new SshLogBatch([], position, More: false, NoLog);
        }

        var events = new List<SshEvent>();
        var cursor = new FileCursor(position.Offset, position.Fingerprint, position.FingerprintLength);
        var budget = options.MaxFileBytesPerRead;
        if (path != position.File)
        {
            cursor = new FileCursor(Math.Max(0, length - options.FirstReadBytes), string.Empty, 0);
            cursor.Align = cursor.Offset > 0;
            Check(path, cursor, length);
        }
        else if (length < cursor.Offset || !Check(path, cursor, length))
        {
            if (cursor.Offset > 0 && Rotated(path, cursor) is { } old && files.LengthOf(old) is { } oldLength)
            {
                Read(old, cursor, oldLength, events, ref budget);
                if (cursor.Offset < oldLength)
                {
                    return new SshLogBatch(events, position with { File = path, Offset = cursor.Offset }, More: true);
                }
            }

            cursor = new FileCursor(0, string.Empty, 0);
            Check(path, cursor, length);
        }

        Read(path, cursor, length, events, ref budget);
        return new SshLogBatch(
            events,
            position with { File = path, Offset = cursor.Offset, Fingerprint = cursor.Fingerprint, FingerprintLength = cursor.FingerprintLength },
            More: cursor.Offset < length && budget <= 0);
    }

    /// <summary>The rotated file that starts with the bytes the cursor knows: "name.1" (Debian) or "name-YYYYMMDD" (RHEL).</summary>
    private string? Rotated(string path, FileCursor cursor)
    {
        if (cursor.FingerprintLength == 0)
        {
            return null;
        }

        foreach (var candidate in files.RotatedNames(path))
        {
            var head = files.Read(candidate, 0, cursor.FingerprintLength);
            if (head.Length == cursor.FingerprintLength && Fingerprint(head) == cursor.Fingerprint)
            {
                return candidate;
            }
        }

        return null;
    }

    /// <summary>Whether the file starts with the bytes the cursor knows; a fingerprint taken while the file was small grows with it.</summary>
    private bool Check(string path, FileCursor cursor, long length)
    {
        var wanted = (int)Math.Min(FingerprintBytes, length);
        if (wanted < cursor.FingerprintLength)
        {
            return false;
        }

        if (wanted == 0)
        {
            return true;
        }

        var head = files.Read(path, 0, wanted);
        if (head.Length < cursor.FingerprintLength
            || (cursor.FingerprintLength > 0 && Fingerprint(head.AsSpan(0, cursor.FingerprintLength)) != cursor.Fingerprint))
        {
            return false;
        }

        cursor.Fingerprint = Fingerprint(head);
        cursor.FingerprintLength = head.Length;
        return true;
    }

    private void Read(string path, FileCursor cursor, long length, List<SshEvent> events, ref int budget)
    {
        var now = time.GetUtcNow();
        while (cursor.Offset < length && budget > 0)
        {
            var want = (int)Math.Min(options.ChunkBytes, Math.Min(length - cursor.Offset, budget));
            var bytes = files.Read(path, cursor.Offset, want);
            if (bytes.Length == 0)
            {
                return;
            }

            budget -= bytes.Length;
            var consumed = Lines(bytes, cursor, now, options.Zone ?? TimeZoneInfo.Local, events);
            if (consumed == 0)
            {
                if (bytes.Length < options.ChunkBytes)
                {
                    // The rest of a line sshd is still writing: next time.
                    return;
                }

                consumed = bytes.Length;
            }

            cursor.Offset += consumed;
        }
    }

    private static int Lines(byte[] bytes, FileCursor cursor, DateTimeOffset now, TimeZoneInfo zone, List<SshEvent> events)
    {
        var span = bytes.AsSpan();
        var start = 0;
        if (cursor.Align)
        {
            var first = span.IndexOf((byte)'\n');
            if (first < 0)
            {
                return 0;
            }

            start = first + 1;
            cursor.Align = false;
        }

        while (true)
        {
            var end = span[start..].IndexOf((byte)'\n');
            if (end < 0)
            {
                return start;
            }

            var line = Encoding.UTF8.GetString(span.Slice(start, end)).TrimEnd('\r');
            if (SshSyslogLines.Parse(line, now, zone) is { } found)
            {
                events.Add(found);
            }

            start += end + 1;
        }
    }

    internal static string Fingerprint(ReadOnlySpan<byte> head) => XxHash64.HashToUInt64(head).ToString("x16", CultureInfo.InvariantCulture);

    private sealed class FileCursor(long offset, string fingerprint, int fingerprintLength)
    {
        public long Offset { get; set; } = offset;

        public string Fingerprint { get; set; } = fingerprint;

        public int FingerprintLength { get; set; } = fingerprintLength;

        public bool Align { get; set; }
    }

    [GeneratedRegex("^[A-Za-z0-9=;]+$", RegexOptions.CultureInvariant)]
    private static partial Regex CursorText();
}

/// <summary>
/// A syslog line from sshd: "2026-12-08T09:59:00.123456+00:00 host sshd-session[42]: message"
/// (rsyslog's high-precision format, Debian 13) or "Dec  8 09:59:00 host sshd[42]: message" (the
/// traditional one, RHEL's /var/log/secure, in the server's own time zone and without a year).
/// </summary>
internal static partial class SshSyslogLines
{
    public static SshEvent? Parse(string? line, DateTimeOffset now, TimeZoneInfo zone)
    {
        ArgumentNullException.ThrowIfNull(zone);
        if (string.IsNullOrEmpty(line) || line.Length > 16 * 1024)
        {
            return null;
        }

        var precise = PreciseLine().Match(line);
        if (precise.Success)
        {
            return DateTimeOffset.TryParse(precise.Groups["at"].Value, CultureInfo.InvariantCulture, DateTimeStyles.None, out var at)
                ? SshEventLines.Parse(precise.Groups["message"].Value, at.ToUnixTimeMilliseconds())
                : null;
        }

        var classic = ClassicLine().Match(line);
        if (!classic.Success
            || !DateTime.TryParseExact(
                $"{classic.Groups["month"].Value} {classic.Groups["day"].Value} {now.Year.ToString(CultureInfo.InvariantCulture)} {classic.Groups["time"].Value}",
                "MMM d yyyy HH:mm:ss",
                CultureInfo.InvariantCulture,
                DateTimeStyles.None,
                out var local))
        {
            return null;
        }

        var stamp = new DateTimeOffset(local, zone.GetUtcOffset(local));
        if (stamp > now.AddDays(1))
        {
            // A December line read in January.
            local = local.AddYears(-1);
            stamp = new DateTimeOffset(local, zone.GetUtcOffset(local));
        }

        return SshEventLines.Parse(classic.Groups["message"].Value, stamp.ToUnixTimeMilliseconds());
    }

    [GeneratedRegex(
        @"^(?<at>[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(?:Z|[+-][0-9]{2}:[0-9]{2})) [^ ]+ (?:sshd|sshd-session|sshd-auth)(?:\[[0-9]+\])?: (?<message>.*)$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture)]
    private static partial Regex PreciseLine();

    [GeneratedRegex(
        @"^(?<month>[A-Z][a-z]{2}) {1,2}(?<day>[0-9]{1,2}) (?<time>[0-9]{2}:[0-9]{2}:[0-9]{2}) [^ ]+ (?:sshd|sshd-session|sshd-auth)(?:\[[0-9]+\])?: (?<message>.*)$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture)]
    private static partial Regex ClassicLine();
}

/// <summary>Log files read by range under a root ("/" on a server, a test folder in tests), never written.</summary>
internal sealed class LogFiles(string root = "/")
{
    /// <summary>The file's length, or null when it is not there or cannot be opened.</summary>
    public long? LengthOf(string path)
    {
        try
        {
            var info = new FileInfo(Resolve(path));
            return info.Exists ? info.Length : null;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public byte[] Read(string path, long offset, int count)
    {
        try
        {
            using var file = new FileStream(Resolve(path), FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            if (offset >= file.Length)
            {
                return [];
            }

            file.Seek(offset, SeekOrigin.Begin);
            var buffer = new byte[(int)Math.Min(count, file.Length - offset)];
            var read = file.ReadAtLeast(buffer, buffer.Length, throwOnEndOfStream: false);
            return read == buffer.Length ? buffer : buffer[..read];
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
            return [];
        }
    }

    /// <summary>What logrotate may have renamed the file to, newest first: "name.1", then "name-YYYYMMDD" (uncompressed).</summary>
    public IReadOnlyList<string> RotatedNames(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        var names = new List<string> { path + ".1" };
        var directory = path[..(path.LastIndexOf('/') + 1)];
        var name = path[directory.Length..];
        try
        {
            var dated = Directory.EnumerateFiles(Resolve(directory.TrimEnd('/') is { Length: > 0 } d ? d : "/"), name + "-*")
                .Select(Path.GetFileName)
                .Where(file => file is not null && file.Length == name.Length + 9 && file[(name.Length + 1)..].All(char.IsAsciiDigit))
                .OrderDescending(StringComparer.Ordinal)
                .Select(file => directory + file);
            names.AddRange(dated);
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException)
        {
        }

        return names;
    }

    private string Resolve(string path) =>
        root == "/" ? path : Path.Combine(root, path.TrimStart('/').Replace('/', Path.DirectorySeparatorChar));
}
