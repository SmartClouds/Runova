using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// What the guard knows when it decides whether a network may be blocked: the server's own
/// addresses, every address an app is connected from right now (over SSH too, which is how the
/// owner reaches the server), the traffic allowlist (D005), the addresses that signed in to SSH in
/// the last day, and the person blocking, when a person is.
/// </summary>
internal sealed record SshNeverBlockFacts(
    IReadOnlyList<IpKey> Own,
    IReadOnlyList<IpKey> Apps,
    IReadOnlyList<IpNetwork> Allowlist,
    IReadOnlyList<IpKey> SignedIn,
    IpKey? Caller = null);

/// <summary>
/// The addresses the SSH guard never blocks, in one place for a person's block and auto-block. A
/// block names an IPv4 address or an IPv6 /64, and is refused when that network holds any address
/// that must stay reachable.
/// </summary>
internal static class SshNeverBlock
{
    /// <summary>Why the network may not be blocked, or null when it may.</summary>
    public static string? Refusal(IpNetwork network, bool automatic, SshNeverBlockFacts facts)
    {
        ArgumentNullException.ThrowIfNull(facts);
        if (IsServerItself(network.Base))
        {
            return "That is this server itself (loopback or an unspecified address), which is never blocked.";
        }

        if (facts.Own.Any(network.Contains))
        {
            return "That covers one of this server's own addresses, which is never blocked.";
        }

        if (facts.Caller is { } caller && network.Contains(caller))
        {
            return "That covers your own address. Blocking it would cut you off from the server.";
        }

        if (facts.Apps.Any(network.Contains))
        {
            return "Runova is connected from that address right now, so it is never blocked.";
        }

        if (facts.Allowlist.Any(network.Overlaps))
        {
            return "That address is on the allowlist (Security, Website traffic), so it is never blocked.";
        }

        if (!automatic)
        {
            return null;
        }

        if (network.Base.IsLocal)
        {
            return "Auto-block leaves private and local addresses alone; block it by hand if you mean to.";
        }

        if (facts.SignedIn.Any(network.Contains))
        {
            return "That address signed in to SSH in the last day, so auto-block leaves it alone.";
        }

        return null;
    }

    /// <summary>Loopback (127.0.0.0/8, ::1) or unspecified (0.0.0.0/8, ::).</summary>
    private static bool IsServerItself(IpKey key) => key.IsV4
        ? ((uint)key.Value >> 24) is 0 or 127
        : key.Value == UInt128.Zero || key.Value == UInt128.One;
}
