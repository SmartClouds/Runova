using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Traffic;

/// <summary>
/// Turns the detectors' hits into alerts, attack events and automatic blocks (E110). Each site and
/// kind has at most one open alert (resource <c>site:&lt;id&gt;</c>), whose message names the busiest
/// addresses with their country and counts; it is raised again at most once a minute while the
/// attack goes on, at once when it gets worse, and resolved after <see cref="QuietToResolve"/> without
/// a hit. Every address's part is kept as an attack event, written once a minute. An address here is
/// a visitor (<see cref="IpKey.Visitor"/>): an IPv4 address, or an IPv6 /64. With auto-block on, every
/// flagged address of a chosen kind that is not blocked now is offered for a block on its next hit,
/// so one whose block ran out, or that the cap or nginx kept out, is offered again while it goes on.
/// Never an address an app is connected from or on the allowlist, nor the addresses of a site-wide
/// flood (none of which was over the rate alone). Memory is bounded: at most
/// <see cref="MaxAddressesPerIncident"/> addresses per site and kind; past that the rest are logged.
/// A web shell path that answered 2xx (T030) is an incident of its own, alert kind
/// <see cref="AlertKind.WebShellAnswered"/>: always Critical, raised again only when another path
/// answers, and resolved after <see cref="AnsweredQuietToResolve"/> rather than ten minutes. A trap
/// path (T035) is a hit on its first request, so its alert opens and its address is offered for a
/// block in the same tick; it turns Critical only at <see cref="CriticalAddresses"/> addresses.
/// </summary>
internal sealed partial class AttackMonitor(
    IDbContextFactory<CoreDbContext> contexts,
    AlertCenter alerts,
    AddressBlocks blocks,
    IAppAddresses app,
    TimeProvider time,
    ILogger<AttackMonitor> logger)
{
    public const string ResourcePrefix = "site:";

    public const int MaxAddressesPerIncident = 1000;

    public const int SamplePaths = 5;

    /// <summary>The newest requests each attack event keeps for its details (E126).</summary>
    public const int KeptRequests = 25;

    /// <summary>Status codes tallied per event; the rest count under <see cref="Other"/>.</summary>
    public const int KeptStatuses = 12;

    /// <summary>User agents tallied per event; the rest count under <see cref="Other"/>.</summary>
    public const int KeptAgents = 5;

    public const string Other = "Other";

    /// <summary>Other attacks from the same address that an attack's details name.</summary>
    public const int MaxRelated = 20;

    public const int MaxListed = 1000;

    public static readonly TimeSpan QuietToResolve = TimeSpan.FromMinutes(10);

    /// <summary>How long an answered web shell stays open without another answer: a compromise must not slip away quietly.</summary>
    public static readonly TimeSpan AnsweredQuietToResolve = TimeSpan.FromHours(24);

    /// <summary>The distinct paths an answered web shell alert keeps.</summary>
    public const int MaxAnsweredPaths = 20;

    public static readonly TimeSpan UpdateEvery = TimeSpan.FromMinutes(1);

    public static readonly TimeSpan DefaultListRange = TimeSpan.FromDays(7);

    private const int TopNamed = 3;

    private const int CriticalAddresses = 5;

    private const int CriticalFactor = 10;

    private const long HourMs = 3_600_000;

    private readonly Lock _gate = new();
    private readonly Dictionary<(string Site, AlertKind Alert), Incident> _incidents = [];
    private readonly HashSet<Activity> _dirty = [];

    /// <summary>When auto-block last ran, and whether an address has waited for it since.</summary>
    private DateTimeOffset _lastAutoBlock = DateTimeOffset.MinValue;

    private bool _newlyPending;

    public static AlertKind AlertKindOf(AttackKind kind) => kind switch
    {
        AttackKind.BruteForce => AlertKind.WebBruteForce,
        AttackKind.Flood => AlertKind.WebFlood,
        AttackKind.Injection => AlertKind.WebInjection,
        AttackKind.Shell => AlertKind.WebShell,
        AttackKind.Trap => AlertKind.WebTrap,
        AttackKind.Firewall => AlertKind.WebFirewall,
        AttackKind.Scan => AlertKind.WebScan,
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    /// <summary>The alert a hit counts toward: its kind's, or the answered web shell one.</summary>
    public static AlertKind AlertKindOf(in AttackHit hit) => hit.Answered ? AlertKind.WebShellAnswered : AlertKindOf(hit.Kind);

    /// <summary>Every alert the monitor raises, with the attack kind its events are written under.</summary>
    private static IEnumerable<(AlertKind Alert, AttackKind Kind)> Alerts() =>
        Enum.GetValues<AttackKind>().Select(kind => (AlertKindOf(kind), kind)).Append((AlertKind.WebShellAnswered, AttackKind.Shell));

    /// <summary>Takes in the hits of one read of the logs. Cheap: memory only.</summary>
    public void Record(IReadOnlyList<AttackHit> hits, Func<string, string> siteName)
    {
        ArgumentNullException.ThrowIfNull(hits);
        ArgumentNullException.ThrowIfNull(siteName);
        if (hits.Count == 0)
        {
            return;
        }

        var now = time.GetUtcNow();
        var nowMs = now.ToUnixTimeMilliseconds();
        lock (_gate)
        {
            // Before the hits, so a new one from an address a person let back in is offered at once.
            ForgetLetIn();
            foreach (var hit in hits)
            {
                var alert = AlertKindOf(hit);
                if (!_incidents.TryGetValue((hit.Site, alert), out var incident))
                {
                    incident = new Incident(hit.Site, alert, hit.Kind, siteName(hit.Site));
                    _incidents[(hit.Site, alert)] = incident;
                }

                incident.LastActivity = now;
                incident.Dirty = true;
                incident.Total += hit.Count;
                if (hit.Blocked)
                {
                    incident.Refused += hit.Count;
                }

                if (hit.Answered)
                {
                    incident.Answer(hit.Path, hit.Status);
                }

                if (!incident.Addresses.TryGetValue(hit.Address, out var activity))
                {
                    if (incident.Addresses.Count >= MaxAddressesPerIncident)
                    {
                        if (!incident.Overflowed)
                        {
                            incident.Overflowed = true;
                            LogIncidentFull(logger, MaxAddressesPerIncident, hit.Kind, incident.SiteName);
                        }

                        continue;
                    }

                    activity = new Activity(incident, hit.Address, hit.AtUnixMs, hit.SiteWide);
                    incident.Addresses[hit.Address] = activity;
                }

                // Offered for a block on every hit of its own while no block covers it, so one
                // that ran out, or that the cap or nginx kept out, is offered again. A firewall
                // finding only when it refused the request: Detect only never blocks anyone.
                if (!hit.SiteWide && (hit.Kind != AttackKind.Firewall || hit.Blocked) && !(activity.BlockedUntil > nowMs) && incident.Pending.Add(activity))
                {
                    _newlyPending = true;
                }

                activity.Count += hit.Count;
                activity.First = Math.Min(activity.First, hit.AtUnixMs);
                activity.Last = Math.Max(activity.Last, hit.AtUnixMs);
                activity.Country ??= hit.Country is GeoCountry.Unknown ? null : hit.Country;
                if (activity.Samples.Count < SamplePaths && !activity.Samples.Contains(hit.Path))
                {
                    activity.Samples.Add(hit.Path);
                }

                activity.Keep(new AttackRequestInfo(hit.AtUnixMs, hit.Method, hit.Path, hit.Status, hit.Host, hit.Agent, hit.Rules, hit.Rules is null ? null : hit.Blocked));

                _dirty.Add(activity);
            }
        }
    }

    /// <summary>
    /// Alerts raised, updated or resolved, and addresses auto-blocked. Called on every tick of the
    /// tailer, with or without new lines, so a quiet attack resolves on time.
    /// </summary>
    public async Task UpdateAsync(TrafficConfig config, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(config);
        var now = time.GetUtcNow();
        var raise = new List<(AlertKind Kind, string Resource, AlertSeverity Severity, string Message)>();
        var resolve = new List<(AlertKind Kind, string Resource)>();
        var candidates = new List<(AutoBlockCandidate Candidate, Activity Activity)>();
        var allowlist = config.Attacks.Allowlist.Select(text => IpNetwork.TryParse(text, out var network) ? network : (IpNetwork?)null).OfType<IpNetwork>().ToList();
        lock (_gate)
        {
            ForgetLetIn();

            // A new address goes at once; the ones left waiting (over the cap, refused by nginx) once a minute.
            var offer = _newlyPending || now - _lastAutoBlock >= UpdateEvery;
            if (offer)
            {
                _newlyPending = false;
                _lastAutoBlock = now;
            }

            foreach (var (key, incident) in _incidents.ToList())
            {
                if (!config.Attacks.Enabled || now - incident.LastActivity >= (incident.Answered ? AnsweredQuietToResolve : QuietToResolve))
                {
                    resolve.Add((key.Alert, ResourcePrefix + key.Site));
                    _incidents.Remove(key);
                    continue;
                }

                if (incident.Dirty && incident.Addresses.Count > 0)
                {
                    var severity = SeverityOf(incident, config.Attacks.Thresholds);
                    // An answered web shell is raised again only for a path it has not named yet.
                    var again = incident.Answered ? incident.NewPath : severity > incident.Severity || now - incident.RaisedAt >= UpdateEvery;
                    if (!incident.Raised || again)
                    {
                        raise.Add((key.Alert, ResourcePrefix + key.Site, severity, MessageOf(incident)));
                        incident.Raised = true;
                        incident.Severity = severity;
                        incident.RaisedAt = now;
                        incident.Dirty = false;
                        incident.NewPath = false;
                    }
                }

                if (offer && config.AutoBlock.Enabled && config.AutoBlock.Kinds.Contains(incident.Kind))
                {
                    // An IPv6 /64 can hold an allowed address beside the attacking one; it is not blocked whole.
                    candidates.AddRange(incident.Pending
                        .Where(activity => !allowlist.Any(allowed => allowed.Overlaps(activity.Address.Visitor)))
                        .Select(activity => (new AutoBlockCandidate(activity.Address, incident.Kind, key.Site, incident.SiteName), activity)));
                }
            }
        }

        foreach (var (kind, resource, severity, message) in raise)
        {
            await SafelyAsync(() => alerts.RaiseAsync(kind, resource, severity, message, cancellationToken));
        }

        foreach (var (kind, resource) in resolve)
        {
            await SafelyAsync(() => alerts.ResolveAsync(kind, resource, cancellationToken));
        }

        if (candidates.Count > 0)
        {
            await SafelyAsync(async () =>
            {
                var blocked = (await blocks.AutoBlockAsync([.. candidates.Select(c => c.Candidate)], config.AutoBlock, await app.CurrentAsync(cancellationToken), cancellationToken))
                    .ToDictionary(b => b.Address, b => b.ExpiresAt ?? long.MaxValue);
                lock (_gate)
                {
                    // Only a block takes an address off the list: the rest are offered again.
                    foreach (var (candidate, activity) in candidates)
                    {
                        if (blocked.TryGetValue(candidate.Address, out var until))
                        {
                            activity.BlockedUntil = until;
                            activity.Incident.Pending.Remove(activity);
                            _dirty.Add(activity);
                        }
                    }
                }
            });
        }
    }

    /// <summary>
    /// A person let these networks back in (T034): the blocks auto-block saw are gone, so a new hit
    /// from them is offered again rather than waiting for the old block's end. Called under the lock.
    /// </summary>
    private void ForgetLetIn()
    {
        var letIn = blocks.TakeLetIn().Select(text => IpNetwork.TryParse(text, out var network) ? network : (IpNetwork?)null).OfType<IpNetwork>().ToList();
        foreach (var activity in letIn.Count == 0 ? [] : _incidents.Values.SelectMany(incident => incident.Addresses.Values))
        {
            if (activity.BlockedUntil is not null && letIn.Any(network => network.Covers(activity.Address.Visitor)))
            {
                activity.BlockedUntil = null;
            }
        }
    }

    /// <summary>Alerts still open from before a restart: they resolve like any other once the site has been quiet.</summary>
    public async Task AssumeOpenAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        foreach (var (alert, kind) in Alerts())
        {
            foreach (var open in await alerts.OpenAsync(alert, cancellationToken))
            {
                if (!open.Resource.StartsWith(ResourcePrefix, StringComparison.Ordinal))
                {
                    continue;
                }

                var site = open.Resource[ResourcePrefix.Length..];
                lock (_gate)
                {
                    if (!_incidents.ContainsKey((site, alert)))
                    {
                        _incidents[(site, alert)] = new Incident(site, alert, kind, site) { LastActivity = now, Raised = true, RaisedAt = now, Severity = open.Severity };
                    }
                }
            }
        }
    }

    /// <summary>Writes what changed since the last flush as attack events, carrying on each address's event while its attack lasts.</summary>
    public async Task FlushAsync(CancellationToken cancellationToken)
    {
        List<(Activity Activity, long? EventId, int Count, long First, long Last, string[] Samples, string? Country, AttackRequestInfo[] Requests, AttackTally[] Statuses, AttackTally[] Agents)> changes;
        lock (_gate)
        {
            changes = [.. _dirty.Select(a => (a, a.EventId, a.Count, a.First, a.Last, a.Samples.ToArray(), a.Country, a.NewestFirst(), a.Statuses.Ordered(), a.Agents.Ordered()))];
            _dirty.Clear();
        }

        if (changes.Count == 0)
        {
            return;
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await Data.CoreDatabase.BeginWriteAsync(db, cancellationToken);
        var ids = changes.Where(c => c.EventId is not null).Select(c => c.EventId!.Value).ToList();
        var rows = await db.AttackEvents.Where(e => ids.Contains(e.Id)).ToDictionaryAsync(e => e.Id, cancellationToken);

        // Whether an event is blocked comes from the blocks in force now, so one that ran out shows as such.
        var nowMs = time.GetUtcNow().ToUnixTimeMilliseconds();
        var blockedNetworks = new List<IpNetwork>();
        foreach (var text in await db.BlockedAddresses.Where(b => b.ExpiresAt == null || b.ExpiresAt > nowMs).Select(b => b.Network).ToListAsync(cancellationToken))
        {
            if (IpNetwork.TryParse(text, out var network))
            {
                blockedNetworks.Add(network);
            }
        }
        var added = new List<(Activity Activity, AttackEvent Row)>();
        foreach (var change in changes)
        {
            if (change.EventId is not { } id || !rows.TryGetValue(id, out var row))
            {
                row = new AttackEvent { SiteId = change.Activity.Incident.Site, Kind = change.Activity.Incident.Kind, Address = change.Activity.Address.Visitor.Text };
                db.AttackEvents.Add(row);
                added.Add((change.Activity, row));
            }

            row.Country = change.Country;
            row.FirstSeenAt = change.First;
            row.LastSeenAt = change.Last;
            row.Count = change.Count;
            row.SamplePaths = TrafficMapper.WriteStrings(change.Samples);
            TrafficMapper.WriteRequests(row, change.Requests, change.Statuses, change.Agents);
            row.Blocked = blockedNetworks.Any(network => network.Covers(change.Activity.Address.Visitor));
        }

        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        lock (_gate)
        {
            foreach (var (activity, row) in added)
            {
                activity.EventId = row.Id;
            }
        }
    }

    public async Task<int> PruneAsync(int retentionDays, CancellationToken cancellationToken)
    {
        var cutoff = (time.GetUtcNow() - TimeSpan.FromDays(retentionDays)).ToUnixTimeMilliseconds();
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await db.AttackEvents.Where(e => e.LastSeenAt < cutoff).ExecuteDeleteAsync(cancellationToken);
    }

    public Task<AttackSummary> ListAsync(AttackQuery query, CancellationToken cancellationToken) =>
        ListAsync(query, TimeZoneInfo.Utc, cancellationToken);

    /// <summary>Events newest first, and how many began each hour (each day of the zone, over more than three days), by kind.</summary>
    public async Task<AttackSummary> ListAsync(AttackQuery query, TimeZoneInfo zone, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        ArgumentNullException.ThrowIfNull(zone);
        // Without an end, up to and including now.
        var to = query.ToUnixMs ?? (time.GetUtcNow().ToUnixTimeMilliseconds() + 1);
        var from = query.FromUnixMs ?? (to - (long)DefaultListRange.TotalMilliseconds);
        if (to <= from || to - from > (long)TrafficStore.MaxRange.TotalMilliseconds)
        {
            throw new ArgumentException("Choose a range that ends after it starts, at most three years long.");
        }

        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var site = query.SiteId;
        var inRange = db.AttackEvents.AsNoTracking().Where(e => (site == null || e.SiteId == site) && e.LastSeenAt >= from && e.FirstSeenAt < to);
        var events = await inRange.OrderByDescending(e => e.LastSeenAt).ThenByDescending(e => e.Id).Take(Math.Clamp(query.Limit, 1, MaxListed)).ToListAsync(cancellationToken);
        var addresses = await inRange.Select(e => e.Address).Distinct().CountAsync(cancellationToken);
        var blocked = await inRange.Where(e => e.Blocked).Select(e => e.Address).Distinct().CountAsync(cancellationToken);
        var hours = await db.AttackEvents.AsNoTracking()
            .Where(e => (site == null || e.SiteId == site) && e.FirstSeenAt >= from && e.FirstSeenAt < to)
            .GroupBy(e => new { Hour = e.FirstSeenAt / HourMs, e.Kind })
            .Select(g => new { g.Key.Hour, g.Key.Kind, Count = g.Count() })
            .ToListAsync(cancellationToken);

        var daily = to - from > 3 * 24 * HourMs;
        var buckets = new List<long>();
        if (daily)
        {
            var first = DateOnly.FromDayNumber(TrafficStore.DayNumber(from, zone));
            for (var date = first; TrafficStore.StartOf(date, zone) < to && buckets.Count < 2000; date = date.AddDays(1))
            {
                buckets.Add(TrafficStore.StartOf(date, zone));
            }
        }
        else
        {
            for (var hour = from - (from % HourMs); hour < to; hour += HourMs)
            {
                buckets.Add(hour);
            }
        }

        var kindCount = Enum.GetValues<AttackKind>().Length;
        var counts = buckets.ToDictionary(start => start, _ => new int[kindCount]);
        foreach (var hour in hours)
        {
            var at = hour.Hour * HourMs;
            var start = daily ? TrafficStore.StartOf(DateOnly.FromDayNumber(TrafficStore.DayNumber(at, zone)), zone) : at;
            if (counts.TryGetValue(start, out var kinds))
            {
                kinds[(int)hour.Kind] += hour.Count;
            }
        }

        return new AttackSummary(
            [.. events.Select(TrafficMapper.ToInfo)],
            [.. buckets.Select(start => PointOf(start, counts[start]))],
            addresses,
            blocked);
    }

    /// <summary>
    /// One attack in full, as last written (at most a minute behind), with the other attacks from its
    /// address over the last 7 days, newest first. Null when there is no such event.
    /// </summary>
    public async Task<AttackDetails?> GetAsync(long id, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var row = await db.AttackEvents.AsNoTracking().SingleOrDefaultAsync(e => e.Id == id, cancellationToken);
        if (row is null)
        {
            return null;
        }

        var since = (time.GetUtcNow() - DefaultListRange).ToUnixTimeMilliseconds();
        var address = row.Address;
        var related = await db.AttackEvents.AsNoTracking()
            .Where(e => e.Address == address && e.Id != id && e.LastSeenAt >= since)
            .OrderByDescending(e => e.LastSeenAt)
            .ThenByDescending(e => e.Id)
            .Take(MaxRelated)
            .ToListAsync(cancellationToken);
        return TrafficMapper.ToDetails(row, [.. related.Select(TrafficMapper.ToInfo)]);
    }

    private static AttackPoint PointOf(long start, int[] kinds) => new(
        start,
        kinds[(int)AttackKind.Scan],
        kinds[(int)AttackKind.BruteForce],
        kinds[(int)AttackKind.Flood],
        kinds[(int)AttackKind.Injection],
        kinds[(int)AttackKind.Shell],
        kinds[(int)AttackKind.Trap],
        kinds[(int)AttackKind.Firewall]);

    private static AlertSeverity SeverityOf(Incident incident, AttackThresholds thresholds)
    {
        if (incident.Answered)
        {
            return AlertSeverity.Critical;
        }

        // The firewall only watching is news, not trouble; once it refuses requests it is worth a look.
        if (incident.Kind == AttackKind.Firewall)
        {
            return incident.Refused > 0 ? AlertSeverity.Warning : AlertSeverity.Info;
        }

        // A trap has no threshold: one address asking many times is still one scanner.
        if (incident.Kind == AttackKind.Trap)
        {
            return incident.Addresses.Count >= CriticalAddresses ? AlertSeverity.Critical : AlertSeverity.Warning;
        }

        var threshold = incident.Kind switch
        {
            AttackKind.BruteForce => thresholds.BruteForceAttempts,
            AttackKind.Flood => thresholds.FloodRequestsPerMinute,
            AttackKind.Injection => thresholds.InjectionHits,
            AttackKind.Shell => thresholds.ShellAttempts,
            AttackKind.Scan => thresholds.ScanProbes,
            _ => throw new ArgumentOutOfRangeException(nameof(incident), incident.Kind, null),
        };
        return incident.Addresses.Count >= CriticalAddresses || incident.Total >= (long)CriticalFactor * threshold
            ? AlertSeverity.Critical
            : AlertSeverity.Warning;
    }

    /// <summary>"198.51.100.7 (DE) probed shop.example.com for files and admin pages 412 times." or the busiest few of many.</summary>
    private static string MessageOf(Incident incident)
    {
        var site = incident.SiteName;
        var addresses = incident.Addresses.Values.OrderByDescending(a => a.Count).ThenBy(a => a.First).ToList();
        if (incident.Answered)
        {
            var paths = string.Join(", ", incident.Paths.Take(TopNamed).Select(p => string.Create(CultureInfo.InvariantCulture, $"{p.Path} ({p.Status})")));
            var morePaths = incident.Paths.Count > TopNamed ? $" and {incident.Paths.Count - TopNamed} more" : string.Empty;
            var others = addresses.Count > 1 ? $" and {Count(addresses.Count - 1, "more address", "more addresses")}" : string.Empty;
            var lead = incident.Paths.Count == 1 ? "A web shell path answered" : "Web shell paths answered";
            return $"{lead} on {site}: {paths}{morePaths}, asked by {Who(addresses[0])}{others}. The site may be compromised.";
        }

        if (incident.Kind == AttackKind.Flood && addresses.All(a => a.SiteWide))
        {
            return $"{site} is getting far more requests than usual ({Times(incident.Total)} from {Count(addresses.Count, "address", "addresses")}). Busiest: {string.Join(", ", addresses.Take(TopNamed).Select(Named))}.";
        }

        var what = incident.Kind switch
        {
            AttackKind.BruteForce => $"tried passwords on {site}",
            AttackKind.Flood => $"flooded {site} with requests",
            AttackKind.Injection => $"sent injection probes to {site}",
            AttackKind.Shell => $"looked for web shells on {site}",
            AttackKind.Trap => $"asked {site} for {(addresses.Count == 1 && addresses[0].Samples.Count == 1 ? "a trap path" : "trap paths")}",
            AttackKind.Firewall => $"tripped the firewall for requests on {site}",
            AttackKind.Scan => $"probed {site} for files and admin pages",
            _ => throw new ArgumentOutOfRangeException(nameof(incident), incident.Kind, null),
        };
        if (addresses.Count == 1)
        {
            // A trap names the paths, since each one is a page the site never had.
            var paths = incident.Kind == AttackKind.Trap ? ": " + string.Join(", ", addresses[0].Samples.Select(Bare)) : string.Empty;
            return $"{Who(addresses[0])} {what} {Times(addresses[0].Count)}{paths}.{Refused(incident)}";
        }

        var more = addresses.Count > TopNamed ? $" and {addresses.Count - TopNamed} more" : string.Empty;
        return $"{Count(addresses.Count, "address", "addresses")} {what}: {string.Join(", ", addresses.Take(TopNamed).Select(Named))}{more}.{Refused(incident)}";

        // What the firewall did with them (T041).
        static string Refused(Incident incident) => incident.Kind != AttackKind.Firewall
            ? string.Empty
            : incident.Refused == 0
                ? $" Detect only let {(incident.Total == 1 ? "it" : "them")} through."
                : string.Create(CultureInfo.InvariantCulture, $" It refused {incident.Refused:N0} of the requests.");

        static string Who(Activity activity) => activity.Country is { } country ? $"{activity.Address.Visitor.Text} ({country})" : activity.Address.Visitor.Text;

        static string Named(Activity activity) => $"{Who(activity)} {Times(activity.Count)}";

        static string Bare(string path) => path.IndexOf('?', StringComparison.Ordinal) is var question and >= 0 ? path[..question] : path;
    }

    private static string Times(long count) => count == 1 ? "once" : string.Create(CultureInfo.InvariantCulture, $"{count:N0} times");

    private static string Count(long count, string one, string many) => string.Create(CultureInfo.InvariantCulture, $"{count:N0} {(count == 1 ? one : many)}");

    private async Task SafelyAsync(Func<Task> action)
    {
        try
        {
            await action();
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            LogFailed(logger, error);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "An attack alert or block could not be recorded; it is tried again on the next read.")]
    private static partial void LogFailed(ILogger logger, Exception error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "More than {Max} addresses take part in one {Kind} attack on {Site}; the rest are not followed or auto-blocked until it ends.")]
    private static partial void LogIncidentFull(ILogger logger, int max, AttackKind kind, string site);

    /// <summary>One site under one kind of attack (one alert kind), while it lasts.</summary>
    private sealed class Incident(string site, AlertKind alert, AttackKind kind, string siteName)
    {
        public string Site { get; } = site;

        public AlertKind Alert { get; } = alert;

        public AttackKind Kind { get; } = kind;

        /// <summary>A web shell path that answered 2xx, rather than attempts.</summary>
        public bool Answered => Alert == AlertKind.WebShellAnswered;

        /// <summary>The paths (without their query) that answered, in the order first seen, with the first answer's status.</summary>
        public List<(string Path, int Status)> Paths { get; } = [];

        /// <summary>Whether a path answered that the open alert does not name yet.</summary>
        public bool NewPath { get; set; }

        public void Answer(string path, int status)
        {
            var question = path.IndexOf('?', StringComparison.Ordinal);
            var bare = question < 0 ? path : path[..question];
            if (Paths.Count < MaxAnsweredPaths && !Paths.Exists(p => p.Path == bare))
            {
                Paths.Add((bare, status));
                NewPath = true;
            }
        }

        public string SiteName { get; } = siteName;

        public Dictionary<IpKey, Activity> Addresses { get; } = [];

        /// <summary>Flagged addresses no block covers, waiting to be offered to auto-block.</summary>
        public HashSet<Activity> Pending { get; } = [];

        /// <summary>Whether an address was turned away for <see cref="MaxAddressesPerIncident"/>, which is logged once.</summary>
        public bool Overflowed { get; set; }

        public long Total { get; set; }

        /// <summary>Requests the firewall for requests refused (T041).</summary>
        public long Refused { get; set; }

        public DateTimeOffset LastActivity { get; set; }

        public bool Dirty { get; set; }

        public bool Raised { get; set; }

        public DateTimeOffset RaisedAt { get; set; }

        public AlertSeverity Severity { get; set; }
    }

    /// <summary>One address's part in an incident: its attack event.</summary>
    private sealed class Activity(Incident incident, IpKey address, long at, bool siteWide)
    {
        public Incident Incident { get; } = incident;

        public IpKey Address { get; } = address;

        public bool SiteWide { get; } = siteWide;

        public long First { get; set; } = at;

        public long Last { get; set; } = at;

        public int Count { get; set; }

        public string? Country { get; set; }

        public List<string> Samples { get; } = [];

        public Tally Statuses { get; } = new(KeptStatuses);

        public Tally Agents { get; } = new(KeptAgents);

        private readonly Queue<AttackRequestInfo> _requests = new();

        /// <summary>Keeps the request among the newest and counts its status and user agent.</summary>
        public void Keep(AttackRequestInfo request)
        {
            if (_requests.Count == KeptRequests)
            {
                _requests.Dequeue();
            }

            _requests.Enqueue(request);
            Statuses.Add(request.Status.ToString(CultureInfo.InvariantCulture));
            if (request.UserAgent is { } agent)
            {
                Agents.Add(agent);
            }
        }

        public AttackRequestInfo[] NewestFirst() => [.. _requests.Reverse()];

        /// <summary>When the block auto-block saw covering it ends (long.MaxValue: never), so it is offered again after.</summary>
        public long? BlockedUntil { get; set; }

        public long? EventId { get; set; }
    }

    /// <summary>Values counted in the order first seen, up to a cap; the rest together under <see cref="Other"/>.</summary>
    private sealed class Tally(int cap)
    {
        private readonly OrderedDictionary<string, int> _counts = new(StringComparer.Ordinal);
        private int _other;

        public void Add(string value)
        {
            if (_counts.TryGetValue(value, out var count))
            {
                _counts[value] = count + 1;
            }
            else if (_counts.Count < cap)
            {
                _counts.Add(value, 1);
            }
            else
            {
                _other++;
            }
        }

        /// <summary>Most first (ties in the order first seen), Other last.</summary>
        public AttackTally[] Ordered()
        {
            var tallies = _counts.Select(pair => new AttackTally(pair.Key, pair.Value)).OrderByDescending(t => t.Count).ToList();
            if (_other > 0)
            {
                tallies.Add(new AttackTally(Other, _other));
            }

            return [.. tallies];
        }
    }
}
