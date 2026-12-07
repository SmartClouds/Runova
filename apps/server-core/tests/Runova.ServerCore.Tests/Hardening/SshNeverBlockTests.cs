using System.Net;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The one place that says which addresses the SSH guard may never block, for a person's block and
/// for auto-block alike. Auto-block also leaves private ranges and anyone who signed in lately alone.
/// </summary>
public sealed class SshNeverBlockTests
{
    private static readonly SshNeverBlockFacts _nothing = new([], [], [], []);

    private static IpNetwork Net(string text) => IpNetwork.TryParse(text, out var network) ? network : throw new ArgumentException(text);

    private static IpKey Key(string text) => IpKey.FromAddress(IPAddress.Parse(text));

    [Fact]
    public void A_stranger_on_the_internet_can_be_blocked_by_hand_and_automatically()
    {
        Assert.Null(SshNeverBlock.Refusal(Net("198.51.100.24"), automatic: false, _nothing));
        Assert.Null(SshNeverBlock.Refusal(Net("198.51.100.24"), automatic: true, _nothing));
        Assert.Null(SshNeverBlock.Refusal(Net("2001:db8:1:2::/64"), automatic: true, _nothing));
    }

    [Theory]
    [InlineData("127.0.0.1")]
    [InlineData("127.12.0.9")]
    [InlineData("0.0.0.0")]
    [InlineData("::1")]
    [InlineData("::")]
    public void Loopback_and_unspecified_are_never_blocked(string address)
    {
        var refusal = SshNeverBlock.Refusal(Key(address).Visitor, automatic: false, _nothing);

        Assert.Contains("this server itself", refusal, StringComparison.Ordinal);
    }

    [Fact]
    public void The_servers_own_addresses_are_never_blocked()
    {
        var facts = _nothing with { Own = [Key("192.0.2.10"), Key("2001:db8:aa::10")] };

        Assert.Contains("this server's own", SshNeverBlock.Refusal(Net("192.0.2.10"), automatic: false, facts), StringComparison.Ordinal);
        Assert.Contains("this server's own", SshNeverBlock.Refusal(Net("2001:db8:aa::/64"), automatic: false, facts), StringComparison.Ordinal);
    }

    [Fact]
    public void An_address_the_app_is_connected_from_is_never_blocked()
    {
        var facts = _nothing with { Apps = [Key("203.0.113.50")] };

        var refusal = SshNeverBlock.Refusal(Net("203.0.113.50"), automatic: true, facts);

        Assert.Contains("Runova is connected from", refusal, StringComparison.Ordinal);
    }

    [Fact]
    public void The_person_blocking_cannot_block_their_own_address()
    {
        var refusal = SshNeverBlock.Refusal(Net("203.0.113.51"), automatic: false, _nothing with { Caller = Key("203.0.113.51") });

        Assert.Contains("your own address", refusal, StringComparison.Ordinal);
    }

    [Fact]
    public void An_address_on_the_allowlist_is_never_blocked()
    {
        var facts = _nothing with { Allowlist = [Net("198.51.100.0/24")] };

        Assert.Contains("allowlist", SshNeverBlock.Refusal(Net("198.51.100.24"), automatic: false, facts), StringComparison.Ordinal);
        Assert.Contains("allowlist", SshNeverBlock.Refusal(Net("198.51.100.24"), automatic: true, facts), StringComparison.Ordinal);
    }

    [Fact]
    public void An_ipv6_64_that_holds_an_allowlisted_address_is_never_blocked()
    {
        var facts = _nothing with { Allowlist = [Net("2001:db8:1:2::7")] };

        Assert.NotNull(SshNeverBlock.Refusal(Net("2001:db8:1:2::/64"), automatic: false, facts));
    }

    [Theory]
    [InlineData("10.1.2.3")]
    [InlineData("172.16.0.9")]
    [InlineData("192.168.1.20")]
    [InlineData("100.64.0.1")]
    [InlineData("fd00:29::66")]
    public void Auto_block_leaves_private_ranges_alone_but_a_person_may_block_them(string address)
    {
        var network = Key(address).Visitor;

        Assert.Contains("private", SshNeverBlock.Refusal(network, automatic: true, _nothing), StringComparison.Ordinal);
        Assert.Null(SshNeverBlock.Refusal(network, automatic: false, _nothing));
    }

    [Fact]
    public void Auto_block_leaves_an_address_that_signed_in_lately_alone_but_a_person_may_block_it()
    {
        var facts = _nothing with { SignedIn = [Key("198.51.100.24")] };

        Assert.Contains("signed in", SshNeverBlock.Refusal(Net("198.51.100.24"), automatic: true, facts), StringComparison.Ordinal);
        Assert.Null(SshNeverBlock.Refusal(Net("198.51.100.24"), automatic: false, facts));
    }

    [Fact]
    public void A_signed_in_ipv6_address_protects_its_whole_64_from_auto_block()
    {
        var facts = _nothing with { SignedIn = [Key("2001:db8:1:2::99")] };

        Assert.NotNull(SshNeverBlock.Refusal(Key("2001:db8:1:2::5").Visitor, automatic: true, facts));
    }
}
