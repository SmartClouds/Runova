using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Web;

/// <summary>
/// Whether a site looks like WordPress (T030), so the app can suggest blocking scripts in its
/// upload folders, and so trap paths (T035) never take its sign-in and admin pages. The core has no
/// PHP site of its own: a WordPress site is a proxy to an app, recognised by its upstream's label
/// (the App Store names it after the app and service) or by the app service that publishes the
/// site's port. Only a hint, never a rule.
/// </summary>
internal static class WordPressSites
{
    private const string Name = "wordpress";

    public static bool Looks(SiteSettings settings, IEnumerable<StackPortBinding> bindings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(bindings);
        if (settings.Upstream is not { Kind: UpstreamKind.ServicePort } upstream)
        {
            return false;
        }

        if (upstream.Service?.Contains(Name, StringComparison.OrdinalIgnoreCase) == true)
        {
            return true;
        }

        return upstream.Port is { } port && bindings.Any(binding =>
            binding.Service.Contains(Name, StringComparison.OrdinalIgnoreCase)
            && int.TryParse(binding.Published, NumberStyles.None, CultureInfo.InvariantCulture, out var published)
            && published == port);
    }

    /// <summary>Whether a saved site looks like WordPress, reading the apps' live ports.</summary>
    public static async Task<bool> LooksAsync(CoreDbContext db, Site site, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(site);
        SiteSettings settings;
        try
        {
            settings = SiteMapping.Deserialize<SiteSettings>(site.Settings);
        }
        catch (Exception error) when (error is System.Text.Json.JsonException or InvalidDataException)
        {
            return false;
        }

        return settings?.Upstream is not null && Looks(settings, await LiveBindingsAsync(db, cancellationToken));
    }

    /// <summary>The ports the apps' running revisions publish, for telling WordPress sites apart.</summary>
    public static async Task<IReadOnlyList<StackPortBinding>> LiveBindingsAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        var rows = await db.Stacks.AsNoTracking()
            .Where(stack => stack.LiveRevision != null)
            .Join(db.StackRevisions.AsNoTracking(), stack => new { StackId = stack.Id, Number = stack.LiveRevision!.Value }, revision => new { revision.StackId, revision.Number }, (_, revision) => revision.Bindings)
            .ToListAsync(cancellationToken);
        var bindings = new List<StackPortBinding>();
        foreach (var json in rows)
        {
            try
            {
                bindings.AddRange(SiteMapping.Deserialize<StackPortBinding[]>(json).Where(binding => binding is not null));
            }
            catch (Exception error) when (error is System.Text.Json.JsonException or InvalidDataException)
            {
                // A revision that does not read only loses the hint.
            }
        }

        return bindings;
    }
}
