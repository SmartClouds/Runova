using System.Net;
using System.Net.Sockets;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Firewall;

/// <summary>An address (or IPv6 /64) the SSH guard blocks, and the SSH ports it blocks it on.</summary>
internal sealed record FirewallGuardBlock(IPNetwork Network, IReadOnlyList<int> Ports);

/// <summary>
/// The SSH guard's own firewall rules (T031): "deny tcp from &lt;address&gt; to any port &lt;ssh
/// port&gt;", one per SSH port, placed before any allow (ufw prepend; firewalld keeps drop rich
/// rules ahead of its allows). They are not change sets: they never arm the revert timer and need
/// no confirmation, and the guard puts back any that a revert or a hand edit took away. The address
/// is always one the core parsed and wrote back itself, so a request can never put text of its own
/// into a command. Read back, they cannot be changed from the Firewall screen, only unblocked.
/// </summary>
internal static class FirewallGuardRules
{
    /// <summary>ufw keeps it with the rule; firewalld keeps no comments, so its rules are known by the blocks in the database.</summary>
    public const string Comment = "runova ssh guard";

    private const string ReadOnly = "the SSH guard added it; unblock the address under Security, SSH sign-ins";

    /// <summary>
    /// One plain address (IPv4, or IPv6 without a zone; an IPv4-mapped one counts as IPv4), and the
    /// network the guard blocks for it: the address itself, or the /64 of an IPv6 one.
    /// </summary>
    public static bool TryParseAddress(string? text, out IPAddress address, out IPNetwork network, out string error)
    {
        address = IPAddress.None;
        network = default;
        if (string.IsNullOrWhiteSpace(text)
            || text.Any(character => char.IsWhiteSpace(character) || char.IsControl(character))
            || !FirewallAddresses.TryParseAddress(text, out var parsed))
        {
            error = "That is not an IP address. Give one IPv4 or IPv6 address, like 203.0.113.7.";
            return false;
        }

        address = FirewallAddresses.Normalize(parsed);
        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            network = new IPNetwork(address, 32);
        }
        else
        {
            var bytes = address.GetAddressBytes();
            Array.Clear(bytes, 8, 8);
            network = new IPNetwork(new IPAddress(bytes), 64);
        }

        error = string.Empty;
        return true;
    }

    /// <summary>The guard's rules for one network: a deny per port.</summary>
    public static IReadOnlyList<FirewallRule> For(FirewallBackendKind kind, IPNetwork source, IEnumerable<int> ports)
    {
        ArgumentNullException.ThrowIfNull(ports);
        var families = source.BaseAddress.AddressFamily == AddressFamily.InterNetworkV6 ? FirewallFamilies.Ipv6 : FirewallFamilies.Ipv4;
        return [.. ports.Distinct().Order().Select(port =>
        {
            var rule = new FirewallRule
            {
                Action = FirewallAction.Deny,
                Shape = kind == FirewallBackendKind.Firewalld ? "rich" : "ufw",
                Protocol = FirewallProtocol.Tcp,
                Ports = new PortRange(port, port),
                Source = source,
                Families = families,
                Comment = kind == FirewallBackendKind.Ufw ? Comment : null,
            };
            return kind == FirewallBackendKind.Firewalld ? rule with { Native = FirewalldListing.RichText(rule) } : rule;
        })];
    }

    /// <summary>Whether a rule read from the firewall is this guard rule (what it matches, not where it sits).</summary>
    public static bool Same(FirewallRule read, FirewallRule guard)
    {
        ArgumentNullException.ThrowIfNull(read);
        ArgumentNullException.ThrowIfNull(guard);
        return read is { Action: FirewallAction.Deny, Protocol: FirewallProtocol.Tcp, SourceNegated: false, Interface: null, Destination: null, PortList: null, Service: null, Outgoing: false, Routed: false, Priority: 0, Unknown: null, SourcePort: null, SourceApp: null }
            && read.Source is { } source && source.Equals(guard.Source)
            && read.Ports == guard.Ports
            && read.Families == guard.Families;
    }

    /// <summary>The state with the guard's rules marked read-only: ufw's by their comment, firewalld's by the blocks in force.</summary>
    public static FirewallState Mark(FirewallState state, IReadOnlyCollection<FirewallGuardBlock> blocks)
    {
        ArgumentNullException.ThrowIfNull(state);
        ArgumentNullException.ThrowIfNull(blocks);
        var own = blocks.SelectMany(block => For(state.Backend, block.Network, block.Ports)).ToList();
        if (own.Count == 0 && state.Backend != FirewallBackendKind.Ufw)
        {
            return state;
        }

        return state with
        {
            Rules = [.. state.Rules.Select(rule => IsGuard(state.Backend, rule, own) && rule.ReadOnlyReason is null
                ? rule with { ReadOnlyReason = ReadOnly }
                : rule)],
        };
    }

    private static bool IsGuard(FirewallBackendKind backend, FirewallRule rule, List<FirewallRule> own) =>
        (backend == FirewallBackendKind.Ufw && string.Equals(rule.Comment, Comment, StringComparison.Ordinal))
        || own.Any(guard => Same(rule, guard));
}
