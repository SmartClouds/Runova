using System.Net;
using Runova.ServerCore.Blocklists;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>
/// T039: before a list reaches nginx the filter drops what must never be refused: networks wider
/// than a block by hand may be, private, loopback and other reserved ranges, Cloudflare's ranges
/// (behind Cloudflare that would refuse every visitor), the allowlist, and any range that holds an
/// address an app is connected from. A range is dropped when it overlaps one of these either way.
/// </summary>
public sealed class BlocklistFilterTests
{
    private static readonly BlocklistExclusions _none = new([], [], []);

    private static IpNetwork Net(string text) => IpNetwork.TryParse(text, out var network) ? network : throw new ArgumentException(text);

    private static IpKey Key(string text) => IpKey.FromAddress(IPAddress.Parse(text));

    private static BlocklistDrop? Reason(string entry, BlocklistExclusions? exclusions = null) => BlocklistFilter.Reason(Net(entry), exclusions ?? _none);

    [Theory]
    [InlineData("0.0.0.0/0")]
    [InlineData("224.0.0.0/3")]
    [InlineData("64.0.0.0/7")]
    [InlineData("::/0")]
    [InlineData("2000::/3")]
    [InlineData("2a00::/15")]
    public void Networks_wider_than_a_block_by_hand_may_be_are_dropped(string entry) =>
        Assert.Equal(BlocklistDrop.TooWide, Reason(entry));

    [Theory]
    [InlineData("45.0.0.0/8")]
    [InlineData("2a06::/16")]
    public void The_widest_networks_a_block_may_be_are_kept(string entry) =>
        Assert.Null(Reason(entry));

    [Theory]
    [InlineData("0.0.0.0/8")]
    [InlineData("10.0.0.0/8")]
    [InlineData("10.1.2.3")]
    [InlineData("100.64.0.0/10")]
    [InlineData("127.0.0.0/8")]
    [InlineData("127.0.0.1")]
    [InlineData("169.254.169.254")]
    [InlineData("172.16.0.0/12")]
    [InlineData("172.31.255.0/24")]
    [InlineData("192.0.0.0/24")]
    [InlineData("192.0.2.0/24")]
    [InlineData("192.88.99.0/24")]
    [InlineData("192.168.1.0/24")]
    [InlineData("198.18.0.0/15")]
    [InlineData("198.51.100.7")]
    [InlineData("203.0.113.0/24")]
    [InlineData("224.0.0.0/8")]
    [InlineData("239.255.255.250")]
    [InlineData("240.0.0.0/8")]
    [InlineData("255.255.255.255")]
    [InlineData("::")]
    [InlineData("::1")]
    [InlineData("::/96")]
    [InlineData("64:ff9b::/96")]
    [InlineData("100::/64")]
    [InlineData("2001::/32")]
    [InlineData("2001:db8::/32")]
    [InlineData("2001:db8:1::1")]
    [InlineData("2002::/16")]
    [InlineData("fc00::/16")]
    [InlineData("fd12:3456::/32")]
    [InlineData("fe80::/16")]
    [InlineData("ff02::1")]
    public void Private_loopback_and_other_reserved_ranges_are_dropped(string entry) =>
        Assert.Equal(BlocklistDrop.Reserved, Reason(entry));

    [Theory]
    [InlineData("172.0.0.0/8")]
    [InlineData("192.0.0.0/8")]
    [InlineData("2001::/16")]
    public void A_public_looking_range_that_holds_a_reserved_one_is_dropped(string entry) =>
        Assert.Equal(BlocklistDrop.Reserved, Reason(entry));

    [Theory]
    [InlineData("172.15.0.0/16")]
    [InlineData("172.32.0.0/16")]
    [InlineData("192.169.0.0/16")]
    [InlineData("2a06:4880::/32")]
    public void Neighbours_of_reserved_ranges_are_kept(string entry) =>
        Assert.Null(Reason(entry));

