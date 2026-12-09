using System.Text;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Nginx;

/// <summary>
/// A file of networks a geo map at nginx's http level reads, outside the releases: blocked.conf
/// (E110) and lists.conf (T039). Writing one rewrites only that file, under the applier's lock,
/// checks it with nginx -t and reloads, and puts the old file back when nginx refuses either, so
/// nginx keeps running on what it had. It never renders or applies the sites.
/// </summary>
internal sealed class NginxListFile(NginxControl control, NginxApplier applier, OsInfo os)
{
    public const UnixFileMode Readable = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.OtherRead;

    /// <summary>The header, then one line per network, each once, in order, so the same list always gives the same file.</summary>
    public static string Render(string header, IEnumerable<string> networks)
    {
        ArgumentNullException.ThrowIfNull(networks);
        var text = new StringBuilder(header).Append('\n');
        foreach (var network in networks.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal))
        {
            text.Append(network).Append(" 1;\n");
        }

        return text.ToString();
    }

    /// <summary>
    /// Makes nginx read exactly these networks from the file <paramref name="pathOf"/> names, with
    /// <paramref name="empty"/> as what goes back when there was no file. The networks must be
    /// canonical (as <see cref="NginxAddresses.TryParseNetwork"/> gives them). Before nginx is set
    /// up the file is only written, ready for the first release.
    /// </summary>
    public async Task<BlockListOutcome> ApplyAsync(Func<NginxLayout, string> pathOf, string text, string empty, Action refused, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(pathOf);
        ArgumentNullException.ThrowIfNull(refused);
        using var lease = await applier.LockAsync(cancellationToken);
        var inspection = await control.InspectAsync(NginxControl.LayoutFor(os.Family, NginxInspection.Missing(false, true)), cancellationToken);
        var layout = NginxControl.LayoutFor(os.Family, inspection);
        var machine = control.Machine;
        var path = pathOf(layout);
        var old = await machine.ReadTextAsync(path, cancellationToken);
        if (old == text)
        {
            return new BlockListOutcome(true);
        }

        await machine.WriteAsync(path, Encoding.UTF8.GetBytes(text), Readable, cancellationToken);
        if (!inspection.Managed)
        {
            return new BlockListOutcome(true);
        }

        var test = await control.TestAsync(cancellationToken);
        if (!test.Succeeded)
        {
            await RestoreAsync(path, old ?? empty);
            refused();
            return new BlockListOutcome(false, (test.StandardError + test.StandardOutput).Trim());
        }

        if (!inspection.Running)
        {
            return new BlockListOutcome(true);
        }

        var reload = await control.ReloadAsync(inspection, layout, cancellationToken);
        if (!reload.Confirmed)
        {
            // nginx kept the old networks in memory; the file goes back so a later reload keeps them too.
            await RestoreAsync(path, old ?? empty);
            refused();
            return new BlockListOutcome(false, reload.Error.Trim());
        }

        return new BlockListOutcome(true);
    }

    /// <summary>Whether every network is written the way nginx is given them, or the first problem.</summary>
    public static string? Problem(IEnumerable<string> networks)
    {
        ArgumentNullException.ThrowIfNull(networks);
        foreach (var network in networks)
        {
            if (!NginxAddresses.TryParseNetwork(network, out var canonical, out var problem) || canonical != network)
            {
                return problem ?? $"'{network}' is not written the way nginx is given networks.";
            }
        }

        return null;
    }

    /// <summary>The layout nginx is set up with now, for reading its files outside a write.</summary>
    public async Task<(NginxLayout Layout, NginxInspection Inspection)> InspectAsync(CancellationToken cancellationToken)
    {
        var inspection = await control.InspectAsync(NginxControl.LayoutFor(os.Family, NginxInspection.Missing(false, true)), cancellationToken);
        return (NginxControl.LayoutFor(os.Family, inspection), inspection);
    }

    public INginxMachine Machine => control.Machine;

    private async Task RestoreAsync(string path, string text)
    {
        // Putting it back must finish even when the caller has gone.
        using var budget = new CancellationTokenSource(TimeSpan.FromMinutes(1));
        await control.Machine.WriteAsync(path, Encoding.UTF8.GetBytes(text), Readable, budget.Token);
    }
}
