using System.Net;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.Tests.Mapping;

/// <summary>A firewall finding (T041) as the attack monitor takes it: one Firewall hit, with its rules and whether it was refused.</summary>
public sealed class FirewallFindingMapperTests
{
    private static FirewallFinding Finding(bool blocked = false, string address = "198.51.100.7") => new(
        "shop",
        "6ba28d50e0f9ed208ed76e7b56e84430",
        address,
        "POST",
        "/search?q=1",
        "/search",
        "shop.example.com",
        "curl/8",
        blocked ? 403 : 200,
        blocked,
        true,
        blocked,
        5,
        [new FirewallRuleHit(942100, "SQL Injection Attack Detected via libinjection", "Matched Data: s&sos", 1), new FirewallRuleHit(941100, "XSS Attack Detected via libinjection", null, null)]);

    [Fact]
    public void A_finding_becomes_one_firewall_hit_with_the_query_its_rules_and_the_time_and_country_given()
    {
        var hit = FirewallFindingMapper.ToHit(Finding(blocked: true), 1_700_000_000_000, "DE");

        Assert.Equal("shop", hit.Site);
        Assert.Equal(AttackKind.Firewall, hit.Kind);
        Assert.Equal(IpKey.FromAddress(IPAddress.Parse("198.51.100.7")), hit.Address);
        Assert.Equal(1_700_000_000_000, hit.AtUnixMs);
        Assert.Equal("/search?q=1", hit.Path);
        Assert.Equal("DE", hit.Country);
        Assert.Equal((1, false, false), (hit.Count, hit.SiteWide, hit.Answered));
        Assert.Equal(("POST", 403, "shop.example.com", "curl/8"), (hit.Method, hit.Status, hit.Host, hit.Agent));
        Assert.True(hit.Blocked);
        Assert.Equal(
            [new AttackRuleInfo(942100, "SQL Injection Attack Detected via libinjection", "Matched Data: s&sos"), new AttackRuleInfo(941100, "XSS Attack Detected via libinjection")],
            hit.Rules!);
    }

    [Fact]
    public void A_detect_only_finding_from_ipv6_is_counted_under_its_64()
    {
        var hit = FirewallFindingMapper.ToHit(Finding(address: "2001:db8:1:2:3:4:5:6"), 1, null);

        Assert.False(hit.Blocked);
        Assert.Null(hit.Country);
        Assert.Equal("2001:db8:1:2::/64", hit.Address.Visitor.Text);
    }
}
