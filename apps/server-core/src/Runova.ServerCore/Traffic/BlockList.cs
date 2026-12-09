using Runova.ServerCore.Contracts;
using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Traffic;

/// <summary>Whether nginx now refuses the addresses, or why the old list stays.</summary>
internal sealed record BlockListOutcome(bool Applied, string? Error = null);

/// <summary>
/// The addresses nginx refuses on every site (E110), in <see cref="NginxLayout.BlockListFile"/>,
/// which a geo map at the http level reads. Blocking rewrites only that file through
/// <see cref="NginxListFile"/>: checked with nginx -t, reloaded, and put back when nginx refuses
/// either. It never renders or applies the sites: saved site changes wait for their own apply.
/// </summary>
internal sealed partial class BlockList(NginxControl control, NginxApplier applier, OsInfo os, ILogger<BlockList> logger)
{
    public const string Header = "# Managed by Runova. Addresses blocked under Traffic, one per line; nginx answers them with nothing.";

    private readonly NginxListFile _file = new(control, applier, os);

    /// <summary>One line per network, each once, in order, so the same list always gives the same file.</summary>
    public static string Render(IEnumerable<string> networks) => NginxListFile.Render(Header, networks);

    /// <summary>
    /// Makes nginx refuse exactly these networks, which must be canonical (as
    /// <see cref="NginxAddresses.TryParseNetwork"/> gives them). Before nginx is set up the file is
    /// only written, ready for the first release.
    /// </summary>
    public async Task<BlockListOutcome> ApplyAsync(IReadOnlyCollection<string> networks, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(networks);
        if (NginxListFile.Problem(networks) is { } problem)
        {
            return new BlockListOutcome(false, problem);
        }

        return await _file.ApplyAsync(layout => layout.BlockListFile, Render(networks), Render([]), () => LogRefused(logger), cancellationToken);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "nginx refused the new list of blocked addresses; the old one stays.")]
    private static partial void LogRefused(ILogger logger);
}
