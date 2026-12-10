using System.Net;
using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Waf;

/// <summary>
/// Firewall findings (T041) as the attack monitor takes them: one <see cref="AttackKind.Firewall"/>
/// hit per request, under the address's visitor key, with the path and query, the rules it
/// tripped and whether it was refused. The time and the country are the caller's.
/// </summary>
[Mapper]
internal static partial class FirewallFindingMapper
{
    [MapProperty(nameof(FirewallFinding.SiteId), nameof(AttackHit.Site))]
    [MapProperty(nameof(FirewallFinding.Address), nameof(AttackHit.Address), Use = nameof(KeyOf))]
    [MapProperty(nameof(FirewallFinding.Uri), nameof(AttackHit.Path))]
    [MapProperty(nameof(FirewallFinding.UserAgent), nameof(AttackHit.Agent))]
    [MapValue(nameof(AttackHit.Kind), AttackKind.Firewall)]
    [MapValue(nameof(AttackHit.Count), 1)]
    [MapValue(nameof(AttackHit.SiteWide), false)]
    [MapValue(nameof(AttackHit.Answered), false)]
    public static partial AttackHit ToHit(FirewallFinding finding, long atUnixMs, string? country);

    private static partial AttackRuleInfo ToInfo(FirewallRuleHit rule);

    /// <summary>The parser only lets literal addresses through.</summary>
    private static IpKey KeyOf(string address) => IpKey.FromAddress(IPAddress.Parse(address));
}
