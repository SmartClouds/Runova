using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The shared sshd log reader: it resumes where it left off (a journald cursor, or a syslog file's
/// offset and the fingerprint of its first bytes), so a restart or a rotated log never counts a
/// line twice, and a lost cursor falls back to a time it can prove it has not read past.
/// </summary>
public sealed class SshLogReaderTests : IDisposable
{
    private static readonly DateTimeOffset _now = new(2026, 12, 8, 10, 0, 0, TimeSpan.Zero);

    private readonly FakeProcessRunner _processes = new();
    private readonly FakeTimeProvider _time = new(_now);
    private readonly TestRoot _root = new();

    public void Dispose() => _root.Dispose();

    [Fact]
    public async Task The_first_read_looks_back_a_day_then_resumes_after_the_last_cursor()
    {
        var journal = new FakeJournal(_processes);
        journal.Add(Failed("203.0.113.7", 1), _now.AddHours(-30));
        journal.Add(Failed("203.0.113.7", 2), _now.AddMinutes(-5));
        journal.Add(Failed("203.0.113.8", 3), _now.AddMinutes(-4));
        var reader = Reader();

        var first = await reader.ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Equal($"--since=@{_now.AddHours(-24).ToUnixTimeSeconds()}", journal.LastSelector);
        Assert.Equal([2, 3], first.Events.Select(e => e.Port));
        Assert.False(first.More);

        journal.Add(Failed("203.0.113.9", 4), _now.AddMinutes(-1));
        var second = await reader.ReadAsync(first.Position, CancellationToken.None);

        Assert.Equal($"--after-cursor={journal.CursorOf(3)}", journal.LastSelector);
        Assert.Equal([4], second.Events.Select(e => e.Port));
    }

    [Fact]
    public async Task A_new_reader_resumes_from_a_saved_position_without_repeating_a_line()
    {
        var journal = new FakeJournal(_processes);
        journal.Add(Failed("203.0.113.7", 1), _now.AddMinutes(-3));
        var saved = (await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None)).Position;
        journal.Add(Failed("203.0.113.7", 2), _now.AddMinutes(-2));

        var afterRestart = await Reader().ReadAsync(SshLogPosition.FromJson(saved.ToJson()), CancellationToken.None);

        Assert.Equal([2], afterRestart.Events.Select(e => e.Port));
    }

    [Fact]
    public async Task A_cursor_journald_lost_falls_back_to_the_last_time_read_and_skips_what_was_counted()
    {
        var journal = new FakeJournal(_processes);
        journal.Add(Failed("203.0.113.7", 1), _now.AddMinutes(-3));
        var saved = (await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None)).Position;
        journal.Add(Failed("203.0.113.7", 2), _now.AddMinutes(-2));
        journal.RefuseCursors = true;

        var batch = await Reader().ReadAsync(saved, CancellationToken.None);

        Assert.Equal($"--since=@{_now.AddMinutes(-3).ToUnixTimeSeconds()}", journal.LastSelector);
        Assert.Equal([2], batch.Events.Select(e => e.Port));
        Assert.Equal(journal.CursorOf(2), batch.Position.Cursor);
    }

    [Fact]
    public async Task Output_cut_at_the_cap_keeps_the_cursor_of_the_last_whole_entry_and_asks_for_more()
    {
        var journal = new FakeJournal(_processes) { CutLastLine = true };
        journal.Add(Failed("203.0.113.7", 1), _now.AddMinutes(-3));
        journal.Add(Failed("203.0.113.7", 2), _now.AddMinutes(-2));

        var batch = await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Equal([1], batch.Events.Select(e => e.Port));
        Assert.Equal(journal.CursorOf(1), batch.Position.Cursor);
        Assert.True(batch.More);
    }

    [Theory]
    [InlineData("s=1;i=2 --since=@0")]
    [InlineData("--output=cat")]
    [InlineData("s=1\0")]
    [InlineData("")]
    public async Task A_saved_cursor_that_is_not_a_cursor_is_never_passed_to_journalctl(string cursor)
    {
        var journal = new FakeJournal(_processes);

        await Reader().ReadAsync(SshLogPosition.Start with { Cursor = cursor, LastAtUs = 0 }, CancellationToken.None);

        Assert.StartsWith("--since=@", journal.LastSelector, StringComparison.Ordinal);
        Assert.DoesNotContain(_processes.Calls.SelectMany(c => c.Arguments), a => a.Contains(cursor, StringComparison.Ordinal) && cursor.Length > 0);
    }

    [Fact]
    public async Task Entries_not_written_by_root_are_ignored_so_a_local_user_cannot_frame_an_address()
    {
        var journal = new FakeJournal(_processes);
        journal.Add(Failed("6.6.6.6", 1), _now.AddMinutes(-2), uid: "1000");
        journal.Add(Failed("203.0.113.7", 2), _now.AddMinutes(-1));

        var batch = await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Equal([IPAddress.Parse("203.0.113.7")], batch.Events.Select(e => e.Address));
        Assert.Equal(journal.CursorOf(2), batch.Position.Cursor);
    }

    [Fact]
    public async Task A_message_journald_kept_as_bytes_is_read_too()
    {
        var journal = new FakeJournal(_processes);
        journal.Add(Failed("203.0.113.7", 1), _now.AddMinutes(-1), asBytes: true);

        var batch = await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Single(batch.Events);
    }

    [Fact]
    public async Task Without_journalctl_the_syslog_file_is_read_and_resumed_by_offset()
    {
        NoJournal();
        _root.Write("/var/log/auth.log", Syslog(1, -5) + Syslog(2, -4));
        var reader = Reader();

        var first = await reader.ReadAsync(SshLogPosition.Start, CancellationToken.None);
        Append("/var/log/auth.log", Syslog(3, -3));
        var second = await Reader().ReadAsync(first.Position, CancellationToken.None);

        Assert.Equal([1, 2], first.Events.Select(e => e.Port));
        Assert.Equal("/var/log/auth.log", first.Position.File);
        Assert.Equal([3], second.Events.Select(e => e.Port));
        Assert.Null(second.Problem);
    }

    [Fact]
    public async Task With_no_journal_and_no_syslog_file_the_batch_says_so()
    {
        NoJournal();

        var batch = await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Empty(batch.Events);
        Assert.Equal(SshLogReader.NoLog, batch.Problem);
        Assert.Equal(SshLogPosition.Start, batch.Position);
    }

    [Fact]
    public async Task A_line_still_being_written_waits_for_its_end()
    {
        NoJournal();
        var whole = Syslog(1, -5);
        _root.Write("/var/log/auth.log", whole + Syslog(2, -4)[..20]);

        var first = await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None);
        _root.Write("/var/log/auth.log", whole + Syslog(2, -4));
        var second = await Reader().ReadAsync(first.Position, CancellationToken.None);

        Assert.Equal([1], first.Events.Select(e => e.Port));
        Assert.Equal([2], second.Events.Select(e => e.Port));
    }

    [Theory]
    [InlineData("/var/log/auth.log", "/var/log/auth.log.1")]
    [InlineData("/var/log/secure", "/var/log/secure-20261208")]
    public async Task A_rotated_log_is_finished_from_its_old_name_then_the_new_one_is_read_from_the_start(string path, string rotated)
    {
        NoJournal();
        _root.Write(path, Syslog(1, -5, rocky: path.EndsWith("secure", StringComparison.Ordinal)));
        var saved = (await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None)).Position;
        Append(path, Syslog(2, -4, rocky: path.EndsWith("secure", StringComparison.Ordinal)));
        File.Move(_root.Resolve(path), _root.Resolve(rotated));
        _root.Write(path, Syslog(3, -3, rocky: path.EndsWith("secure", StringComparison.Ordinal)));

        var batch = await Reader().ReadAsync(saved, CancellationToken.None);

        Assert.Equal([2, 3], batch.Events.Select(e => e.Port));
        var again = await Reader().ReadAsync(batch.Position, CancellationToken.None);
        Assert.Empty(again.Events);
    }

    [Fact]
    public async Task A_log_truncated_in_place_is_read_again_from_its_start()
    {
        NoJournal();
        _root.Write("/var/log/auth.log", Syslog(1, -5) + Syslog(2, -4));
        var saved = (await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None)).Position;
        _root.Write("/var/log/auth.log", Syslog(3, -3));

        var batch = await Reader().ReadAsync(saved, CancellationToken.None);

        Assert.Equal([3], batch.Events.Select(e => e.Port));
    }

    [Fact]
    public async Task A_big_log_is_first_read_from_near_its_end_on_a_whole_line()
    {
        NoJournal();
        var old = string.Concat(Enumerable.Range(0, 400).Select(i => Syslog(10_000 + i, -60)));
        _root.Write("/var/log/auth.log", old + Syslog(1, -1));

        var batch = await Reader(firstReadBytes: 1024).ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Contains(batch.Events, e => e.Port == 1);
        Assert.True(batch.Events.Count < 20);
        Assert.All(batch.Events, e => Assert.Equal(IPAddress.Parse("203.0.113.7"), e.Address));
    }

    [Fact]
    public async Task Syslog_lines_from_other_programs_are_skipped()
    {
        NoJournal();
        _root.Write(
            "/var/log/auth.log",
            "2026-12-08T09:59:00.000000+00:00 web sudo[77]: Failed password for root from 6.6.6.6 port 22 ssh2\n"
            + "2026-12-08T09:59:00.000000+00:00 web CRON[78]: pam_unix(cron:session): session opened\n"
            + Syslog(1, -1));

        var batch = await Reader().ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Equal([1], batch.Events.Select(e => e.Port));
    }

    private SshLogReader Reader(int firstReadBytes = 2 * 1024 * 1024) =>
        new(_processes, new LogFiles(_root.Path), _time, new SshLogReaderOptions(FirstReadBytes: firstReadBytes));

    private void NoJournal() =>
        _processes.Respond(
            spec => spec.Program == "journalctl",
            (Func<ProcessCall, ProcessResult>)(_ => throw new ProcessStartException("journalctl is not installed")));

    private void Append(string path, string text) => File.AppendAllText(_root.Resolve(path), text);

    private static string Failed(string address, int port) => $"Failed password for root from {address} port {port} ssh2";

    private static string Syslog(int port, int minutes, bool rocky = false)
    {
        var at = _now.AddMinutes(minutes);
        return rocky
            ? $"{at:MMM} {at.Day,2} {at:HH:mm:ss} web sshd[4321]: {Failed("203.0.113.7", port)}\n"
            : $"{at:yyyy-MM-ddTHH:mm:ss.ffffffzzz} web sshd-session[4321]: {Failed("203.0.113.7", port)}\n";
    }

    /// <summary>journalctl -o json over an in-memory journal, with cursors "s=fake;i=&lt;n&gt;".</summary>
    private sealed class FakeJournal
    {
        private readonly List<(string Cursor, string Json, long AtUs)> _entries = [];

        public FakeJournal(FakeProcessRunner processes) =>
            processes.Respond(spec => spec.Program == "journalctl", call => Answer(call.Spec));

        public bool RefuseCursors { get; set; }

        public bool CutLastLine { get; set; }

        public string LastSelector { get; private set; } = string.Empty;

        public string CursorOf(int port) => _entries.Single(e => e.Json.Contains($" port {port} ", StringComparison.Ordinal)).Cursor;

        public void Add(string message, DateTimeOffset at, string uid = "0", bool asBytes = false)
        {
            var cursor = $"s=fake;i={(_entries.Count + 1).ToString("x", System.Globalization.CultureInfo.InvariantCulture)}";
            var us = at.ToUnixTimeMilliseconds() * 1000;
            object text = asBytes ? System.Text.Encoding.UTF8.GetBytes(message).Select(b => (int)b).ToArray() : message;
            var json = JsonSerializer.Serialize(new Dictionary<string, object>
            {
                ["__CURSOR"] = cursor,
                ["__REALTIME_TIMESTAMP"] = us.ToString(System.Globalization.CultureInfo.InvariantCulture),
                ["SYSLOG_IDENTIFIER"] = "sshd-session",
                ["_UID"] = uid,
                ["MESSAGE"] = text,
            });
            _entries.Add((cursor, json, us));
        }

        private ProcessResult Answer(ProcessSpec spec)
        {
            LastSelector = spec.Arguments.Single(a => a.StartsWith("--after-cursor=", StringComparison.Ordinal) || a.StartsWith("--since=", StringComparison.Ordinal));
            IEnumerable<(string Cursor, string Json, long AtUs)> picked;
            if (LastSelector.StartsWith("--after-cursor=", StringComparison.Ordinal))
            {
                if (RefuseCursors)
                {
                    return FakeProcessRunner.Exit(1, error: "Failed to seek to cursor: Invalid argument");
                }

                var cursor = LastSelector["--after-cursor=".Length..];
                picked = _entries.SkipWhile(e => e.Cursor != cursor).Skip(1);
            }
            else
            {
                var since = long.Parse(LastSelector["--since=@".Length..], System.Globalization.CultureInfo.InvariantCulture) * 1_000_000;
                picked = _entries.Where(e => e.AtUs >= since);
            }

            var lines = picked.Select(e => e.Json).ToList();
            var output = string.Concat(lines.Select(l => l + "\n"));
            if (CutLastLine && lines.Count > 0)
            {
                output = output[..^(lines[^1].Length / 2)];
                return new ProcessResult(0, output, string.Empty, TimedOut: false, OutputTruncated: true);
            }

            return FakeProcessRunner.Ok(output);
        }
    }
}
