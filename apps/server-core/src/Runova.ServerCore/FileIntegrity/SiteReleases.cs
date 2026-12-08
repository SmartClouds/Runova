using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Web;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// The release a site serves (T032): the live revision of the app whose service publishes the
/// site's upstream port. App is the compose project, Service the one publishing the port.
/// </summary>
internal sealed record SiteRelease(Guid StackId, string App, int Number, string Service, long? DeployedAt);

/// <summary>Whether the site exists, and the release it serves when there is one.</summary>
internal sealed record SiteLookup(bool Exists, SiteRelease? Release);

/// <summary>
/// Finds a site's release. A site has no link to an app of its own: nginx proxies to a port on
/// 127.0.0.1, and the app that publishes it is the one serving the site. A site with a URL, a
/// redirect, or a port nothing deployed publishes has no release.
/// </summary>
internal sealed class SiteReleases(IDbContextFactory<CoreDbContext> contexts)
{
    public async Task<SiteLookup> FindAsync(string siteId, CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var site = await db.Sites.AsNoTracking().FirstOrDefaultAsync(s => s.Id == siteId, cancellationToken);
        if (site is null)
        {
            return new SiteLookup(false, null);
        }

        int? port;
        try
        {
            port = SiteMapping.Deserialize<SiteSettings>(site.Settings).Upstream is { Kind: UpstreamKind.ServicePort, Port: { } published } ? published : null;
        }
        catch (Exception error) when (error is JsonException or InvalidDataException)
        {
            port = null;
        }

        if (port is null)
        {
            return new SiteLookup(true, null);
        }

        var live = await db.Stacks.AsNoTracking()
            .Where(stack => stack.LiveRevision != null)
            .Join(
                db.StackRevisions.AsNoTracking(),
                stack => new { StackId = stack.Id, Number = stack.LiveRevision!.Value },
                revision => new { revision.StackId, revision.Number },
                (stack, revision) => new { stack.Id, stack.Name, revision.Number, revision.Bindings, revision.FinishedAt, revision.DeployedAt })
            .ToListAsync(cancellationToken);
        foreach (var revision in live.OrderBy(r => r.Name, StringComparer.Ordinal))
        {
            StackPortBinding[] bindings;
            try
            {
                bindings = SiteMapping.Deserialize<StackPortBinding[]>(revision.Bindings);
            }
            catch (Exception error) when (error is JsonException or InvalidDataException)
            {
                continue;
            }

            var match = bindings.FirstOrDefault(binding =>
                binding is not null
                && int.TryParse(binding.Published, NumberStyles.None, CultureInfo.InvariantCulture, out var published)
                && published == port);
            if (match is not null)
            {
                return new SiteLookup(true, new SiteRelease(revision.Id, revision.Name, revision.Number, match.Service, revision.FinishedAt ?? revision.DeployedAt));
            }
        }

        return new SiteLookup(true, null);
    }

    /// <summary>Every site's id, for the hourly round.</summary>
    public async Task<string[]> SiteIdsAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        return [.. await db.Sites.AsNoTracking().OrderBy(s => s.Id).Select(s => s.Id).ToListAsync(cancellationToken)];
    }
}
