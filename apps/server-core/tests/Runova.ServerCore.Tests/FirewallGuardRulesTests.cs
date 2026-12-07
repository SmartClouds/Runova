using System.Net;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Firewall;

namespace Runova.ServerCore.Tests;

/// <summary>
/// The SSH guard's own firewall rules: a deny per SSH port from one address (or an IPv6 /64), put
/// before every allow, with the address a value the core parsed and wrote back itself, never text
/// from a request. ufw's rules files here are what ufw 0.36 wrote on Debian 13 for these commands.
/// </summary>
public sealed class FirewallGuardRulesTests : IDisposable
{
    private readonly TestRoot _root = new();
    private readonly FakeProcessRunner _processes = new();

    public void Dispose() => _root.Dispose();

    [Theory]
    [InlineData("203.0.113.7", "203.0.113.7/32")]
    [InlineData("::ffff:203.0.113.7", "203.0.113.7/32")]
    [InlineData("2001:db8:1:2::7", "2001:db8:1:2::/64")]
    [InlineData("2001:DB8:1:2:0:0:0:7", "2001:db8:1:2::/64")]
    public void An_address_is_blocked_as_itself_or_its_IPv6_64(string text, string network)
    {
        Assert.True(FirewallGuardRules.TryParseAddress(text, out var address, out var parsed, out _));
        Assert.Equal(network, parsed.ToString());
        Assert.Equal(IPAddress.Parse(text.Replace("::ffff:", string.Empty, StringComparison.Ordinal)), address);
    }

    [Theory]
    [InlineData("-1.2.3.4")]
    [InlineData("1.2.3.4 comment x")]
    [InlineData("1.2.3.4\" accept")]
    [InlineData("1.2.3.4;reboot")]
    [InlineData("1.2.3.4\0")]
    [InlineData("1.2.3.4\n")]
    [InlineData("$(reboot)")]
    [InlineData("10.0.0.0/8")]
    [InlineData("203.0.113.7/32")]
    [InlineData("host.example.com")]
    [InlineData("01.2.3.4")]
    [InlineData("1.2.3")]
    [InlineData("fe80::1%eth0")]
    [InlineData("")]
    [InlineData(" ")]
    [InlineData(null)]
    public void Anything_but_one_plain_address_is_refused(string? text)
    {
        Assert.False(FirewallGuardRules.TryParseAddress(text, out _, out _, out var error));
        Assert.False(string.IsNullOrEmpty(error));
    }

    [Fact]
    public void Ufw_prepends_a_deny_per_ssh_port_with_the_address_as_its_own_argument()
    {
        var rules = FirewallGuardRules.For(FirewallBackendKind.Ufw, Network("203.0.113.7/32"), [22, 2222]);

        var steps = Ufw().GuardSteps(FirewallTestData.Ufw(), rules, add: true);

        Assert.All(steps, step => Assert.Equal(UfwBackend.Program, step.Command!.Program));
        Assert.Equal(
            [
                ["prepend", "deny", "in", "proto", "tcp", "from", "203.0.113.7", "to", "any", "port", "22", "comment", FirewallGuardRules.Comment],
                ["prepend", "deny", "in", "proto", "tcp", "from", "203.0.113.7", "to", "any", "port", "2222", "comment", FirewallGuardRules.Comment],
            ],
            steps.Select(Arguments));
    }

    [Fact]
    public void Ufw_removes_the_same_rules_by_their_spec()
    {
        var rules = FirewallGuardRules.For(FirewallBackendKind.Ufw, Network("2001:db8:1:2::/64"), [22]);

        var steps = Ufw().GuardSteps(FirewallTestData.Ufw(), rules, add: false);

        Assert.Equal(
            [["--force", "delete", "deny", "in", "proto", "tcp", "from", "2001:db8:1:2::/64", "to", "any", "port", "22"]],
            steps.Select(Arguments));
    }

    [Fact]
    public void Firewalld_adds_a_drop_rich_rule_to_the_running_and_the_saved_zone_without_a_reload()
    {
        var rules = FirewallGuardRules.For(FirewallBackendKind.Firewalld, Network("203.0.113.7/32"), [22]);

        var steps = Firewalld().GuardSteps(FirewallTestData.Firewalld(), rules, add: true);

        const string Rich = "rule family=\"ipv4\" source address=\"203.0.113.7\" port port=\"22\" protocol=\"tcp\" drop";
        Assert.Equal(
            [
                ["--zone=public", "--add-rich-rule=" + Rich],
                ["--permanent", "--zone=public", "--add-rich-rule=" + Rich],
            ],
            steps.Select(Arguments));
        Assert.DoesNotContain(steps, step => step.Command!.Arguments.Contains("--reload"));
    }

