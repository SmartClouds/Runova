using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Mapping;

public sealed class SshGuardMapperTests
{
    [Fact]
    public void Settings_map_with_an_unsaved_time_as_null()
    {
        Assert.Equal(new SshGuardSettings(true, 10, 10, false, 60), SshGuardMapper.ToSettings(new SshGuardSetting()));
        Assert.Equal(
            new SshGuardSettings(false, 5, 30, true, 120, 1_800_000_000_000, "maria"),
            SshGuardMapper.ToSettings(new SshGuardSetting { Enabled = false, Attempts = 5, WindowMinutes = 30, AutoBlock = true, BlockMinutes = 120, ChangedAt = 1_800_000_000_000, ChangedBy = "maria" }));
    }

    [Fact]
    public void A_save_copies_the_numbers_and_who_saved_and_never_touches_auto_block()
    {
        var row = new SshGuardSetting { AutoBlock = true };

        SshGuardMapper.Apply(new SaveSshGuardSettingsRequest(false, 6, 15, 90), row, 1_800_000_000_000, "maria");

        Assert.Equal((false, 6, 15, 90, true, 1_800_000_000_000L, "maria"), (row.Enabled, row.Attempts, row.WindowMinutes, row.BlockMinutes, row.AutoBlock, row.ChangedAt, row.ChangedBy));
        Assert.Equal(SshGuardSetting.SingletonId, row.Id);
    }

    [Theory]
    [InlineData("203.0.113.7/32", "203.0.113.7")]
    [InlineData("2001:db8:1:2::/64", "2001:db8:1:2::/64")]
    public void A_block_shows_an_ipv4_address_alone_and_an_ipv6_one_as_its_64(string network, string shown)
    {
        BlockHistoryInfo[] earlier = [new(3, "Guessed 10 SSH passwords", 0, 1)];
        var info = SshGuardMapper.ToInfo(new SshBlock
        {
            Id = 4,
            Network = network,
            Ports = "[22,2222]",
            Reason = "Guessed 12 SSH passwords",
            Automatic = true,
            CreatedAt = 1,
            ExpiresAt = 2,
            Country = "DE",
        },
        4,
        earlier);

        Assert.Equal(shown, info.Address);
        Assert.Equal([22, 2222], info.Ports);
        Assert.Equal((4L, "Guessed 12 SSH passwords", true, 1L, 2L, (string?)null, "DE"), (info.Id, info.Reason, info.Automatic, info.CreatedAtUnixMs, info.ExpiresAtUnixMs, info.CreatedBy, info.Country));
        Assert.Equal(4, info.Offence);
        Assert.Same(earlier, info.Earlier);
    }

    [Fact]
    public void Ports_that_cannot_be_read_map_to_none()
    {
        var info = SshGuardMapper.ToInfo(new SshBlock { Network = "203.0.113.7/32", Ports = "not json", Reason = "x" }, 0, []);

        Assert.Empty(info.Ports);
    }
}
