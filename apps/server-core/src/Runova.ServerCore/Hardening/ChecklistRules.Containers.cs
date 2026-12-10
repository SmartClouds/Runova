using System.Globalization;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// The container items (T040): five ways a container reaches past itself, each listing the
/// containers it found with the stack they belong to, one sentence on the risk and the compose
/// lines that fix it. A risk on a stopped container is only worth fixing, since nothing runs it
/// now, but it comes back when the container starts. A container the core could not inspect makes
/// an item unknown unless another one already fails it. The lists of sockets and capabilities are
/// the compose linter's own (<see cref="ComposeConfigLint"/>), so the two never disagree.
/// </summary>
internal static partial class ChecklistRules
{
    /// <summary>The most container names an item's detail spells out before "and N more".</summary>
    private const int NamesShown = 4;

    private sealed record ContainerRow(ChecklistStatus Status, string Risk, string? HowToFix, bool CanBindToLoopback = false);

    /// <summary>A container whose inspect left out what a rule needs: unknown, never a pass.</summary>
    private static readonly ContainerRow _unread = new(ChecklistStatus.Unknown, "The core could not inspect it, so it cannot tell how it is set up.", null);

    public static ChecklistItem ContainerPorts(IReadOnlyList<ContainerFact>? containers, bool dockerMissing = false, IReadOnlyList<ChecklistIgnoreInfo>? ignores = null) =>
        ContainerItem(
            "container-ports",
            "Container ports kept private",
            3,
            containers,
            dockerMissing,
            ignores,
            "No container publishes a port beyond this server, apart from 80 and 443.",
            ("publishes ports past the firewall", "publish ports past the firewall"),
            PortsRow);

    public static ChecklistItem DockerSocket(IReadOnlyList<ContainerFact>? containers, bool dockerMissing = false, IReadOnlyList<ChecklistIgnoreInfo>? ignores = null) =>
        ContainerItem(
            "container-docker-socket",
            "No container holds the Docker socket",
            3,
            containers,
            dockerMissing,
            ignores,
            "No container mounts the Docker socket, so none can start containers of its own.",
            ("can reach the Docker socket", "can reach the Docker socket"),
            SocketRow);

    public static ChecklistItem HostAccess(IReadOnlyList<ContainerFact>? containers, bool dockerMissing = false, IReadOnlyList<ChecklistIgnoreInfo>? ignores = null) =>
        ContainerItem(
            "container-host-access",
            "Containers kept apart from the server",
            2,
            containers,
            dockerMissing,
            ignores,
            "No container runs privileged or shares the server's processes or network.",
            ("shares the server's devices, processes or network", "share the server's devices, processes or network"),
            HostAccessRow);

    public static ChecklistItem Capabilities(IReadOnlyList<ContainerFact>? containers, bool dockerMissing = false, IReadOnlyList<ChecklistIgnoreInfo>? ignores = null) =>
        ContainerItem(
            "container-capabilities",
            "No dangerous capabilities",
            2,
            containers,
            dockerMissing,
            ignores,
            "No container adds a capability that reaches past it.",
            ("adds dangerous capabilities", "add dangerous capabilities"),
            CapabilitiesRow);

    public static ChecklistItem RootUser(IReadOnlyList<ContainerFact>? containers, bool dockerMissing = false, IReadOnlyList<ChecklistIgnoreInfo>? ignores = null) =>
        ContainerItem(
            "container-root",
            "Containers run as a user",
            1,
            containers,
            dockerMissing,
            ignores,
            "Every container runs as a user other than root.",
            ("runs as root", "run as root"),
            RootRow);

    private static ContainerRow? PortsRow(ContainerFact container)
    {
        if (container.Hardening is not { } hardening)
        {
            return _unread;
        }

        var open = Public(hardening);
        if (open.Count == 0)
        {
            return null;
        }

        var everywhere = open.Where(binding => EveryAddress(binding.HostIp)).ToList();
        var single = open.Except(everywhere).ToList();
        var sentences = new List<string>();
        if (everywhere.Count > 0)
        {
            sentences.Add($"Publishes {Ports(everywhere)} on every address. Docker opens it in iptables itself, so ufw does not stop anyone on the internet reaching it.");
        }

        foreach (var address in single.GroupBy(binding => binding.HostIp, StringComparer.Ordinal))
        {
            sentences.Add($"Publishes {Ports([.. address])} on {address.Key}, past the firewall: anyone who can reach that address gets to it.");
        }

        var status = everywhere.Count > 0 && container.Running ? ChecklistStatus.Fail : ChecklistStatus.Warn;
        return new ContainerRow(
            status,
            Stopped(container, string.Join(' ', sentences)),
            ContainerHowTo.Ports(container, open),
            container.StackId is not null);
    }

