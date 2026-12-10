using System.Globalization;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// "How to fix" for a container item (T040): the lines to change where the container is defined,
/// as a diff of its compose service ("-" removed, "+" added, a space for the lines around them),
/// or what to start it with again when no compose project made it. Runova only ever changes a
/// stack's published ports itself; everything else is the owner's edit to make.
/// </summary>
internal static class ContainerHowTo
{
    /// <summary>The user to suggest: the image's documentation usually names a better one.</summary>
    public const string SuggestedUser = "1000:1000";

    public static string Ports(ContainerFact container, IReadOnlyList<HardeningBinding> bindings)
    {
        ArgumentNullException.ThrowIfNull(container);
        ArgumentNullException.ThrowIfNull(bindings);
        if (container.Service is null)
        {
            var flags = string.Join(' ', bindings.Select(binding => "-p " + PortText(binding, LoopbackOverride.LoopbackAddress)));
            return $"docker run {flags} ... {container.Image}";
        }

        return Compose(
            container.Service,
            ["    ports:"],
            [.. bindings.Select(binding => $"-      - \"{PortText(binding, Written(binding.HostIp))}\"")
                .Concat(bindings.Select(binding => $"+      - \"{PortText(binding, LoopbackOverride.LoopbackAddress)}\""))]);
    }

    public static string Socket(ContainerFact container, IReadOnlyList<ContainerMount> mounts)
    {
        ArgumentNullException.ThrowIfNull(container);
        ArgumentNullException.ThrowIfNull(mounts);
        var volumes = mounts.Select(mount => $"{mount.Source}:{mount.Destination}{(mount.ReadWrite ? string.Empty : ":ro")}").ToList();
        const string proxy = "# If it has to manage containers, give it a socket proxy that allows only the calls it needs.";
        if (container.Service is null)
        {
            return string.Join('\n', volumes.Select(volume => $"# Start it again without -v {volume}").Append(proxy));
        }

        return Compose(container.Service, ["    volumes:"], [.. volumes.Select(volume => $"-      - {volume}")], proxy);
    }

    public static string HostAccess(ContainerFact container, bool privileged, bool hostPid, bool hostNetwork)
    {
        ArgumentNullException.ThrowIfNull(container);
        var removed = new List<(string Compose, string Run)>();
        if (privileged)
        {
            removed.Add(("privileged: true", "--privileged"));
        }

        if (hostPid)
        {
            removed.Add(("pid: host", "--pid=host"));
        }

        if (hostNetwork)
        {
            removed.Add(("network_mode: host", "--network=host"));
        }

        var note = hostNetwork ? "# Publish the ports it needs on 127.0.0.1 instead, and put it on a domain in Websites." : null;
        if (container.Service is null)
        {
            var lines = removed.Select(flag => $"# Start it again without {flag.Run}").ToList();
            if (note is not null)
            {
                lines.Add(note);
            }

            return string.Join('\n', lines);
        }

        return Compose(container.Service, [], [.. removed.Select(flag => $"-    {flag.Compose}")], note);
    }

    public static string Capabilities(ContainerFact container, IReadOnlyList<string> written)
    {
        ArgumentNullException.ThrowIfNull(container);
        ArgumentNullException.ThrowIfNull(written);
        if (container.Service is null)
        {
            return string.Join('\n', written.Select(capability => $"# Start it again without --cap-add={capability}"));
        }

        return Compose(container.Service, ["    cap_add:"], [.. written.Select(capability => $"-      - {capability}")]);
    }

    public static string RootUser(ContainerFact container)
    {
        ArgumentNullException.ThrowIfNull(container);
        const string note = "# A user the image can run as: its documentation names one, and its files must belong to it.";
        if (container.Service is null)
        {
            return $"docker run --user {SuggestedUser} ... {container.Image}\n{note}";
        }

        return Compose(container.Service, [], [$"+    user: \"{SuggestedUser}\""], note);
    }

    private static string Compose(string service, IReadOnlyList<string> context, IReadOnlyList<string> changes, string? note = null)
    {
        var lines = new List<string> { " services:", $"   {service}:" };
        lines.AddRange(context.Select(line => " " + line));
        lines.AddRange(changes);
        if (note is not null)
        {
            lines.Add(note);
        }

        return string.Join('\n', lines);
    }

    /// <summary>The host address as a compose file would have written it: nothing for every address.</summary>
    private static string? Written(string hostIp) => hostIp is "" or "0.0.0.0" or "::" ? null : hostIp;

    /// <summary>Short syntax: "127.0.0.1:5432:5432", "5432:5432", "127.0.0.1::5432" when Docker picks, "/udp" for UDP.</summary>
    private static string PortText(HardeningBinding binding, string? hostIp)
    {
        var host = binding.HostPort?.ToString(CultureInfo.InvariantCulture) ?? string.Empty;
        var address = hostIp is null ? string.Empty : (hostIp.Contains(':', StringComparison.Ordinal) ? $"[{hostIp}]" : hostIp) + ":";
        var pair = hostIp is null && host.Length == 0
            ? binding.ContainerPort.ToString(CultureInfo.InvariantCulture)
            : $"{address}{host}:{binding.ContainerPort.ToString(CultureInfo.InvariantCulture)}";
        return binding.Protocol == "udp" ? pair + "/udp" : pair;
    }
}
