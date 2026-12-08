using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Web;

namespace Runova.ServerCore.Traffic;

/// <summary>
/// Each site's trap paths (T035): kept in the core's database, handed to the detector as a
/// <see cref="TrapSet"/>, and never put where real visitors go. A path real visitors got answers
/// from on the site in the last 7 days is refused with their count, and so are the WordPress
/// sign-in and admin pages on a site that looks like WordPress. Suggested traps suit the site's
/// kind. What the traps caught is read from the trap attack events, so it lasts as long as they do.
/// Methods return null when there is no such site.
/// </summary>
internal sealed class SiteTraps(IDbContextFactory<CoreDbContext> contexts, TrafficStore store, TrafficManager manager, TimeProvider time) : IDisposable
{
    /// <summary>The newest catches a site's traps show.</summary>
    public const int RecentCatches = 10;

    /// <summary>Trap attack events read for what the traps caught, newest first.</summary>
    private const int MaxEventsRead = 5000;

    private static readonly TrapSuggestion[] _wordPressPages =
    [
        new("/wp-login.php", false, "WordPress's sign-in page. This site is not WordPress, so only scanners ask for it."),
        new("/wp-admin", true, "WordPress's admin pages, which this site does not have."),
    ];

    private static readonly TrapSuggestion[] _everywhere =
    [
        new("/phpmyadmin", true, "phpMyAdmin, a database tool scanners look for on every server."),
        new("/.git/config", false, "A Git folder's settings. Scanners ask for it to download a site's source."),
    ];

    private readonly SemaphoreSlim _gate = new(1, 1);
    private volatile TrapSet? _current;

    /// <summary>The traps of every site as the detector reads them; empty until loaded.</summary>
    public TrapSet Current => _current ?? TrapSet.Empty;

    public void Dispose() => _gate.Dispose();

    public async Task EnsureLoadedAsync(CancellationToken cancellationToken)
    {
        if (_current is null)
        {
            await ReloadAsync(cancellationToken);
        }
    }

    public async Task<TrapsInfo?> ListAsync(string siteId, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await SiteOfAsync(db, siteId, cancellationToken) is { } site ? await InfoAsync(db, site, cancellationToken) : null;
    }

    public async Task<TrapCheck?> CheckAsync(string siteId, string path, bool prefix, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return await SiteOfAsync(db, siteId, cancellationToken) is { } site ? await CheckAsync(site, path, prefix, cancellationToken) : null;
    }