    private static ContainerRow? SocketRow(ContainerFact container)
    {
        if (container.Mounts is not { } mounts)
        {
            return _unread;
        }

        var reaching = mounts
            .Where(mount => mount.Type == "bind" && mount.Source is { } source && ComposeConfigLint.ReachesDockerSocket(source))
            .ToList();
        if (reaching.Count == 0)
        {
            return null;
        }

        var paths = string.Join(", ", reaching.Select(mount => mount.Source).Distinct(StringComparer.Ordinal));
        var risk = $"Mounts {paths}, which reaches the Docker socket. Anything running in it can tell Docker to start a privileged container and so take the whole server.";
        if (reaching.Any(mount => !mount.ReadWrite))
        {
            risk += " Mounting it read-only does not help: the socket still takes every command.";
        }

        return new ContainerRow(container.Running ? ChecklistStatus.Fail : ChecklistStatus.Warn, Stopped(container, risk), ContainerHowTo.Socket(container, reaching));
    }

    private static ContainerRow? HostAccessRow(ContainerFact container)
    {
        if (container.Hardening is not { } hardening)
        {
            return _unread;
        }

        var hostPid = hardening.PidMode == "host";
        var hostNetwork = hardening.NetworkMode == "host";
        if (!hardening.Privileged && !hostPid && !hostNetwork)
        {
            return null;
        }

        var sentences = new List<string>();
        if (hardening.Privileged)
        {
            sentences.Add("Runs privileged: it can use every device and change the kernel, so whoever gets into it has the server.");
        }

        if (hostPid)
        {
            sentences.Add("Shares the server's process list (pid: host): it sees every process on the server and can read their secrets.");
        }

        if (hostNetwork)
        {
            sentences.Add("Uses the server's network directly (network_mode: host): it reaches everything that listens on 127.0.0.1, the core's own ports among them.");
        }

        var status = (hardening.Privileged || hostPid) && container.Running ? ChecklistStatus.Fail : ChecklistStatus.Warn;
        return new ContainerRow(status, Stopped(container, string.Join(' ', sentences)), ContainerHowTo.HostAccess(container, hardening.Privileged, hostPid, hostNetwork));
    }

    private static ContainerRow? CapabilitiesRow(ContainerFact container)
    {
        if (container.Hardening is not { } hardening)
        {
            return _unread;
        }

        var escape = new List<(string Written, string Name)>();
        var server = new List<(string Written, string Name)>();
        foreach (var written in hardening.CapAdd)
        {
            switch (ComposeConfigLint.CapabilitySeverity(written, out var name))
            {
                case StackRiskSeverity.Critical:
                    escape.Add((written, name));
                    break;
                case StackRiskSeverity.High:
                    server.Add((written, name));
                    break;
                default:
                    break;
            }
        }

        if (escape.Count == 0 && server.Count == 0)
        {
            return null;
        }

        var sentences = new List<string>();
        if (escape.Any(capability => capability.Name == "ALL"))
        {
            sentences.Add("Adds every capability (cap_add: ALL), so it can do nearly anything root on the server can.");
        }
        else if (escape.Count > 0)
        {
            sentences.Add($"Adds {Names(escape.Select(capability => capability.Name))}, which lets it break out of the container.");
        }

        if (server.Count > 0)
        {
            sentences.Add($"Adds {Names(server.Select(capability => capability.Name))}, which gives it power over the server itself, such as its network, clock or logs.");
        }

        var status = escape.Count > 0 && container.Running ? ChecklistStatus.Fail : ChecklistStatus.Warn;
        return new ContainerRow(
            status,
            Stopped(container, string.Join(' ', sentences)),
            ContainerHowTo.Capabilities(container, [.. escape.Concat(server).Select(capability => capability.Written)]));
    }

    private static ContainerRow? RootRow(ContainerFact container)
    {
        if (container.Hardening is not { } hardening)
        {
            return _unread;
        }

        if (!IsRoot(hardening.User))
        {
            return null;
        }

        var open = Public(hardening).Where(binding => EveryAddress(binding.HostIp)).ToList();
        var risk = open.Count > 0
            ? $"Runs as root and takes connections from anywhere on {Ports(open)}, so a flaw in it hands an attacker root inside the container."
            : "Runs as root inside the container, so a flaw in it hands an attacker root there and a shorter way out.";
        var status = open.Count > 0 && container.Running ? ChecklistStatus.Fail : ChecklistStatus.Warn;
        return new ContainerRow(status, Stopped(container, risk), ContainerHowTo.RootUser(container));
    }

    /// <summary>Config.User empty (the image's own, root unless it says otherwise), 0 or root, with any group.</summary>
    public static bool IsRoot(string user)
    {
        ArgumentNullException.ThrowIfNull(user);
        var name = user.Split(':')[0].Trim();
        return name is "" or "0" or "root";
    }

