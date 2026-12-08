using System.Net;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// How long a sign-in waits for this app's own connection to show up before it tells anyone (the
/// SSH tunnel signs in a moment before the hub connects over it), and how many sign-ins are kept
/// at most whatever their age.
/// </summary>
internal sealed record SshSignInOptions(TimeSpan? AppGrace = null, int MaxRows = SshSignInOptions.DefaultMaxRows)
{
    public const int DefaultMaxRows = 20_000;

    public static readonly TimeSpan DefaultAppGrace = TimeSpan.FromSeconds(30);

    public TimeSpan Grace => AppGrace ?? DefaultAppGrace;
}

/// <summary>
/// SSH sign-ins (T033). A sink of the guard's one log reader (D004): every sign-in sshd accepted is
/// kept with its user, method, key, address and country, judged against the places that user
/// signed in from before (<see cref="SshPlaces"/>), and the places learned. A notice is an
/// <see cref="AlertKind.SshSignIn"/> alert (which Telegram and the app pass on), raised by the
/// policy (<see cref="SshSignInPolicy"/>) once the grace for this app's own connection is over.
/// Notices still to go out are rows in the database, so a restart does not lose them. Called
/// inside the guard's lock, so it never calls the guard.
/// </summary>
internal sealed partial class SshSignInRecorder(
    IDbContextFactory<CoreDbContext> contexts,
    AlertCenter alerts,
    IAppAddresses apps,
    SshSignInOptions options,
    TimeProvider time,
    ILogger<SshSignInRecorder> logger,
    GeoCountry? geo = null) : ISshEventSink, IDisposable
{
    public const string ResourcePrefix = "ssh-sign-in:";

    public const int MinKeepDays = 7;

    public const int MaxKeepDays = 365;

    public const int MaxTrusted = 100;

    public const int DefaultListed = 100;

    public const int MaxListed = 500;

    public static readonly TimeSpan PruneEvery = TimeSpan.FromHours(1);

    /// <summary>How long an address an app was connected from still counts as the app's.</summary>
    public static readonly TimeSpan AppRemembered = TimeSpan.FromDays(1);

    /// <summary>How long a sign-in's alert stays open.</summary>
    public static readonly TimeSpan AlertOpen = TimeSpan.FromDays(1);

    /// <summary>How long a place nobody signed in from is remembered.</summary>
    public static readonly TimeSpan PlaceKept = TimeSpan.FromDays(365);

    private const int NoticesPerPass = 100;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Dictionary<IpNetwork, DateTimeOffset> _appSeen = [];
    private SshSignInSetting? _settings;
    private IpNetwork[] _trusted = [];
    private DateTimeOffset _prunedAt = DateTimeOffset.MinValue;

    public void Dispose() => _gate.Dispose();

    public async Task ObserveAsync(IReadOnlyList<SshEvent> events, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(events);
        await _gate.WaitAsync(cancellationToken);
        try
        {
            var now = time.GetUtcNow();
            var settings = await SettingsRowAsync(cancellationToken);
            await NoteAppsAsync(now, cancellationToken);
            var accepted = events.Where(e => e.Kind == SshEventKind.Accepted && !string.IsNullOrEmpty(e.User)).ToList();
            if (accepted.Count > 0)
            {
                await RecordAsync(accepted, settings, cancellationToken);
            }

            await NotifyAsync(settings, now, cancellationToken);
            if (now - _prunedAt >= PruneEvery)
            {
                _prunedAt = now;
                await PruneAsync(settings, now, cancellationToken);
            }
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<SshSignInsInfo> ListAsync(SshSignInsQuery? query, CancellationToken cancellationToken)
    {
        var limit = Math.Clamp(query?.Limit ?? DefaultListed, 1, MaxListed);
        var settings = await SettingsAsync(cancellationToken);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = db.SshSignInHistory.AsNoTracking();
        if (!string.IsNullOrWhiteSpace(query?.Address))
        {
            if (!IPAddress.TryParse(query.Address.Trim(), out var address))
            {
                return new SshSignInsInfo([], settings);
            }

            var text = IpKey.FromAddress(address).ToString();
            rows = rows.Where(s => s.Address == text);
        }

        var items = await SshSignInMapper.ToInfos(rows.OrderByDescending(s => s.AtUnixMs).ThenByDescending(s => s.Id).Take(limit))
            .ToArrayAsync(cancellationToken);
        return new SshSignInsInfo(items, settings);
    }

    public async Task<SshSignInSettings> SettingsAsync(CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            return SshSignInMapper.ToSettings(await SettingsRowAsync(cancellationToken));
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<SshSignInSaveResult> SaveSettingsAsync(SaveSshSignInSettingsRequest request, string by, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var problems = new List<string>();
        if (!Enum.IsDefined(request.Notify))
        {
            problems.Add("Choose when sign-ins tell you: every sign-in, only from new places, or never.");
        }

        if (request.KeepDays is < MinKeepDays or > MaxKeepDays)
        {
            problems.Add($"Keep sign-ins for {MinKeepDays} to {MaxKeepDays} days.");
        }

        var trusted = new List<string>();
        foreach (var entry in (request.Trusted ?? []).Where(e => !string.IsNullOrWhiteSpace(e)).Select(e => e.Trim()))
        {
            if (Nginx.NginxAddresses.TryParseNetwork(entry, out var canonical, out _))
            {
                trusted.Add(canonical);
            }
            else
            {
                problems.Add($"'{Clip(entry)}' in the trusted list is not an address or a network like 203.0.113.0/24.");
            }
        }

        trusted = [.. trusted.Distinct(StringComparer.Ordinal)];
        if (trusted.Count > MaxTrusted)
        {
            problems.Add($"The trusted list holds at most {MaxTrusted} entries.");
        }

        await _gate.WaitAsync(cancellationToken);
        try
        {
            var row = await SettingsRowAsync(cancellationToken);
            if (problems.Count > 0)
            {
                return new SshSignInSaveResult([.. problems], SshSignInMapper.ToSettings(row));
            }

            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            var saved = await db.SshSignInSettings.SingleAsync(s => s.Id == SshSignInSetting.SingletonId, cancellationToken);
            SshSignInMapper.Apply(request with { Trusted = [.. trusted] }, saved, time.GetUtcNow().ToUnixTimeMilliseconds(), by);
            await db.SaveChangesAsync(cancellationToken);
            Use(saved);
            return new SshSignInSaveResult([], SshSignInMapper.ToSettings(saved));
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<SshSignInSetting> SettingsRowAsync(CancellationToken cancellationToken)
    {
        if (_settings is { } cached)
        {
            return cached;
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var row = await db.SshSignInSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Id == SshSignInSetting.SingletonId, cancellationToken);
        if (row is null)
        {
            row = new SshSignInSetting { StartedAtUnixMs = time.GetUtcNow().ToUnixTimeMilliseconds() };
            db.SshSignInSettings.Add(row);
            await db.SaveChangesAsync(cancellationToken);
        }

        Use(row);
        return row;
    }

    private void Use(SshSignInSetting row)
    {
        _settings = row;
        _trusted = [.. SshSignInMapper.ReadTrusted(row.Trusted)
            .Select(text => IpNetwork.TryParse(text, out var network) ? network : (IpNetwork?)null)
            .OfType<IpNetwork>()];
    }

    private async Task NoteAppsAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        try
        {
            foreach (var address in await apps.CurrentAsync(cancellationToken))
            {
                _appSeen[address.Visitor] = now;
            }
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogFailed(logger, error);
        }

        foreach (var old in _appSeen.Where(p => now - p.Value > AppRemembered).Select(p => p.Key).ToList())
        {
            _appSeen.Remove(old);
        }
    }

    private bool IsApp(IpKey address) => _appSeen.ContainsKey(address.Visitor);

    private async Task RecordAsync(List<SshEvent> accepted, SshSignInSetting settings, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await CoreDatabase.BeginWriteAsync(db, cancellationToken);
        var users = accepted.Select(e => e.User!).Distinct(StringComparer.Ordinal).ToList();
        var places = (await db.SshKnownPlaces.Where(p => users.Contains(p.User)).ToListAsync(cancellationToken))
            .GroupBy(p => p.User, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.ToDictionary(p => new SshKnownPlaceKey(p.Kind, p.Value)), StringComparer.Ordinal);
        foreach (var signIn in accepted.OrderBy(e => e.AtUnixMs))
        {
            var user = signIn.User!;
            var address = IpKey.FromAddress(signIn.Address);
            var network = SshPlaces.NetworkOf(address);
            var country = Country(address);
            if (!places.TryGetValue(user, out var known))
            {
                known = [];
                places[user] = known;
            }

            var verdict = SshPlaces.Judge(known.Keys, network, country);
            Learn(db, known, user, new SshKnownPlaceKey(SshPlaceKind.Network, network), signIn.AtUnixMs);
            if (country is not null)
            {
                Learn(db, known, user, new SshKnownPlaceKey(SshPlaceKind.Country, country), signIn.AtUnixMs);
            }

            var fromApp = IsApp(address);
            var trusted = _trusted.Any(n => n.Contains(address));
            var quiet = fromApp ? SshSignInQuiet.FromApp
                : trusted ? SshSignInQuiet.Trusted
                : signIn.AtUnixMs < settings.StartedAtUnixMs ? SshSignInQuiet.BeforeStart
                : SshSignInQuiet.None;
            db.SshSignInHistory.Add(new SshSignInRecord
            {
                User = user,
                Method = Clip(signIn.Method ?? "unknown", 64),
                Key = signIn.Key is null ? null : Clip(signIn.Key, 160),
                Address = address.ToString(),
                Port = signIn.Port,
                Country = country,
                Network = network,
                AtUnixMs = signIn.AtUnixMs,
                Place = verdict.Place,
                FromApp = fromApp,
                Trusted = trusted,
                Notice = SshSignInPolicy.Decide(settings.Notify, verdict.Place, quiet) is null ? SshSignInNotice.None : SshSignInNotice.Pending,
            });
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    private static void Learn(CoreDbContext db, Dictionary<SshKnownPlaceKey, SshKnownPlace> known, string user, SshKnownPlaceKey key, long at)
    {
        if (known.TryGetValue(key, out var place))
        {
            place.LastAtUnixMs = Math.Max(place.LastAtUnixMs, at);
            return;
        }

        place = new SshKnownPlace { User = user, Kind = key.Kind, Value = key.Value, FirstAtUnixMs = at, LastAtUnixMs = at };
        db.SshKnownPlaces.Add(place);
        known[key] = place;
    }

    /// <summary>Sends the notices whose grace is over, unless the app turned out to be behind them or the policy changed since.</summary>
    private async Task NotifyAsync(SshSignInSetting settings, DateTimeOffset now, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var pending = await db.SshSignInHistory
            .Where(s => s.Notice == SshSignInNotice.Pending)
            .OrderBy(s => s.Id)
            .Take(NoticesPerPass)
            .ToListAsync(cancellationToken);
        if (pending.Count == 0)
        {
            return;
        }

        var due = (now - options.Grace).ToUnixTimeMilliseconds();
        foreach (var row in pending)
        {
            var fromApp = IpKey.TryParse(row.Address, out var address) && IsApp(address);
            if (!fromApp && row.AtUnixMs > due)
            {
                continue;
            }

            var severity = SshSignInPolicy.Decide(settings.Notify, row.Place, fromApp ? SshSignInQuiet.FromApp : SshSignInQuiet.None);
            row.FromApp |= fromApp;
            if (severity is { } level)
            {
                await alerts.RaiseAsync(AlertKind.SshSignIn, ResourcePrefix + row.Id.ToString(System.Globalization.CultureInfo.InvariantCulture), level, SshSignInText.Message(row), cancellationToken);
            }

            row.Notice = severity is null ? SshSignInNotice.None : SshSignInNotice.Sent;
            await db.SaveChangesAsync(cancellationToken);
        }
    }

    private async Task PruneAsync(SshSignInSetting settings, DateTimeOffset now, CancellationToken cancellationToken)
    {
        try
        {
            var cutoff = now.AddDays(-settings.KeepDays).ToUnixTimeMilliseconds();
            var placeCutoff = (now - PlaceKept).ToUnixTimeMilliseconds();
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            await db.SshSignInHistory.Where(s => s.AtUnixMs < cutoff && s.Notice != SshSignInNotice.Pending).ExecuteDeleteAsync(cancellationToken);
            var edge = await db.SshSignInHistory
                .OrderByDescending(s => s.AtUnixMs)
                .ThenByDescending(s => s.Id)
                .Skip(options.MaxRows - 1)
                .Select(s => new { s.AtUnixMs, s.Id })
                .FirstOrDefaultAsync(cancellationToken);
            if (edge is not null)
            {
                await db.SshSignInHistory
                    .Where(s => s.AtUnixMs < edge.AtUnixMs || (s.AtUnixMs == edge.AtUnixMs && s.Id < edge.Id))
                    .ExecuteDeleteAsync(cancellationToken);
            }

            await db.SshKnownPlaces.Where(p => p.LastAtUnixMs < placeCutoff).ExecuteDeleteAsync(cancellationToken);
            var openUntil = (now - AlertOpen).ToUnixTimeMilliseconds();
            foreach (var alert in await alerts.OpenAsync(AlertKind.SshSignIn, cancellationToken))
            {
                if (alert.FirstSeenAtUnixMs <= openUntil)
                {
                    await alerts.ResolveAsync(AlertKind.SshSignIn, alert.Resource, cancellationToken);
                }
            }
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogFailed(logger, error);
        }
    }

    private string? Country(IpKey address)
    {
        var country = geo?.Lookup(address);
        return country is null or GeoCountry.Unknown ? null : country;
    }

    private static string Clip(string text, int length = 80) => text.Length <= length ? text : text[..length];

    [LoggerMessage(Level = LogLevel.Warning, Message = "SSH sign-ins: a pass failed; trying again on the next tick.")]
    private static partial void LogFailed(ILogger logger, Exception error);
}
