using Runova.ServerCore.Contracts;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Blocklists;

/// <summary>
/// The addresses from shared blocklists (T039), in <see cref="NginxLayout.ListsFile"/>, which the
/// same geo map as blocked.conf reads, so nginx answers them with nothing on every site. A list
/// update rewrites only this file, never blocked.conf, so blocks made by hand or by auto-block stay
/// exactly as they are.
/// </summary>
internal sealed partial class ListsFile(NginxControl control, NginxApplier applier, OsInfo os, ILogger<ListsFile> logger)
{
    public const string Header = "# Managed by Runova. Addresses from shared blocklists (Security, Blocklists); nginx answers them with nothing.";

    private readonly NginxListFile _file = new(control, applier, os);

    public static string Render(IEnumerable<string> networks) => NginxListFile.Render(Header, networks);

    /// <summary>Makes nginx refuse exactly these canonical networks from the lists; on any refusal the old file stays.</summary>
    public async Task<BlockListOutcome> ApplyAsync(IReadOnlyCollection<string> networks, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(networks);
        if (NginxListFile.Problem(networks) is { } problem)
        {
            return new BlockListOutcome(false, problem);
        }

        return await _file.ApplyAsync(layout => layout.ListsFile, Render(networks), Render([]), () => LogRefused(logger), cancellationToken);
    }

    /// <summary>
    /// Whether the release nginx runs reads lists.conf. One rendered before T039 does not, and
    /// starts to at the next apply of the sites; the core never applies on its own, since that would
    /// also apply site changes someone saved but did not mean to apply yet.
    /// </summary>
    public async Task<bool> IncludedAsync(CancellationToken cancellationToken)
    {
        var (layout, inspection) = await _file.InspectAsync(cancellationToken);
        if (!inspection.Managed || inspection.CurrentRelease is not { } release)
        {
            return false;
        }

        var http = await _file.Machine.ReadTextAsync($"{layout.ReleaseDirectory(release)}/{NginxRenderer.HttpFile}", cancellationToken);
        return http is not null && http.Split('\n').Any(line => line.Trim() == $"include {layout.ListsFile};");
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "nginx refused the new shared blocklists; the old ones stay.")]
    private static partial void LogRefused(ILogger logger);
}