    /// <summary>Bindings beyond loopback, once each (0.0.0.0 and :: are one), the web ports left out as the exposure item does.</summary>
    private static List<HardeningBinding> Public(ContainerHardening hardening) =>
        [.. hardening.Bindings
            .Where(binding => !LoopbackOverride.IsLoopback(binding.HostIp) && binding.HostPort is not (80 or 443))
            .Select(binding => EveryAddress(binding.HostIp) ? binding with { HostIp = string.Empty } : binding)
            .Distinct()];

    private static bool EveryAddress(string hostIp) => hostIp is "" or "0.0.0.0" or "::";

    private static string Ports(IReadOnlyList<HardeningBinding> bindings) =>
        Names(bindings
            .Select(binding => binding.HostPort is { } port
                ? $"{port.ToString(CultureInfo.InvariantCulture)}/{binding.Protocol}"
                : $"{binding.ContainerPort.ToString(CultureInfo.InvariantCulture)}/{binding.Protocol} on a port Docker picks")
            .Distinct(StringComparer.Ordinal));

    private static string Stopped(ContainerFact container, string risk) =>
        container.Running ? risk : $"{risk} It is stopped now, and this comes back when it starts.";

    /// <summary>"a", "a and b", "a, b and c".</summary>
    private static string Names(IEnumerable<string> names)
    {
        var list = names.ToList();
        return list.Count <= 1 ? string.Concat(list) : $"{string.Join(", ", list[..^1])} and {list[^1]}";
    }

    private static ChecklistItem ContainerItem(
        string id,
        string title,
        int weight,
        IReadOnlyList<ContainerFact>? containers,
        bool dockerMissing,
        IReadOnlyList<ChecklistIgnoreInfo>? ignores,
        string passed,
        (string One, string Many) flagged,
        Func<ContainerFact, ContainerRow?> judge)
    {
        if (containers is null)
        {
            return new(id, title, ChecklistStatus.Unknown, weight, "The core could not ask Docker about its containers.", ChecklistFix.None, [], []);
        }

        if (dockerMissing && containers.Count == 0)
        {
            return new(id, title, ChecklistStatus.Pass, weight, "Docker is not installed, so no container runs.", ChecklistFix.None, [], []);
        }

        var rows = new List<ChecklistContainer>();
        foreach (var container in containers)
        {
            if (judge(container) is not { } row)
            {
                continue;
            }

            var ignore = ignores?.FirstOrDefault(item => item.ItemId == id && item.Subject == container.Subject);
            rows.Add(new ChecklistContainer(
                container.Subject,
                container.Name,
                container.StackId,
                container.Stack,
                container.Service,
                row.Status,
                row.Risk,
                row.HowToFix,
                row.CanBindToLoopback,
                ignore));
        }

        rows = [.. rows.OrderBy(row => Rank(row.Status)).ThenBy(row => row.Name, StringComparer.Ordinal)];
        if (rows.Count == 0)
        {
            return new(id, title, ChecklistStatus.Pass, weight, passed, ChecklistFix.None, [], []);
        }

        var open = rows.Where(row => row.Ignore is null).ToList();
        var judged = open.Count > 0 ? open : rows;
        var status = judged.Min(row => Rank(row.Status)) switch
        {
            0 => ChecklistStatus.Fail,
            1 => ChecklistStatus.Warn,
            _ => ChecklistStatus.Unknown,
        };
        var problems = judged.Where(row => row.Status != ChecklistStatus.Unknown).Select(row => row.Name).ToList();
        var unread = judged.Where(row => row.Status == ChecklistStatus.Unknown).Select(row => row.Name).ToList();
        var parts = new List<string>();
        if (problems.Count > 0)
        {
            parts.Add($"{Shown(problems)} {(problems.Count == 1 ? flagged.One : flagged.Many)}.");
        }

        if (unread.Count > 0)
        {
            parts.Add($"The core could not inspect {Shown(unread)}.");
        }

        var ignored = rows.Count - open.Count;
        if (open.Count > 0 && ignored > 0)
        {
            parts.Add($"{ignored.ToString(CultureInfo.InvariantCulture)} more {(ignored == 1 ? "is" : "are")} ignored.");
        }

        return new(id, title, status, weight, string.Join(' ', parts), ChecklistFix.None, [.. open.Select(row => row.Name)], [.. rows], Ignored: open.Count == 0);
    }

    private static int Rank(ChecklistStatus status) => status switch
    {
        ChecklistStatus.Fail => 0,
        ChecklistStatus.Warn => 1,
        _ => 2,
    };

    private static string Shown(List<string> names) =>
        names.Count <= NamesShown
            ? Names(names)
            : $"{string.Join(", ", names.Take(NamesShown))} and {(names.Count - NamesShown).ToString(CultureInfo.InvariantCulture)} more";
}