    [Theory]
    [InlineData("104.16.0.0/13", "104.16.0.0/13")]
    [InlineData("104.16.5.0/24", "104.16.0.0/13")]
    [InlineData("104.0.0.0/8", "104.16.0.0/13")]
    [InlineData("2606:4700::1", "2606:4700::/32")]
    public void Cloudflares_ranges_are_dropped_either_way_round(string entry, string cloudflare) =>
        Assert.Equal(BlocklistDrop.Cloudflare, Reason(entry, new BlocklistExclusions([Net(cloudflare)], [], [])));

    [Theory]
    [InlineData("80.94.95.0/24", "80.94.95.115")]
    [InlineData("80.94.95.115", "80.94.95.0/24")]
    [InlineData("2a06:4880::/32", "2a06:4880:1::/48")]
    public void Allowlisted_ranges_are_dropped_either_way_round(string entry, string allowed) =>
        Assert.Equal(BlocklistDrop.Allowlisted, Reason(entry, new BlocklistExclusions([], [Net(allowed)], [])));

    [Theory]
    [InlineData("45.148.10.0/24", "45.148.10.81")]
    [InlineData("45.148.10.81", "45.148.10.81")]
    [InlineData("2a06:4880::/32", "2a06:4880::1")]
    public void A_range_that_holds_an_apps_address_is_dropped(string entry, string app) =>
        Assert.Equal(BlocklistDrop.AppAddress, Reason(entry, new BlocklistExclusions([], [], [Key(app)])));

    [Fact]
    public void An_address_beside_an_apps_is_kept() =>
        Assert.Null(Reason("45.148.10.82", new BlocklistExclusions([], [], [Key("45.148.10.81")])));

    [Fact]
    public void Apply_keeps_each_network_once_in_order_and_counts_per_source()
    {
        var exclusions = new BlocklistExclusions([Net("104.16.0.0/13")], [Net("80.94.95.115")], [Key("45.148.10.81")]);
        BlocklistInput[] lists =
        [
            new("spamhaus-drop", ["1.10.16.0/20", "104.16.0.0/13", "10.0.0.0/8", "2a06:4880::/32"]),
            new("firehol-level1", ["1.10.16.0/20", "0.0.0.0/8", "224.0.0.0/3", "80.94.95.0/24", "45.148.10.0/24", "5.42.92.0/24"]),
        ];

        var filtered = BlocklistFilter.Apply(lists, exclusions);

        Assert.Equal(["1.10.16.0/20", "2a06:4880::/32", "5.42.92.0/24"], filtered.Networks);
        Assert.Equal(2, filtered.Sources["spamhaus-drop"].Used);
        Assert.Equal(new Dictionary<BlocklistDrop, int> { [BlocklistDrop.Cloudflare] = 1, [BlocklistDrop.Reserved] = 1 }, filtered.Sources["spamhaus-drop"].Dropped);
        Assert.Equal(2, filtered.Sources["firehol-level1"].Used);
        Assert.Equal(
            new Dictionary<BlocklistDrop, int> { [BlocklistDrop.Reserved] = 1, [BlocklistDrop.TooWide] = 1, [BlocklistDrop.Allowlisted] = 1, [BlocklistDrop.AppAddress] = 1 },
            filtered.Sources["firehol-level1"].Dropped);
    }

    [Fact]
    public void Apply_with_no_lists_gives_nothing()
    {
        var filtered = BlocklistFilter.Apply([], _none);

        Assert.Empty(filtered.Networks);
        Assert.Empty(filtered.Sources);
    }

    [Fact]
    public void Entries_the_filter_cannot_read_are_dropped_as_junk()
    {
        var filtered = BlocklistFilter.Apply([new BlocklistInput("x", ["45.148.10.81", "garbage", "45.148.10.81/24"])], _none);

        Assert.Equal(["45.148.10.81"], filtered.Networks);
        Assert.Equal(2, filtered.Sources["x"].Dropped[BlocklistDrop.Unreadable]);
    }
}
