using System.Globalization;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.Hardening;

/// <summary>The port fix will not run, and why. Nothing was changed.</summary>
internal sealed class ContainerPortFixRefusedException(string message) : Exception(message);

/// <summary>
/// The Security checklist's one fix for a container (T040): a Runova app's service that publishes
/// ports past the firewall gets them on 127.0.0.1, through the same loopback override as any
/// service behind the proxy ("make private", E13). Planned here apart from the server, so the
/// preview shows exactly the override the new revision gets and every binding it moves. It
/// refuses ports the core's own sites need (nginx's 80 and 443, the core's own listeners), and it
/// says plainly that whoever reaches the app on the port directly loses it.
/// </summary>
internal static class ContainerPortFix
{
    /// <summary>A site in Websites and the port its upstream reaches on 127.0.0.1.</summary>
    internal sealed record SiteUpstream(string Name, int Port);

    /// <param name="config">docker compose config on the live revision, without the override.</param>
    /// <param name="shape">The live revision's proxied services, caps and networks, which the new override keeps.</param>
    /// <param name="reserved">Ports that must stay as they are, and what needs each.</param>
    public static ContainerPortFixPreview Plan(
        Guid stackId,
        string stack,
        int revision,
        string service,
        ComposeConfig config,
        StackOperations.RevisionShape shape,
        IReadOnlyCollection<SiteUpstream> sites,
        IReadOnlyDictionary<int, string> reserved)
    {
        ArgumentNullException.ThrowIfNull(config);
        ArgumentNullException.ThrowIfNull(shape);
        ArgumentNullException.ThrowIfNull(sites);
        ArgumentNullException.ThrowIfNull(reserved);
        var found = config.Services.FirstOrDefault(s => s.Name == service)
            ?? throw new ContainerPortFixRefusedException($"{stack} has no service called {service}.");
        if (shape.Proxied.Contains(service))
        {
            throw new ContainerPortFixRefusedException($"{service} already publishes on 127.0.0.1 only. Deploy {stack} again if a container still shows otherwise.");
        }

        LoopbackOverride.Result rendered;
        try
        {
            rendered = LoopbackOverride.Render(config, [.. shape.Proxied, service], shape.Limits, shape.Networks, shape.NeverBuilds);
        }
        catch (ComposeConfigException refused)
        {
            throw new ContainerPortFixRefusedException(refused.Message);
        }

        var open = found.Ports.Where(port => !LoopbackOverride.IsLoopback(port.HostIp)).ToList();
        if (open.Count == 0 || rendered.Text is null)
        {
            throw new ContainerPortFixRefusedException($"{service} publishes nothing beyond 127.0.0.1, so there is nothing to bind.");
        }

        foreach (var port in open)
        {
            if (Numbers(port.Published).FirstOrDefault(reserved.ContainsKey) is var number and > 0)
            {
                throw new ContainerPortFixRefusedException(
                    $"{service} publishes port {number.ToString(CultureInfo.InvariantCulture)}, which is kept for {reserved[number]}. "
                    + "Binding it to 127.0.0.1 could break that, so the checklist leaves it alone. Change its compose file instead.");
            }
        }

        var changes = open
            .Select(port => new ContainerPortChange(
                port.Target,
                port.Protocol,
                $"{Address(port.HostIp)}:{port.Published ?? "a port Docker picks"}",
                $"{LoopbackOverride.LoopbackAddress}:{port.Published ?? "a port Docker picks"}"))
            .Distinct()
            .ToArray();
        var published = open.SelectMany(port => Numbers(port.Published)).Distinct().ToList();
        var served = sites.Where(site => published.Contains(site.Port)).Select(site => site.Name).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray();
        var unserved = published.Where(number => sites.All(site => site.Port != number)).ToList();
        var portList = Join(open.Select(port => port.Published ?? "the port Docker picked").Distinct(StringComparer.Ordinal));
        var warnings = new List<string>
        {
            $"Anything that reaches {service} on {portList} from outside this server stops working. nginx on the server still reaches it.",
        };
        if (unserved.Count > 0 || published.Count == 0)
        {
            warnings.Add(
                $"No website in Runova serves {(unserved.Count > 0 ? Join(unserved.Select(n => n.ToString(CultureInfo.InvariantCulture))) : "it")}, so people probably open {service} on it directly. "
                + "After this they can't: put it on a domain in Websites to serve it again.");
        }

        return new ContainerPortFixPreview(stackId, stack, service, revision, changes, rendered.Text, served, [.. warnings], unserved.Count > 0 || published.Count == 0);
    }

    /// <summary>Every port a published value names: "18080", or each one of a range like "8000-8010".</summary>
    private static IEnumerable<int> Numbers(string? published)
    {
        if (published is null)
        {
            yield break;
        }

        var parts = published.Split('-');
        if (!int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out var first))
        {
            yield break;
        }

        var last = parts.Length > 1 && int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out var end) ? end : first;
        for (var number = first; number <= Math.Min(last, 65535); number++)
        {
            yield return number;
        }
    }

    private static string Address(string? hostIp) => hostIp switch
    {
        null or "" => "0.0.0.0",
        _ when hostIp.Contains(':', StringComparison.Ordinal) => $"[{hostIp}]",
        _ => hostIp,
    };

    private static string Join(IEnumerable<string> items)
    {
        var list = items.ToList();
        var ports = list.Count <= 1 ? string.Concat(list) : $"{string.Join(", ", list[..^1])} and {list[^1]}";
        return (list.Count == 1 ? "port " : "ports ") + ports;
    }
}
