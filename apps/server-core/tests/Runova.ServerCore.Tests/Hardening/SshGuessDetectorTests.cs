using System.Net;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The SSH guessing window: an address is guessing once N failures fall inside the last W
/// minutes, counted exactly (a failure exactly W old is out), one guess per wrong password and
/// one for a connection that only tried a name the server does not have.
/// </summary>
public sealed class SshGuessDetectorTests
{
    private const int Attempts = 10;
    private static readonly TimeSpan _window = TimeSpan.FromMinutes(10);
    private static readonly DateTimeOffset _now = new(2026, 12, 8, 10, 0, 0, TimeSpan.Zero);

    private readonly FakeTimeProvider _time = new(_now);

    [Theory]
    [InlineData(Attempts - 1, false)]
    [InlineData(Attempts, true)]
    [InlineData(Attempts + 1, true)]
    public void An_address_is_guessing_from_the_Nth_failure_in_the_window(int failures, bool guessing)
    {
        var detector = Detector();

        var found = detector.Observe(Failures("203.0.113.7", failures, _now.AddMinutes(-5), TimeSpan.FromSeconds(1)));

        Assert.Equal(failures, found.Attempts.Count);
        Assert.Equal(guessing ? 1 : 0, found.Flagged.Count);
        Assert.Equal(guessing, detector.IsGuessing(Visitor("203.0.113.7")));
    }

    [Fact]
    public void The_flag_comes_once_on_the_Nth_failure_and_not_again_while_it_goes_on()
    {
        var detector = Detector();

        var first = detector.Observe(Failures("203.0.113.7", Attempts, _now.AddMinutes(-5), TimeSpan.FromSeconds(1)));
        var more = detector.Observe(Failures("203.0.113.7", 5, _now.AddMinutes(-1), TimeSpan.FromSeconds(1), port: 2000));

        var flag = Assert.Single(first.Flagged);
        Assert.Equal(Attempts, flag.Count);
        Assert.Equal(IPAddress.Parse("203.0.113.7"), flag.Address);
        Assert.Equal(_now.AddMinutes(-5).AddSeconds(Attempts - 1).ToUnixTimeMilliseconds(), flag.AtUnixMs);
        Assert.Empty(more.Flagged);
    }

    [Fact]
    public void A_failure_exactly_one_window_old_no_longer_counts()
    {
        var detector = Detector();
        var last = _now.AddMinutes(-1);
        var events = new List<SshEvent> { Failed("203.0.113.7", last - _window, port: 1) };
        events.AddRange(Failures("203.0.113.7", Attempts - 1, last - (TimeSpan.FromSeconds(6) * (Attempts - 2)), TimeSpan.FromSeconds(6), port: 100));

        Assert.Empty(detector.Observe(events).Flagged);
    }

    [Fact]
    public void A_failure_one_millisecond_inside_the_window_still_counts()
    {
        var detector = Detector();
        var last = _now.AddMinutes(-1);
        var events = new List<SshEvent> { Failed("203.0.113.7", last - _window + TimeSpan.FromMilliseconds(1), port: 1) };
        events.AddRange(Failures("203.0.113.7", Attempts - 1, last - (TimeSpan.FromSeconds(6) * (Attempts - 2)), TimeSpan.FromSeconds(6), port: 100));

        Assert.Single(detector.Observe(events).Flagged);
    }

    [Fact]
    public void Guessing_ends_once_the_clock_moves_the_failures_out_of_the_window()
    {
        var detector = Detector();
        detector.Observe(Failures("203.0.113.7", Attempts, _now.AddMinutes(-5), TimeSpan.FromSeconds(1)));

        _time.Advance(TimeSpan.FromMinutes(5) - TimeSpan.FromSeconds(1));
        Assert.True(detector.IsGuessing(Visitor("203.0.113.7")));
        _time.Advance(TimeSpan.FromSeconds(1));
        Assert.False(detector.IsGuessing(Visitor("203.0.113.7")));
    }

    [Fact]
    public void An_address_that_stopped_and_came_back_is_flagged_again()
    {
        var detector = Detector();
        detector.Observe(Failures("203.0.113.7", Attempts, _now.AddMinutes(-9), TimeSpan.FromSeconds(1)));
        _time.Advance(TimeSpan.FromMinutes(30));

        var again = detector.Observe(Failures("203.0.113.7", Attempts, _now.AddMinutes(29), TimeSpan.FromSeconds(1), port: 3000));

        Assert.Single(again.Flagged);
    }

    [Fact]
    public void Old_lines_read_after_a_restart_are_counted_but_never_flag()
    {
        var detector = Detector();

        var found = detector.Observe(Failures("203.0.113.7", Attempts * 3, _now.AddHours(-3), TimeSpan.FromSeconds(1)));

        Assert.Equal(Attempts * 3, found.Attempts.Count);
        Assert.Empty(found.Flagged);
    }

