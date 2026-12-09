using System.Text.Json;
using Runova.ServerCore.Blocklists;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Tests.Mapping;

public sealed class BlocklistMapperTests
{
    [Fact]
    public void A_source_carries_its_definition_and_how_it_stands_and_never_its_feeds_or_key_header()
    {
        BlocklistDropCount[] leftOut = [new(BlocklistDrop.Reserved, 7)];

        var info = BlocklistMapper.ToInfo(
            BlocklistSources.AbuseIpdb,
            hasKey: true,
            enabled: true,
            BlocklistState.Failing,
            entries: 10_000,
            inUse: 9_990,
            leftOut,
            updatedAtUnixMs: 1_796_800_000_000,
            checkedAtUnixMs: 1_796_803_600_000,
            error: "AbuseIPDB says there were too many requests (HTTP 429).",
            failingSinceUnixMs: 1_796_803_600_000,
            enabledBy: "olivia");

        Assert.Equal(
            ("abuseipdb", "AbuseIPDB", "AbuseIPDB", "https://www.abuseipdb.com/", "https://www.abuseipdb.com/legal", true),
            (info.Id, info.Name, info.Operator, info.Homepage, info.Terms, info.NeedsKey));
        Assert.Equal(BlocklistSources.AbuseIpdb.Description, info.Description);
        Assert.Equal(
            (true, true, BlocklistState.Failing, 10_000, 9_990, (long?)1_796_800_000_000, (long?)1_796_803_600_000, (long?)1_796_803_600_000, "olivia"),
            (info.HasKey, info.Enabled, info.State, info.Entries, info.InUse, info.UpdatedAtUnixMs, info.CheckedAtUnixMs, info.FailingSinceUnixMs, info.EnabledBy));
        Assert.Contains("HTTP 429", info.Error, StringComparison.Ordinal);
        Assert.Same(leftOut, info.LeftOut);
        var json = JsonSerializer.Serialize(info);
        Assert.DoesNotContain("api.abuseipdb.com", json, StringComparison.Ordinal);
        Assert.DoesNotContain("KeyHeader", json, StringComparison.Ordinal);
    }

    [Fact]
    public void A_source_that_is_off_maps_with_nothing_set()
    {
        var info = BlocklistMapper.ToInfo(BlocklistSources.FireHolLevel1, false, false, BlocklistState.Off, 0, 0, [], null, null, null, null, null);

        Assert.Equal(("firehol-level1", false, false, false, BlocklistState.Off), (info.Id, info.NeedsKey, info.HasKey, info.Enabled, info.State));
        Assert.Null(info.UpdatedAtUnixMs);
        Assert.Empty(info.LeftOut);
    }
}