    [Fact]
    public void Firewalld_removes_from_both()
    {
        var rules = FirewallGuardRules.For(FirewallBackendKind.Firewalld, Network("2001:db8:1:2::/64"), [22]);

        var steps = Firewalld().GuardSteps(FirewallTestData.Firewalld(), rules, add: false);

        const string Rich = "rule family=\"ipv6\" source address=\"2001:db8:1:2::/64\" port port=\"22\" protocol=\"tcp\" drop";
        Assert.Equal(
            [
                ["--zone=public", "--remove-rich-rule=" + Rich],
                ["--permanent", "--zone=public", "--remove-rich-rule=" + Rich],
            ],
            steps.Select(Arguments));
    }

    [Fact]
    public void The_rules_ufw_wrote_read_back_as_the_guards_and_cannot_be_edited()
    {
        var read = UfwRules.Parse(Fixtures.Read("ufw/ssh-guard/user.rules"), Fixtures.Read("ufw/ssh-guard/user6.rules"));
        var state = FirewallTestData.Ufw(rules: [.. read]);

        var marked = FirewallGuardRules.Mark(state, []);

        var guards = marked.Rules.Where(rule => !rule.Editable).ToList();
        Assert.Equal(3, guards.Count);
        Assert.All(guards, rule => Assert.Contains("SSH sign-ins", rule.ReadOnlyReason, StringComparison.Ordinal));
        Assert.Equal(2, marked.Rules.Count(rule => rule.Editable && rule.Action == FirewallAction.Allow));
        foreach (var (network, port) in new[] { ("203.0.113.7/32", 22), ("203.0.113.7/32", 2222), ("2001:db8:1:2::/64", 22) })
        {
            var built = Assert.Single(FirewallGuardRules.For(FirewallBackendKind.Ufw, Network(network), [port]));
            Assert.Single(read, rule => FirewallGuardRules.Same(rule, built));
        }
    }

    [Fact]
    public void Ufw_guard_rules_come_before_the_ssh_allow()
    {
        var read = UfwRules.Parse(Fixtures.Read("ufw/ssh-guard/user.rules"), Fixtures.Read("ufw/ssh-guard/user6.rules"));
        var verdict = FirewallEvaluation.Evaluate(FirewallTestData.Ufw(rules: [.. read]), new Probe(IPAddress.Parse("203.0.113.7"), 22, FirewallProtocol.Tcp));
        var other = FirewallEvaluation.Evaluate(FirewallTestData.Ufw(rules: [.. read]), new Probe(IPAddress.Parse("203.0.113.8"), 22, FirewallProtocol.Tcp));

        Assert.False(verdict.Allowed);
        Assert.True(other.Allowed);
    }

    [Fact]
    public void A_firewalld_rich_rule_read_back_is_the_one_the_guard_made_and_is_marked_by_its_block()
    {
        var built = Assert.Single(FirewallGuardRules.For(FirewallBackendKind.Firewalld, Network("203.0.113.7/32"), [22]));
        var read = FirewalldListing.RichRule(FirewalldListing.RichText(built), _ => null);
        var hand = FirewalldListing.RichRule("rule family=\"ipv4\" source address=\"198.51.100.9\" port port=\"22\" protocol=\"tcp\" drop", _ => null);
        var state = FirewallTestData.Firewalld(rules: [read!, hand!, FirewallTestData.Allow(22, shape: "service")]);

        var marked = FirewallGuardRules.Mark(state, [new FirewallGuardBlock(Network("203.0.113.7/32"), [22])]);

        Assert.True(FirewallGuardRules.Same(read!, built));
        Assert.False(marked.Rules[0].Editable);
        Assert.True(marked.Rules[1].Editable);
        Assert.True(marked.Rules[2].Editable);
        Assert.False(FirewallEvaluation.Evaluate(state, new Probe(IPAddress.Parse("203.0.113.7"), 22, FirewallProtocol.Tcp)).Allowed);
    }

    private UfwBackend Ufw() => new(_processes, new DirectCommands(_processes), _root.Files);

    private FirewalldBackend Firewalld() => new(_processes, new DirectCommands(_processes), _root.Files);

    private static IPNetwork Network(string text) => IPNetwork.Parse(text);

    private static string[] Arguments(FirewallStep step) => [.. step.Command!.Arguments];
}
