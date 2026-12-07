using System.Globalization;
using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// sshd's log as real servers wrote it (Fixtures/ssh), for the same session of guesses from
/// 172.29.0.66 on each: three wrong root passwords, two for an unknown user, one for a user named
/// "admin from 6.6.6.6 port 22", a key-only probe as "oracle", six wrong passwords that hit
/// MaxAuthTries, and a connection reset before the banner. Debian 13 (OpenSSH 10.0, sshd-session),
/// Rocky 9.9 (OpenSSH 9.9, sshd-session) and Ubuntu 24.04 (OpenSSH 9.6, plain sshd, the form from
/// before 9.8), read from the journal; the syslog files are those lines in rsyslog's two formats.
/// </summary>
public sealed class SshLogFixtureTests : IDisposable
{
    private const int GuessesInEachCapture = 13;

    private readonly FakeProcessRunner _processes = new();
    private readonly TestRoot _root = new();

    public void Dispose() => _root.Dispose();

    [Theory]
    [InlineData("ssh/journal-debian-13.jsonl", "sshd-session")]
    [InlineData("ssh/journal-rocky-9.jsonl", "sshd-session")]
    [InlineData("ssh/journal-ubuntu-24.04.jsonl", "sshd")]
    public async Task Every_journal_capture_gives_the_same_guesses_from_the_real_address(string fixture, string program)
    {
        var text = Fixtures.Read(fixture);
        Assert.Contains($"\"SYSLOG_IDENTIFIER\":\"{program}\"", text, StringComparison.Ordinal);
        var (events, time) = await ReadJournalAsync(text);

        AssertTheSession(events, time);
    }

    [Theory]
    [InlineData("ssh/auth-debian-13.log", "/var/log/auth.log", "ssh/journal-debian-13.jsonl")]
    [InlineData("ssh/secure-rocky-9.log", "/var/log/secure", "ssh/journal-rocky-9.jsonl")]
    public async Task Every_syslog_capture_gives_the_same_guesses(string fixture, string path, string journal)
    {
        _processes.Respond(
            spec => spec.Program == "journalctl",
            (Func<ProcessCall, ProcessResult>)(_ => throw new ProcessStartException("journalctl is not installed")));
        _root.Write(path, Fixtures.Read(fixture));
        var time = new FakeTimeProvider(MinuteAfterLast(Fixtures.Read(journal)));

        var batch = await new SshLogReader(_processes, new LogFiles(_root.Path), time, new SshLogReaderOptions(Zone: TimeZoneInfo.Utc))
            .ReadAsync(SshLogPosition.Start, CancellationToken.None);

        Assert.Equal(path, batch.Position.File);
        AssertTheSession(batch.Events, time);
    }

    [Fact]
    public async Task An_IPv6_capture_counts_under_the_clients_64()
    {
        var (events, time) = await ReadJournalAsync(Fixtures.Read("ssh/journal-debian-13-ipv6.jsonl"));
        var detector = new SshGuessDetector(time);
        detector.Configure(2, 10);

        var found = detector.Observe(events);

        Assert.Equal(2, found.Attempts.Count);
        Assert.All(found.Attempts, a => Assert.Equal(IPAddress.Parse("fd00:29::66"), a.Address));
        Assert.All(found.Attempts, a => Assert.Equal("admin", a.User));
        Assert.Equal("fd00:29::/64", Assert.Single(found.Flagged).Visitor.Text);
    }

    private static void AssertTheSession(IReadOnlyList<SshEvent> events, TimeProvider time)
    {
        Assert.All(events, e => Assert.Equal(IPAddress.Parse("172.29.0.66"), e.Address));
        Assert.Contains(events, e => e.Kind == SshEventKind.FailedPassword);
        Assert.Contains(events, e => e.Kind == SshEventKind.InvalidUser);
        Assert.Contains(events, e => e.Kind == SshEventKind.ClosedPreauth);
        Assert.Contains(events, e => e.Kind == SshEventKind.ResetPreauth);
        Assert.Equal(2, events.Count(e => e.Kind == SshEventKind.TooManyFailures));
        Assert.Contains(events, e => e.User == "admin from 6.6.6.6 port 22" && e.InvalidUser);

        var detector = new SshGuessDetector(time);
        detector.Configure(10, 10);
        var found = detector.Observe(events);

        Assert.Equal(GuessesInEachCapture, found.Attempts.Count);
        Assert.Equal(
            ["admin from 6.6.6.6 port 22", "nosuchuser", "oracle", "root"],
            found.Attempts.Select(a => a.User!).Distinct().Order(StringComparer.Ordinal));
        Assert.Equal("172.29.0.66", Assert.Single(found.Flagged).Visitor.Text);
    }

    private static DateTimeOffset MinuteAfterLast(string journal)
    {
        var last = journal.Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line => long.Parse(JsonElement.Parse(line).GetProperty("__REALTIME_TIMESTAMP").GetString()!, CultureInfo.InvariantCulture))
            .Max();
        return DateTimeOffset.FromUnixTimeMilliseconds(last / 1000).AddMinutes(1);
    }

    /// <summary>Reads a journal capture with the clock a minute after its last entry.</summary>
    private async Task<(IReadOnlyList<SshEvent> Events, FakeTimeProvider Time)> ReadJournalAsync(string text)
    {
        var time = new FakeTimeProvider(MinuteAfterLast(text));
        _processes.Respond(spec => spec.Program == "journalctl", _ => FakeProcessRunner.Ok(text));

        var batch = await new SshLogReader(_processes, new LogFiles(_root.Path), time, new SshLogReaderOptions())
            .ReadAsync(SshLogPosition.Start, CancellationToken.None);

        return (batch.Events, time);
    }
}