    public async Task<TrapSaveResult?> AddAsync(string siteId, string path, bool prefix, string by, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            if (await SiteOfAsync(db, siteId, cancellationToken) is not { } site)
            {
                return null;
            }

            var check = await CheckAsync(site, path, prefix, cancellationToken);
            if (await RefusalAsync(db, site, check, cancellationToken) is { } problem)
            {
                return new TrapSaveResult([problem]);
            }

            Add(db, site, check.Path!, prefix, by);
            await db.SaveChangesAsync(cancellationToken);
            await ReloadAsync(cancellationToken);
            return new TrapSaveResult([], await InfoAsync(db, site, cancellationToken));
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>Adds the suggested traps the site does not have, leaving out any real visitors use.</summary>
    public async Task<TrapSaveResult?> AddSuggestedAsync(string siteId, string by, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            if (await SiteOfAsync(db, siteId, cancellationToken) is not { } site)
            {
                return null;
            }

            var skipped = new List<TrapSkipped>();
            foreach (var suggestion in await SuggestedAsync(db, site, cancellationToken))
            {
                var check = await CheckAsync(site, suggestion.Path, suggestion.Prefix, cancellationToken);
                if (await RefusalAsync(db, site, check, cancellationToken) is { } problem)
                {
                    skipped.Add(new TrapSkipped(suggestion.Path, suggestion.Prefix, problem));
                    continue;
                }

                Add(db, site, check.Path!, suggestion.Prefix, by);
                await db.SaveChangesAsync(cancellationToken);
            }

            await ReloadAsync(cancellationToken);
            return new TrapSaveResult([], await InfoAsync(db, site, cancellationToken), [.. skipped]);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<TrapSaveResult?> RemoveAsync(string siteId, long trapId, CancellationToken cancellationToken)
    {
        await _gate.WaitAsync(cancellationToken);
        try
        {
            await using var db = await contexts.CreateDbContextAsync(cancellationToken);
            if (await SiteOfAsync(db, siteId, cancellationToken) is not { } site)
            {
                return null;
            }

            if (await db.TrapPaths.Where(t => t.Id == trapId && t.SiteId == site.Id).ExecuteDeleteAsync(cancellationToken) == 0)
            {
                return new TrapSaveResult(["There is no such trap."]);
            }

            await ReloadAsync(cancellationToken);
            return new TrapSaveResult([], await InfoAsync(db, site, cancellationToken));
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task ReloadAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = await db.TrapPaths.AsNoTracking().OrderBy(t => t.Id).ToListAsync(cancellationToken);
        _current = new TrapSet(rows.Select(TrapMapper.ToRule));
    }

    private void Add(CoreDbContext db, SiteFacts site, string path, bool prefix, string by) =>
        db.TrapPaths.Add(new TrapPath { SiteId = site.Id, Path = path, Prefix = prefix, CreatedBy = by, CreatedAt = time.GetUtcNow().ToUnixTimeMilliseconds() });

    /// <summary>Why the checked trap cannot be added now: the check's problem, a trap already set, or the limit.</summary>
    private static async Task<string?> RefusalAsync(CoreDbContext db, SiteFacts site, TrapCheck check, CancellationToken cancellationToken)
    {
        if (check.Problem is { } problem)
        {
            return problem;
        }

        var traps = db.TrapPaths.Where(t => t.SiteId == site.Id);
        if (await traps.AnyAsync(t => t.Path == check.Path && t.Prefix == check.Prefix, cancellationToken))
        {
            return "This trap is already set.";
        }

        return await traps.CountAsync(cancellationToken) >= TrapPaths.MaxPerSite
            ? $"A site can have at most {TrapPaths.MaxPerSite} traps. Remove one first."
            : null;
    }

    private async Task<TrapCheck> CheckAsync(SiteFacts site, string path, bool prefix, CancellationToken cancellationToken)
    {
        var shape = TrapPaths.Check(path);
        if (shape.Path is not { } stored)
        {
            return new TrapCheck(null, prefix, 0, 0, shape.Problem);
        }

        if (site.Id == CoreDomain.CoreDomainSettings.SiteId)
        {
            return new TrapCheck(stored, prefix, 0, 0, "Runova never reads its own site's log, so a trap there would catch nobody.");
        }

        await manager.EnsureLoadedAsync(cancellationToken);
        if (manager.Current.Statistics.ExcludedSites.Contains(site.Id, StringComparer.Ordinal))
        {
            return new TrapCheck(stored, prefix, 0, 0, "This site is left out of traffic and detection, so a trap there would catch nobody. Take it back in under Traffic settings first.");
        }

        if (site.WordPress && IsWordPressPage(stored, prefix))
        {
            return new TrapCheck(stored, prefix, 0, 0, "This site looks like WordPress, and this is its sign-in or admin page, so its own people use it.");
        }

        var visits = await store.RealVisitsAsync(site.Id, stored, prefix, cancellationToken);
        if (visits.Requests == 0)
        {
            return new TrapCheck(stored, prefix, 0, 0);
        }

        var visitors = string.Create(CultureInfo.InvariantCulture, $"{visits.Visitors:N0} {(visits.Visitors == 1 ? "visitor" : "visitors")}");
        var requests = string.Create(CultureInfo.InvariantCulture, $"{visits.Requests:N0} {(visits.Requests == 1 ? "request" : "requests")}");
        var where = prefix ? "from under this path" : "from this path";
        return new TrapCheck(
            stored,
            prefix,
            visits.Requests,
            visits.Visitors,
            $"{visitors} got an answer {where} in the last {TrafficStore.RealVisitsDays} days ({requests}), so a trap here would catch real visitors.");
    }

    /// <summary>Whether the trap would catch WordPress's sign-in page or anything under its admin folder.</summary>
    private static bool IsWordPressPage(string path, bool prefix) =>
        TrapPaths.Matches("/wp-login.php", path, prefix)
        || TrapPaths.Matches("/wp-admin", path, prefix)
        || path.StartsWith("/wp-admin/", StringComparison.Ordinal);

    private static async Task<TrapSuggestion[]> SuggestedAsync(CoreDbContext db, SiteFacts site, CancellationToken cancellationToken)
    {
        var set = await db.TrapPaths.AsNoTracking().Where(t => t.SiteId == site.Id).Select(t => new { t.Path, t.Prefix }).ToListAsync(cancellationToken);
        TrapSuggestion[] suited = site.WordPress ? _everywhere : [.. _wordPressPages, .. _everywhere];
        return [.. suited.Where(suggestion => !set.Any(trap => trap.Path == suggestion.Path && trap.Prefix == suggestion.Prefix))];
    }

    private async Task<TrapsInfo> InfoAsync(CoreDbContext db, SiteFacts site, CancellationToken cancellationToken)
    {
        var traps = await db.TrapPaths.AsNoTracking().Where(t => t.SiteId == site.Id).OrderBy(t => t.CreatedAt).ThenBy(t => t.Id).ToListAsync(cancellationToken);
        var events = await db.AttackEvents.AsNoTracking()
            .Where(e => e.SiteId == site.Id && e.Kind == AttackKind.Trap)
            .OrderByDescending(e => e.LastSeenAt)
            .ThenByDescending(e => e.Id)
            .Take(MaxEventsRead)
            .ToListAsync(cancellationToken);
        var catches = events.Select(e => (Event: e, Paths: TrafficMapper.ReadStrings(e.SamplePaths))).ToList();
        var infos = traps.Select(trap =>
        {
            var caught = catches.Where(c => c.Paths.Any(path => TrapPaths.Matches(Bare(path), trap.Path, trap.Prefix))).ToList();
            return TrapMapper.ToInfo(trap, caught.Select(c => c.Event.Address).Distinct(StringComparer.Ordinal).Count(), caught.Count == 0 ? null : caught.Max(c => c.Event.LastSeenAt));
        });
        await manager.EnsureLoadedAsync(cancellationToken);
        return new TrapsInfo(
            site.Id,
            [.. infos],
            catches.Select(c => c.Event.Address).Distinct(StringComparer.Ordinal).Count(),
            [.. catches.Take(RecentCatches).Select(c => TrapMapper.ToCatch(c.Event, c.Paths.Length == 0 ? "/" : Bare(c.Paths[0])))],
            await SuggestedAsync(db, site, cancellationToken),
            manager.Current.Attacks.Enabled,
            TrapPaths.MaxPerSite,
            site.WordPress);
    }

    private static string Bare(string path) => path.IndexOf('?', StringComparison.Ordinal) is var question and >= 0 ? path[..question] : path;

    private static async Task<SiteFacts?> SiteOfAsync(CoreDbContext db, string siteId, CancellationToken cancellationToken)
    {
        var site = await db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == siteId, cancellationToken);
        return site is null ? null : new SiteFacts(site.Id, await WordPressSites.LooksAsync(db, site, cancellationToken));
    }

    private sealed record SiteFacts(string Id, bool WordPress);
}
