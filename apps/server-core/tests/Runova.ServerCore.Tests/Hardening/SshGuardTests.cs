using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The SSH guard end to end over fakes of sshd's log, sshd's settings and the firewall: guesses
/// counted by the hour with the log position in one save, one alert while someone keeps guessing
/// and sshd accepts passwords (D006), auto-block when an Owner turned it on, and the settings.
/// </summary>
public sealed class SshGuardTests : IAsyncLifetime
{
    private const long Start = 1_800_000_000_000;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(Start));
    private readonly FakeSshLog _log = new();
    private readonly SshGuardFirewall _firewall = new();
    private readonly SshFacts _facts = new();
    private readonly FakePasswordPolicy _policy = new();
    private TestDatabase _database = null!;
    private AlertCenter _alerts = null!;
    private SshBlocks _blocks = null!;
    private SshGuard _guard = null!;

    private long Now => _clock.GetUtcNow().ToUnixTimeMilliseconds();

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        _alerts = new AlertCenter(_database.Contexts, _clock, new Redactor(), NullLogger<AlertCenter>.Instance);
        _blocks = new SshBlocks(
            _database.Contexts,
            _firewall,
            new SshPorts([22]),
            _facts,
            new AuditLog(_database.Contexts, _clock, new Redactor()),
            _clock,
            NullLogger<SshBlocks>.Instance);
        _guard = NewGuard();
    }

    public async ValueTask DisposeAsync()
    {
        _guard.Dispose();
        _blocks.Dispose();
        _alerts.Dispose();
        await _database.DisposeAsync();
    }

    private SshGuard NewGuard() => new(
        _database.Contexts,
        _log,
        _blocks,
        _firewall,
        _alerts,
        _policy,
        [],
        new SshGuardOptions(RunInBackground: false),
        _clock,
        NullLogger<SshGuard>.Instance);

    private async Task<AlertInfo?> OpenAlertAsync() =>
        (await _alerts.OpenAsync(AlertKind.SshBruteForce, Cancel)).SingleOrDefault(a => a.Resource == SshGuard.Resource);

    private Task TickAsync() => _guard.TickAsync(Cancel);

    [Fact]
    public async Task Guesses_are_counted_by_address_and_user_name_and_a_new_guard_goes_on_from_the_saved_position()
    {
        _log.Fail("198.51.100.24", "root", Now - 1000, count: 3);
        _log.Fail("198.51.100.25", "admin", Now - 500);
        await TickAsync();

        var restarted = NewGuard();
        _log.Fail("198.51.100.24", "oracle", Now);
        await restarted.TickAsync(Cancel);
        restarted.Dispose();

        Assert.Equal(4, _log.Asked[^1].Offset);
        var attempts = await _guard.AttemptsAsync(Cancel);
        Assert.Equal((5, 5), (attempts.Last24Hours, attempts.Last7Days));
        Assert.Equal([("198.51.100.24", 4), ("198.51.100.25", 1)], attempts.Addresses.Select(a => (a.Address, a.Count)));
        Assert.Equal([("root", 3), ("admin", 1), ("oracle", 1)], attempts.Users.Select(u => (u.UserName, u.Count)));
    }

    [Fact]
    public async Task One_guess_short_of_the_threshold_raises_nothing_and_the_threshold_raises_one_alert_naming_the_address()
    {
        _log.Fail("198.51.100.24", "root", Now, count: 9);
        await TickAsync();
        Assert.Null(await OpenAlertAsync());

        _log.Fail("198.51.100.24", "root", Now);
        await TickAsync();

        var alert = Assert.IsType<AlertInfo>(await OpenAlertAsync());
        Assert.Equal(AlertSeverity.Warning, alert.Severity);
        Assert.StartsWith("10 wrong SSH passwords from 1 address: 198.51.100.24 (10).", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task With_passwords_off_guesses_are_counted_but_no_alert_is_raised()
    {
        _policy.Accepted = false;
        _log.Fail("198.51.100.24", "root", Now, count: 12);

        await TickAsync();

        Assert.Null(await OpenAlertAsync());
        Assert.Equal(12, (await _guard.AttemptsAsync(Cancel)).Last24Hours);
        Assert.False((await _guard.AttemptsAsync(Cancel)).PasswordsAccepted);
    }

    [Fact]
    public async Task An_open_alert_resolves_once_passwords_are_turned_off_and_comes_back_if_they_are_turned_on_again()
    {
        _log.Fail("198.51.100.24", "root", Now, count: 10);
        await TickAsync();
        Assert.NotNull(await OpenAlertAsync());

        _policy.Accepted = false;
        _clock.Advance(SshGuard.PolicyEvery);
        _log.Fail("198.51.100.24", "root", Now);
        await TickAsync();
        Assert.Null(await OpenAlertAsync());

        _policy.Accepted = true;
        _clock.Advance(SshGuard.PolicyEvery);
        _log.Fail("198.51.100.24", "root", Now);
        await TickAsync();
        Assert.NotNull(await OpenAlertAsync());
    }

    [Fact]
    public async Task When_sshds_settings_cannot_be_read_the_alert_is_raised_to_be_safe()
    {
        _policy.Accepted = null;
        _log.Fail("198.51.100.24", "root", Now, count: 10);

        await TickAsync();

        Assert.NotNull(await OpenAlertAsync());
    }

    [Fact]
    public async Task Ten_quiet_minutes_resolve_the_alert()
    {
        _log.Fail("198.51.100.24", "root", Now, count: 10);
        await TickAsync();

        _clock.Advance(SshGuard.QuietToResolve - TimeSpan.FromSeconds(1));
        await TickAsync();
        Assert.NotNull(await OpenAlertAsync());
        _clock.Advance(TimeSpan.FromSeconds(1));
        await TickAsync();

        Assert.Null(await OpenAlertAsync());
    }

    [Fact]
    public async Task Five_guessing_addresses_make_it_critical()
    {
        for (var i = 1; i <= 5; i++)
        {
            _log.Fail($"198.51.100.{i}", "root", Now, count: 10);
        }

        await TickAsync();

        var alert = Assert.IsType<AlertInfo>(await OpenAlertAsync());
        Assert.Equal(AlertSeverity.Critical, alert.Severity);
        Assert.Contains("from 5 addresses", alert.Message, StringComparison.Ordinal);
        Assert.Contains("and 2 more", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Old_lines_read_after_a_restart_count_but_do_not_raise_an_alert()
    {
        _log.Fail("198.51.100.24", "root", Now - (3 * 3_600_000), count: 50);

        await TickAsync();

        Assert.Null(await OpenAlertAsync());
        Assert.Equal(50, (await _guard.AttemptsAsync(Cancel)).Last24Hours);
    }

    [Fact]
    public async Task Without_auto_block_a_guesser_is_only_reported()
    {
        _log.Fail("198.51.100.24", "root", Now, count: 20);

        await TickAsync();

        Assert.Empty(_firewall.Blocks);
    }

    [Fact]
    public async Task With_auto_block_a_guesser_is_blocked_for_the_first_step_of_the_ladder_and_shows_as_blocked()
    {
        await _guard.SaveSettingsAsync(new SaveSshGuardSettingsRequest(true, 5, 10, 30), "maria", Cancel);
        await _guard.SaveAutoBlockAsync(true, "maria", Cancel);
        _log.Fail("198.51.100.24", "root", Now, count: 5);

        await TickAsync();

        Assert.Equal(["198.51.100.24/32 22"], _firewall.Blocks);
        var listed = Assert.Single((await _guard.AttemptsAsync(Cancel)).Addresses);
        // The ladder, not the length for blocks by hand (T034): one hour by default.
        Assert.Equal(Now + (60 * 60_000), listed.BlockedUntilUnixMs);
        Assert.NotNull(listed.BlockId);
    }

    [Fact]
    public async Task A_guesser_let_back_in_who_guesses_again_is_blocked_at_once_for_the_next_step()
    {
        await _guard.SaveSettingsAsync(new SaveSshGuardSettingsRequest(true, 5, 10, 30), "maria", Cancel);
        await _guard.SaveAutoBlockAsync(true, "maria", Cancel);
        _log.Fail("198.51.100.24", "root", Now, count: 5);
        await TickAsync();
        var block = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Empty(await _blocks.UnblockAsync(block.Id, new SshBlockActor("maria"), Cancel));
        Assert.Empty(_firewall.Blocks);

        _clock.Advance(TimeSpan.FromSeconds(5));
        _log.Fail("198.51.100.24", "root", Now, count: 1);
        await TickAsync();

        Assert.Equal(["198.51.100.24/32 22"], _firewall.Blocks);
        var again = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.Equal((2, Now + (1440 * 60_000L)), (again.Offence, again.ExpiresAtUnixMs));
    }

    [Fact]
    public async Task Auto_block_never_blocks_the_address_the_app_is_connected_from()
    {
        await _guard.SaveAutoBlockAsync(true, "maria", Cancel);
        _facts.Value = _facts.Value with { Apps = [IpKey.FromAddress(IPAddress.Parse("203.0.113.50"))] };
        _log.Fail("203.0.113.50", "root", Now, count: 20);

        await TickAsync();

        Assert.Empty(_firewall.Blocks);
        Assert.NotNull(await OpenAlertAsync());
    }

    [Fact]
    public async Task A_successful_sign_in_is_kept_so_auto_block_can_leave_it_alone()
    {
        _log.Accept("198.51.100.40", "maria", Now);

        await TickAsync();

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var signIn = Assert.Single(await db.SshSignIns.ToListAsync(Cancel));
        Assert.Equal(("198.51.100.40", Now), (signIn.Address, signIn.LastAt));
    }

    [Fact]
    public async Task A_guard_turned_off_reads_nothing_and_resolves_its_alert()
    {
        _log.Fail("198.51.100.24", "root", Now, count: 10);
        await TickAsync();
        var reads = _log.Asked.Count;

        await _guard.SaveSettingsAsync(new SaveSshGuardSettingsRequest(false, 10, 10, 60), "maria", Cancel);
        _log.Fail("198.51.100.24", "root", Now, count: 10);
        await TickAsync();

        Assert.Equal(reads, _log.Asked.Count);
        Assert.Null(await OpenAlertAsync());
    }

    [Fact]
    public async Task A_backlog_is_read_in_several_reads_in_one_tick()
    {
        _log.BatchSize = 4;
        _log.Fail("198.51.100.24", "root", Now - 60_000, count: 10);

        await TickAsync();

        Assert.Equal(3, _log.Asked.Count);
        Assert.NotNull(await OpenAlertAsync());
    }

    [Theory]
    [InlineData(2, 10, 60)]
    [InlineData(101, 10, 60)]
    [InlineData(10, 0, 60)]
    [InlineData(10, 1441, 60)]
    [InlineData(10, 10, 0)]
    [InlineData(10, 10, SshBlocks.MaxBlockMinutes + 1)]
    public async Task Settings_out_of_range_are_refused_and_nothing_changes(int attempts, int window, int block)
    {
        var result = await _guard.SaveSettingsAsync(new SaveSshGuardSettingsRequest(true, attempts, window, block), "maria", Cancel);

        Assert.Single(result.Problems);
        Assert.Equal(new SshGuardSettings(true, 10, 10, false, 60), result.Settings);
    }

    [Fact]
    public async Task Saved_settings_say_who_saved_them_and_auto_block_stays_as_it_was()
    {
        await _guard.SaveAutoBlockAsync(true, "olga", Cancel);
        _clock.Advance(TimeSpan.FromMinutes(1));

        var result = await _guard.SaveSettingsAsync(new SaveSshGuardSettingsRequest(true, 6, 15, 120), "maria", Cancel);

        Assert.Empty(result.Problems);
        Assert.Equal(new SshGuardSettings(true, 6, 15, true, 120, Now, "maria"), result.Settings);
        Assert.Equal(result.Settings, await NewGuard().SettingsAsync(Cancel));
    }

    [Fact]
    public async Task The_card_shows_why_the_log_cannot_be_read()
    {
        _log.Problem = SshLogReader.NoLog;

        await TickAsync();

        Assert.Equal(SshLogReader.NoLog, (await _guard.AttemptsAsync(Cancel)).ReadProblem);
    }

    [Fact]
    public async Task Counts_older_than_eight_days_are_pruned()
    {
        _log.Fail("198.51.100.24", "root", Now, count: 2);
        await TickAsync();

        _clock.Advance(TimeSpan.FromDays(SshGuard.KeepDays) + TimeSpan.FromHours(2));
        await TickAsync();

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Empty(await db.SshAttemptHours.ToListAsync(Cancel));
        Assert.Empty(await db.SshUserHours.ToListAsync(Cancel));
    }

    [Fact]
    public async Task An_alert_left_open_by_an_earlier_run_resolves_after_ten_quiet_minutes()
    {
        await _alerts.RaiseAsync(AlertKind.SshBruteForce, SshGuard.Resource, AlertSeverity.Warning, "old", Cancel);

        await _guard.AssumeOpenAsync(Cancel);
        _clock.Advance(SshGuard.QuietToResolve);
        await TickAsync();

        Assert.Null(await OpenAlertAsync());
    }
}
