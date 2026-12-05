using System.Globalization;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Web;

/// <summary>
/// Whether a site looks like WordPress (T030), so the app can suggest blocking scripts in its
/// upload folders. The core has no PHP site of its own: a WordPress site is a proxy to an app,
/// recognised by its upstream's label (the App Store names it after the app and service) or by the
/// app service that publishes the site's port. Only a hint, never a rule.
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
}
