using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Mapping;

public sealed class TrapMapperTests
{
    private static readonly TrapPath _row = new() { Id = 7, SiteId = "blog", Path = "/secret-admin", Prefix = true, CreatedBy = "ana", CreatedAt = 1_000 };

    [Fact]
    public void A_trap_maps_to_the_rule_the_detector_matches()
    {
        Assert.Equal(new TrapRule(7, "blog", "/secret-admin", true), TrapMapper.ToRule(_row));
    }

    [Fact]
    public void A_trap_maps_to_the_app_with_what_it_caught()
    {
        Assert.Equal(new TrapInfo(7, "/secret-admin", true, 3, 1_000, "ana", 5_000), TrapMapper.ToInfo(_row, 3, 5_000));
        Assert.Equal(new TrapInfo(7, "/secret-admin", true, 0, 1_000, "ana"), TrapMapper.ToInfo(_row, 0, null));
    }

    [Fact]
    public void A_catch_maps_from_its_attack_event_and_the_path_it_asked_for()
    {
        var row = new AttackEvent
        {
            Id = 42,
            SiteId = "blog",
            Kind = AttackKind.Trap,
            Address = "198.51.100.7",
            Country = "DE",
            FirstSeenAt = 1_000,
            LastSeenAt = 2_000,
            Count = 4,
            SamplePaths = "[\"/secret-admin/x\"]",
            Requests = "[{\"secret\":1}]",
            Blocked = true,
        };

        Assert.Equal(new TrapCatchInfo(42, "198.51.100.7", "/secret-admin/x", 2_000, 4, true, "DE"), TrapMapper.ToCatch(row, "/secret-admin/x"));
    }
}