    [Fact]
    public void Each_wrong_password_counts_but_the_lines_around_it_do_not()
    {
        var detector = Detector();
        var at = _now.AddMinutes(-1);
        SshEvent[] connection =
        [
            Event(SshEventKind.InvalidUser, at, "admin", invalid: true),
            Event(SshEventKind.FailedPassword, at, "admin", invalid: true),
            Event(SshEventKind.FailedPassword, at, "admin", invalid: true),
            Event(SshEventKind.TooManyFailures, at, "admin", invalid: true),
            Event(SshEventKind.DisconnectPreauth, at, "admin", invalid: true),
            Event(SshEventKind.FailedKey, at, "root"),
            Event(SshEventKind.FailedOther, at, "root"),
            Event(SshEventKind.Accepted, at, "root"),
        ];

        var found = detector.Observe(connection);

        Assert.Equal(2, found.Attempts.Count);
        Assert.All(found.Attempts, a => Assert.Equal("admin", a.User));
    }

    [Theory]
    [InlineData(nameof(SshEventKind.ClosedPreauth))]
    [InlineData(nameof(SshEventKind.ResetPreauth))]
    [InlineData(nameof(SshEventKind.DisconnectPreauth))]
    [InlineData(nameof(SshEventKind.TooManyFailures))]
    public void A_connection_that_only_tried_an_unknown_name_counts_once_when_it_ends(string end)
    {
        var detector = Detector();
        var at = _now.AddMinutes(-1);

        var found = detector.Observe([Event(SshEventKind.InvalidUser, at, "oracle", invalid: true), Event(Enum.Parse<SshEventKind>(end), at.AddSeconds(1), "oracle", invalid: true)]);

        var attempt = Assert.Single(found.Attempts);
        Assert.Equal("oracle", attempt.User);
    }

    [Fact]
    public void An_unknown_name_whose_connection_has_not_ended_waits()
    {
        var detector = Detector();

        var found = detector.Observe([Event(SshEventKind.InvalidUser, _now.AddMinutes(-1), "oracle", invalid: true)]);

        Assert.Empty(found.Attempts);
    }

    [Fact]
    public void IPv6_addresses_in_one_64_count_together()
    {
        var detector = Detector();
        var events = Enumerable.Range(1, Attempts)
            .Select(i => Failed($"2001:db8:1:2::{i:x}", _now.AddMinutes(-1).AddSeconds(i), port: 40000 + i))
            .ToList();

        var found = detector.Observe(events);

        var flag = Assert.Single(found.Flagged);
        Assert.Equal("2001:db8:1:2::/64", flag.Visitor.Text);
        Assert.False(detector.IsGuessing(Visitor("2001:db8:1:3::1")));
    }

    [Fact]
    public void A_smaller_threshold_takes_effect_at_once()
    {
        var detector = Detector();
        detector.Observe(Failures("203.0.113.7", 3, _now.AddMinutes(-1), TimeSpan.FromSeconds(1)));

        detector.Configure(3, 10);

        Assert.True(detector.IsGuessing(Visitor("203.0.113.7")));
        Assert.Single(detector.Observe([Failed("203.0.113.7", _now.AddSeconds(-1), port: 9)]).Flagged);
    }

    [Fact]
    public void The_quietest_address_is_forgotten_when_the_map_is_full()
    {
        var detector = new SshGuessDetector(_time, capacity: 2);
        detector.Configure(Attempts, 10);
        detector.Observe(Failures("203.0.113.1", Attempts - 1, _now.AddMinutes(-3), TimeSpan.FromSeconds(1)));
        detector.Observe(Failures("203.0.113.2", 1, _now.AddMinutes(-2), TimeSpan.FromSeconds(1)));
        detector.Observe(Failures("203.0.113.3", 1, _now.AddMinutes(-1), TimeSpan.FromSeconds(1)));

        var found = detector.Observe([Failed("203.0.113.1", _now.AddSeconds(-1), port: 7)]);

        Assert.Empty(found.Flagged);
        Assert.Equal(2, detector.Tracked);
    }

    private SshGuessDetector Detector()
    {
        var detector = new SshGuessDetector(_time);
        detector.Configure(Attempts, (int)_window.TotalMinutes);
        return detector;
    }

    private static IpNetwork Visitor(string address) => IpKey.FromAddress(IPAddress.Parse(address)).Visitor;

    private static List<SshEvent> Failures(string address, int count, DateTimeOffset from, TimeSpan step, int port = 1000) =>
        [.. Enumerable.Range(0, count).Select(i => Failed(address, from + (step * i), port + i))];

    private static SshEvent Failed(string address, DateTimeOffset at, int port) =>
        new(SshEventKind.FailedPassword, IPAddress.Parse(address), port, "root", false, "password", at.ToUnixTimeMilliseconds());

    private static SshEvent Event(SshEventKind kind, DateTimeOffset at, string user, bool invalid = false) =>
        new(kind, IPAddress.Parse("203.0.113.7"), 51234, user, invalid, null, at.ToUnixTimeMilliseconds());
}
