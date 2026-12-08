using System.Globalization;
using System.Net;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

internal sealed record SshGuardOptions(bool RunInBackground = true);

/// <summary>Whether sshd lets a password in now; null when its settings could not be read.</summary>
internal interface ISshPasswordPolicy
{
    Task<bool?> PasswordsAcceptedAsync(CancellationToken cancellationToken);
}

internal sealed class SshdPasswordPolicy(SshHardeningManager ssh) : ISshPasswordPolicy
{
    public async Task<bool?> PasswordsAcceptedAsync(CancellationToken cancellationToken)
    {
        var policy = await ssh.PolicyAsync(cancellationToken);
        return policy.Error is null ? SshdPolicy.PasswordsOpen(policy) : null;
    }
}

/// <summary>Another reader of sshd's events (D004): each batch goes to every sink once it is saved.</summary>
internal interface ISshEventSink
{
    Task ObserveAsync(IReadOnlyList<SshEvent> events, CancellationToken cancellationToken);
}

/// <summary>
/// The SSH guard (T031). Every five seconds it reads sshd's log on from where it stopped, counts
/// wrong passwords by the hour (per address and per user name), and keeps the position with the
/// counts in one save, so a restart neither loses nor repeats a guess. An address that guesses
/// <see cref="SshGuardSetting.Attempts"/> times within the window is flagged: it joins the one
/// <see cref="AlertKind.SshBruteForce"/> alert (resource <see cref="Resource"/>), and with auto-block
/// on it is blocked at the firewall. The alert is raised only while sshd accepts passwords (D006):
/// with key-only sign-in a guess cannot succeed, so it would only be noise; it resolves when
/// passwords are turned off or after ten quiet minutes. Counting and auto-block go on either way.
/// </summary>
internal sealed partial class SshGuard(
    IDbContextFactory<CoreDbContext> contexts,
    ISshLog log,
    SshBlocks blocks,
    IFirewallGuard firewall,
    AlertCenter alerts,
    ISshPasswordPolicy policy,
    IEnumerable<ISshEventSink> sinks,
    SshGuardOptions options,
    TimeProvider time,
    ILogger<SshGuard> logger,
    GeoCountry? geo = null) : BackgroundService
{
    public const string Resource = "ssh";

    public const int MinAttempts = 3;

    public const int MaxAttempts = 100;

    public const int MaxWindowMinutes = 24 * 60;

    public const int KeepDays = 8;

    public const int ListedAddresses = 50;

    public const int ListedUsers = 20;

    public static readonly TimeSpan Every = TimeSpan.FromSeconds(5);

    public static readonly TimeSpan QuietToResolve = TimeSpan.FromMinutes(10);

    public static readonly TimeSpan UpdateEvery = TimeSpan.FromMinutes(1);

    public static readonly TimeSpan PolicyEvery = TimeSpan.FromMinutes(1);

    public static readonly TimeSpan SweepEvery = TimeSpan.FromMinutes(1);

    public static readonly TimeSpan PruneEvery = TimeSpan.FromHours(1);

    /// <summary>How many reads one tick makes at most while the log has more (a backlog after a restart).</summary>
    private const int MaxReadsPerTick = 8;

    private const int TopNamed = 3;

    private const int CriticalAddresses = 5;

    private const int CriticalFactor = 10;

    private const long HourMs = 3_600_000;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly SshGuessDetector _detector = new(time);
    private readonly ISshEventSink[] _sinks = [.. sinks];
    private SshGuardSetting? _settings;
    private SshLogPosition? _position;
    private Incident? _incident;
    private bool? _passwords;
    private DateTimeOffset _policyAt = DateTimeOffset.MinValue;
    private DateTimeOffset _sweptAt = DateTimeOffset.MinValue;
    private DateTimeOffset _prunedAt = DateTimeOffset.MinValue;
    private DateTimeOffset _offeredAt = DateTimeOffset.MinValue;
    private bool _newlyPending;
    private string? _readProblem;

    public override void Dispose()
    {
        _gate.Dispose();
        base.Dispose();
    }

    /// <summary>One pass: read, count, alert, auto-block; the sweep once a minute and pruning once an hour.</summary>
    public async Task TickAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var settings = await SettingsRowAsync(cancellationToken);
            var now = time.GetUtcNow();
            // Before the read, so a new guess from an address a person let back in counts toward a block at once.
            ForgetLetIn();
            if (settings.Enabled)
            {
                _detector.Configure(settings.Attempts, settings.WindowMinutes);
                await ReadAsync(cancellationToken);
                await AlertAsync(cancellationToken);
                if (settings.AutoBlock)
                {
                    await AutoBlockAsync(cancellationToken);
                }
            }
            else if (_incident is { } open)
            {
                _incident = null;
                _readProblem = null;
                if (open.Raised)
                {
                    await SafelyAsync(() => alerts.ResolveAsync(AlertKind.SshBruteForce, Resource, cancellationToken));
                }
            }

            // Blocks end and missing rules come back with the guard on or off.
            if (now - _sweptAt >= SweepEvery)
            {
                _sweptAt = now;
                await SafelyAsync(() => blocks.SweepAsync(cancellationToken));
            }

            if (now - _prunedAt >= PruneEvery)
            {
                _prunedAt = now;
                await SafelyAsync(() => PruneAsync(cancellationToken));
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<SshGuardSettings> SettingsAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return SshGuardMapper.ToSettings(await SettingsRowAsync(cancellationToken));
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Everything but auto-block. Problems say what is out of range; nothing is saved then.</summary>
    public async Task<SshGuardSaveResult> SaveSettingsAsync(SaveSshGuardSettingsRequest request, string by, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var problems = new List<string>();
        if (request.Attempts is < MinAttempts or > MaxAttempts)
        {
            problems.Add($"Flag an address after {MinAttempts} to {MaxAttempts} wrong passwords.");
        }

        if (request.WindowMinutes is < 1 or > MaxWindowMinutes)
        {
            problems.Add($"Count wrong passwords over 1 to {MaxWindowMinutes} minutes.");
        }

        if (request.BlockMinutes is < 1 or > SshBlocks.MaxBlockMinutes)
        {
            problems.Add($"A block lasts 1 to {SshBlocks.MaxBlockMinutes} minutes (30 days).");
        }

        return await SaveAsync(problems, row => SshGuardMapper.Apply(request, row, time.GetUtcNow().ToUnixTimeMilliseconds(), by), cancellationToken);
    }

    /// <summary>Auto-block on or off (an Owner's call, with a step-up; the hub checks that).</summary>
    public Task<SshGuardSaveResult> SaveAutoBlockAsync(bool autoBlock, string by, CancellationToken cancellationToken) =>
        SaveAsync([], row =>
        {
            row.AutoBlock = autoBlock;
            row.ChangedAt = time.GetUtcNow().ToUnixTimeMilliseconds();
            row.ChangedBy = by;
        }, cancellationToken);

    /// <summary>The SSH sign-ins card: the last day and week of guesses, the top addresses and user names, and what can be done.</summary>
    public async Task<SshAttemptsInfo> AttemptsAsync(CancellationToken cancellationToken)
    {
        var settings = await SettingsAsync(cancellationToken);
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        var day = HourOf(now - (24 * HourMs));
        var week = HourOf(now - (7 * 24 * HourMs));
        List<SshAttemptAddressInfo> addresses;
        int last24;
        int last7;
        SshAttemptUserInfo[] users;
        await using (var db = await contexts.CreateDbContextAsync(cancellationToken))
        {
            var hours = db.SshAttemptHours.AsNoTracking().Where(h => h.HourUnixMs >= week);
            last7 = await hours.SumAsync(h => h.Count, cancellationToken);
            last24 = await hours.Where(h => h.HourUnixMs >= day).SumAsync(h => h.Count, cancellationToken);
            var top = await hours
                .GroupBy(h => h.Address)
                .Select(g => new { Address = g.Key, Count = g.Sum(h => h.Count), Last = g.Max(h => h.LastAt), Country = g.Max(h => h.Country) })
                .OrderByDescending(g => g.Count)
                .ThenByDescending(g => g.Last)
                .Take(ListedAddresses)
                .ToListAsync(cancellationToken);
            var blocked = await blocks.ActiveByNetworkAsync(cancellationToken);
            var byAddress = blocked.ToDictionary(pair => SshGuardMapper.AddressOf(pair.Key), pair => pair.Value, StringComparer.Ordinal);
            addresses = [.. top.Select(row => byAddress.TryGetValue(row.Address, out var block)
                ? new SshAttemptAddressInfo(row.Address, row.Count, row.Last, row.Country, block.Id, block.Until)
                : new SshAttemptAddressInfo(row.Address, row.Count, row.Last, row.Country))];
            users = [.. (await db.SshUserHours.AsNoTracking()
                .Where(h => h.HourUnixMs >= week)
                .GroupBy(h => h.UserName)
                .Select(g => new { UserName = g.Key, Count = g.Sum(h => h.Count) })
                .OrderByDescending(g => g.Count)
                .ThenBy(g => g.UserName)
                .Take(ListedUsers)
                .ToListAsync(cancellationToken))
                .Select(row => new SshAttemptUserInfo(row.UserName, row.Count))];
        }

        var passwords = await PasswordsAsync(cancellationToken);
        var (kind, active) = await FirewallAsync(cancellationToken);
        return new SshAttemptsInfo(last24, last7, [.. addresses], users, passwords, kind, active, settings, settings.Enabled ? _readProblem : null);
    }

    /// <summary>An alert left open by an earlier run resolves like any other once the guessing stops.</summary>
    public async Task AssumeOpenAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        if ((await alerts.OpenAsync(AlertKind.SshBruteForce, cancellationToken)).Any(open => open.Resource == Resource))
        {
            await _gate.WaitAsync(cancellationToken);
            try
            {
                _incident ??= new Incident { LastActivity = now, Raised = true, RaisedAt = now };
            }
            finally
            {
                _gate.Release();
            }
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.RunInBackground)
        {
            return;
        }

        try
        {
            await AssumeOpenAsync(stoppingToken);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogTickFailed(logger, error);
        }

        using var timer = new PeriodicTimer(Every, TimeProvider.System);
        do
        {
            try
            {
                await TickAsync(stoppingToken);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                LogTickFailed(logger, error);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task ReadAsync(CancellationToken cancellationToken)
    {
        _position ??= await LoadPositionAsync(cancellationToken);
        for (var read = 0; read < MaxReadsPerTick; read++)
        {
            var batch = await log.ReadAsync(_position, cancellationToken);
            _readProblem = batch.Problem;
            var found = _detector.Observe(batch.Events);
            if (batch.Events.Count > 0 || batch.Position != _position)
            {
                await SaveBatchAsync(batch, found, cancellationToken);
            }

            _position = batch.Position;
            Note(found);
            foreach (var sink in _sinks)
            {
                await SafelyAsync(() => sink.ObserveAsync(batch.Events, cancellationToken));
            }

            if (!batch.More)
            {
                break;
            }
        }
    }

    /// <summary>The guesses by hour, the sign-ins and the new position, in one save.</summary>
    private async Task SaveBatchAsync(SshLogBatch batch, SshDetection found, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await CoreDatabase.BeginWriteAsync(db, cancellationToken);
        var byAddress = found.Attempts
            .GroupBy(a => (Hour: HourOf(a.AtUnixMs), Address: a.Visitor.Text))
            .ToList();
        if (byAddress.Count > 0)
        {
            var hours = byAddress.Select(g => g.Key.Hour).Distinct().ToList();
            var keys = byAddress.Select(g => g.Key.Address).Distinct().ToList();
            var rows = await db.SshAttemptHours.Where(h => hours.Contains(h.HourUnixMs) && keys.Contains(h.Address)).ToDictionaryAsync(h => (h.HourUnixMs, h.Address), cancellationToken);
            foreach (var group in byAddress)
            {
                if (!rows.TryGetValue(group.Key, out var row))
                {
                    row = new SshAttemptHour { HourUnixMs = group.Key.Hour, Address = group.Key.Address, Country = Country(group.First().Visitor.Base) };
                    db.SshAttemptHours.Add(row);
                    rows[group.Key] = row;
                }

                row.Count += group.Count();
                row.LastAt = Math.Max(row.LastAt, group.Max(a => a.AtUnixMs));
            }
        }

        var byUser = found.Attempts
            .Where(a => !string.IsNullOrEmpty(a.User))
            .GroupBy(a => (Hour: HourOf(a.AtUnixMs), User: a.User!))
            .ToList();
        if (byUser.Count > 0)
        {
            var hours = byUser.Select(g => g.Key.Hour).Distinct().ToList();
            var names = byUser.Select(g => g.Key.User).Distinct().ToList();
            var rows = await db.SshUserHours.Where(h => hours.Contains(h.HourUnixMs) && names.Contains(h.UserName)).ToDictionaryAsync(h => (h.HourUnixMs, h.UserName), cancellationToken);
            foreach (var group in byUser)
            {
                if (!rows.TryGetValue(group.Key, out var row))
                {
                    row = new SshUserHour { HourUnixMs = group.Key.Hour, UserName = group.Key.User };
                    db.SshUserHours.Add(row);
                    rows[group.Key] = row;
                }

                row.Count += group.Count();
            }
        }

        var signIns = batch.Events
            .Where(e => e.Kind == SshEventKind.Accepted)
            .GroupBy(e => IpKey.FromAddress(e.Address).Visitor.Text)
            .ToDictionary(g => g.Key, g => g.Max(e => e.AtUnixMs), StringComparer.Ordinal);
        if (signIns.Count > 0)
        {
            var keys = signIns.Keys.ToList();
            var rows = await db.SshSignIns.Where(s => keys.Contains(s.Address)).ToDictionaryAsync(s => s.Address, StringComparer.Ordinal, cancellationToken);
            foreach (var (address, at) in signIns)
            {
                if (!rows.TryGetValue(address, out var row))
                {
                    row = new SshSignIn { Address = address };
                    db.SshSignIns.Add(row);
                }

                row.LastAt = Math.Max(row.LastAt, at);
            }
        }

        var state = await db.SshLogStates.FirstOrDefaultAsync(s => s.Id == SshLogState.SingletonId, cancellationToken);
        if (state is null)
        {
            state = new SshLogState { Position = string.Empty };
            db.SshLogStates.Add(state);
        }

        state.Position = batch.Position.ToJson();
        state.UpdatedAt = time.GetUtcNow().ToUnixTimeMilliseconds();
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    /// <summary>The flagged addresses join the incident; later guesses from them add to it.</summary>
    private void Note(SshDetection found)
    {
        var now = time.GetUtcNow();
        foreach (var attempt in found.Attempts)
        {
            if (_incident?.Addresses.TryGetValue(attempt.Visitor, out var known) == true)
            {
                known.Count++;
                known.Last = Math.Max(known.Last, attempt.AtUnixMs);
                _incident.LastActivity = now;
                _incident.Dirty = true;
                if (known.BlockedUntil <= now.ToUnixTimeMilliseconds() && !known.Pending)
                {
                    known.Pending = true;
                    _newlyPending = true;
                }
            }
        }

        foreach (var flagged in found.Flagged)
        {
            _incident ??= new Incident();
            _incident.LastActivity = now;
            _incident.Dirty = true;
            if (!_incident.Addresses.TryGetValue(flagged.Visitor, out var offender))
            {
                // Guesses after the flag in this same batch were counted above only for offenders known then.
                var later = found.Attempts.Count(a => a.Visitor == flagged.Visitor && a.AtUnixMs > flagged.AtUnixMs);
                offender = new Offender(flagged.Visitor, flagged.Address)
                {
                    Count = flagged.Count + later,
                    Last = flagged.AtUnixMs,
                    Country = Country(flagged.Visitor.Base),
                    Pending = true,
                };
                _incident.Addresses[flagged.Visitor] = offender;
                _newlyPending = true;
            }
        }
    }

    private async Task AlertAsync(CancellationToken cancellationToken)
    {
        if (_incident is not { } incident)
        {
            return;
        }

        var now = time.GetUtcNow();
        if (now - incident.LastActivity >= QuietToResolve)
        {
            _incident = null;
            if (incident.Raised)
            {
                await SafelyAsync(() => alerts.ResolveAsync(AlertKind.SshBruteForce, Resource, cancellationToken));
            }

            return;
        }

        if (now - _policyAt >= PolicyEvery)
        {
            _policyAt = now;
            _passwords = await PasswordsAsync(cancellationToken);
        }

        // D006: with passwords off a guess cannot get in, so there is nothing to alert about.
        if (_passwords == false)
        {
            if (incident.Raised)
            {
                incident.Raised = false;
                incident.Dirty = true;
                await SafelyAsync(() => alerts.ResolveAsync(AlertKind.SshBruteForce, Resource, cancellationToken));
            }

            return;
        }

        if (!incident.Dirty || incident.Addresses.Count == 0)
        {
            return;
        }

        var severity = incident.Addresses.Count >= CriticalAddresses || incident.Addresses.Values.Any(o => o.Count >= CriticalFactor * _detector.Attempts)
            ? AlertSeverity.Critical
            : AlertSeverity.Warning;
        if (incident.Raised && severity <= incident.Severity && now - incident.RaisedAt < UpdateEvery)
        {
            return;
        }

        var message = MessageOf(incident);
        await SafelyAsync(() => alerts.RaiseAsync(AlertKind.SshBruteForce, Resource, severity, message, cancellationToken));
        incident.Raised = true;
        incident.Severity = severity;
        incident.RaisedAt = now;
        incident.Dirty = false;
    }

    private async Task AutoBlockAsync(CancellationToken cancellationToken)
    {
        if (_incident is not { } incident)
        {
            return;
        }

        var now = time.GetUtcNow();
        if (!_newlyPending && now - _offeredAt < UpdateEvery)
        {
            return;
        }

        _newlyPending = false;
        _offeredAt = now;
        var nowMs = now.ToUnixTimeMilliseconds();
        var pending = incident.Addresses.Values.Where(o => o.Pending && o.BlockedUntil <= nowMs).ToList();
        if (pending.Count == 0)
        {
            return;
        }

        await SafelyAsync(async () =>
        {
            // One ladder per server: the one saved with the nginx auto-block settings (T034).
            AutoBlockSettings ladder;
            await using (var db = await contexts.CreateDbContextAsync(cancellationToken))
            {
                ladder = await BlockHistoryStore.SettingsAsync(db, cancellationToken);
            }

            var blocked = await blocks.AutoBlockAsync([.. pending.Select(o => new SshFlagged(o.Visitor, o.Address, o.Count, o.Last))], ladder, cancellationToken);
            foreach (var done in blocked)
            {
                if (incident.Addresses.TryGetValue(done.Flagged.Visitor, out var offender))
                {
                    offender.Pending = false;
                    offender.BlockedUntil = done.ExpiresAt;
                }
            }
        });
    }

    /// <summary>A block a person lifted no longer holds its address back: its next guess is offered for a block again.</summary>
    private void ForgetLetIn()
    {
        foreach (var text in blocks.TakeLetIn())
        {
            if (_incident is { } incident
                && IPNetwork.TryParse(text, out var network)
                && incident.Addresses.TryGetValue(new IpNetwork(IpKey.FromAddress(network.BaseAddress), network.PrefixLength), out var offender))
            {
                offender.BlockedUntil = 0;
            }
        }
    }

    private async Task PruneAsync(CancellationToken cancellationToken)
    {
        var cutoff = time.GetUtcNow().AddDays(-KeepDays).ToUnixTimeMilliseconds();
        var signInCutoff = (time.GetUtcNow() - (2 * SshNeverBlockSource.SignedInWithin)).ToUnixTimeMilliseconds();
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await db.SshAttemptHours.Where(h => h.HourUnixMs < cutoff).ExecuteDeleteAsync(cancellationToken);
        await db.SshUserHours.Where(h => h.HourUnixMs < cutoff).ExecuteDeleteAsync(cancellationToken);
        await db.SshSignIns.Where(s => s.LastAt < signInCutoff).ExecuteDeleteAsync(cancellationToken);
        var ladder = await BlockHistoryStore.SettingsAsync(db, cancellationToken);
        await BlockHistoryStore.PruneAsync(db, BlockSource.Ssh, time, BlockLadder.LookbackOf(ladder), cancellationToken);
    }

    private async Task<SshGuardSaveResult> SaveAsync(List<string> problems, Action<SshGuardSetting> change, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            if (problems.Count > 0)
            {
                return new SshGuardSaveResult([.. problems], SshGuardMapper.ToSettings(await SettingsRowAsync(cancellationToken)));
            }

            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var row = await db.SshGuardSettings.FirstOrDefaultAsync(s => s.Id == SshGuardSetting.SingletonId, cancellationToken);
            if (row is null)
            {
                row = new SshGuardSetting();
                db.SshGuardSettings.Add(row);
            }

            change(row);
            await db.SaveChangesAsync(cancellationToken);
            _settings = row;
            _offeredAt = DateTimeOffset.MinValue;
            return new SshGuardSaveResult([], SshGuardMapper.ToSettings(row));
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<SshGuardSetting> SettingsRowAsync(CancellationToken cancellationToken)
    {
        if (_settings is { } known)
        {
            return known;
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        _settings = await db.SshGuardSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Id == SshGuardSetting.SingletonId, cancellationToken) ?? new SshGuardSetting();
        return _settings;
    }

    private async Task<SshLogPosition> LoadPositionAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var json = await db.SshLogStates.AsNoTracking().Where(s => s.Id == SshLogState.SingletonId).Select(s => s.Position).FirstOrDefaultAsync(cancellationToken);
        return SshLogPosition.FromJson(json);
    }

    private async Task<bool?> PasswordsAsync(CancellationToken cancellationToken)
    {
        try
        {
            return await policy.PasswordsAcceptedAsync(cancellationToken);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogPolicyFailed(logger, error);
            return null;
        }
    }

    private async Task<(FirewallBackendKind Kind, bool Active)> FirewallAsync(CancellationToken cancellationToken)
    {
        try
        {
            var status = await firewall.StatusAsync(cancellationToken);
            return (status.Installed ? status.Backend : FirewallBackendKind.None, status.Installed && status.Active);
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogPolicyFailed(logger, error);
            return (FirewallBackendKind.None, false);
        }
    }

    private static string MessageOf(Incident incident)
    {
        var total = incident.Addresses.Values.Sum(o => o.Count);
        var top = incident.Addresses.Values
            .OrderByDescending(o => o.Count)
            .ThenBy(o => o.Visitor.Text, StringComparer.Ordinal)
            .Take(TopNamed)
            .Select(o => o.Country is null
                ? $"{o.Visitor.Text} ({o.Count.ToString(CultureInfo.InvariantCulture)})"
                : $"{o.Visitor.Text} ({o.Country}, {o.Count.ToString(CultureInfo.InvariantCulture)})");
        var count = incident.Addresses.Count;
        var more = count > TopNamed ? $" and {(count - TopNamed).ToString(CultureInfo.InvariantCulture)} more" : string.Empty;
        return $"{total.ToString(CultureInfo.InvariantCulture)} wrong SSH passwords from {count.ToString(CultureInfo.InvariantCulture)} "
            + $"{(count == 1 ? "address" : "addresses")}: {string.Join(", ", top)}{more}. "
            + "sshd still accepts passwords; turning password sign-in off stops this for good.";
    }

    private string? Country(IpKey address)
    {
        var country = geo?.Lookup(address);
        return country is null or GeoCountry.Unknown ? null : country;
    }

    private static long HourOf(long unixMs) => unixMs - (((unixMs % HourMs) + HourMs) % HourMs);

    private async Task SafelyAsync(Func<Task> work)
    {
        try
        {
            await work();
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogTickFailed(logger, error);
        }
    }

    private sealed class Incident
    {
        public Dictionary<IpNetwork, Offender> Addresses { get; } = [];

        public DateTimeOffset LastActivity { get; set; }

        public bool Raised { get; set; }

        public DateTimeOffset RaisedAt { get; set; }

        public AlertSeverity Severity { get; set; }

        public bool Dirty { get; set; }
    }

    private sealed class Offender(IpNetwork visitor, IPAddress address)
    {
        public IpNetwork Visitor { get; } = visitor;

        public IPAddress Address { get; } = address;

        public int Count { get; set; }

        public long Last { get; set; }

        public string? Country { get; init; }

        public bool Pending { get; set; }

        public long BlockedUntil { get; set; }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "SSH guard: a pass failed; trying again on the next tick.")]
    private static partial void LogTickFailed(ILogger logger, Exception error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "SSH guard: could not read sshd's settings or the firewall.")]
    private static partial void LogPolicyFailed(ILogger logger, Exception error);
}
