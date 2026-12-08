using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Mapping;

/// <summary>E109 and E110: the settings row to and from the app's settings, attack events and blocks to what the app shows.</summary>
public sealed class TrafficMapperTests
{
    private static readonly BlockHistoryInfo[] _none = [];

    private static TrafficSetting Row() => new()
    {
        Enabled = false,
        Countries = false,
        ExcludedSites = "[\"blog\",\"shop\"]",
        HourlyRetentionDays = 30,
        DailyRetentionDays = 365,
        TimeZone = "Europe/Berlin",
        EnabledAt = 1_000,
        AttackEnabled = true,
        DetectionChosen = true,
        ScanProbes = 11,
        ScanNotFound = 12,
        ScanWindowMinutes = 3,
        BruteForceAttempts = 14,
        BruteForceWindowMinutes = 4,
        FloodRequestsPerMinute = 900,
        InjectionHits = 6,
        InjectionWindowMinutes = 7,
        Allowlist = "[\"203.0.113.0/24\"]",
        EventRetentionDays = 45,
        AutoBlockEnabled = true,
        AutoBlockKinds = "[\"scan\",\"flood\"]",
        AutoBlockMinutes = 120,
        AutoBlockSteps = "[120,1440,0]",
        AutoBlockLookbackDays = 14,
        AutoBlockMaxBlocked = 50,
        ChangedAt = 2_000,
        ChangedBy = "maria",
    };

    [Fact]
    public void The_row_gives_the_statistics_settings_without_the_one_time_read_flag()
    {
        var settings = TrafficMapper.ToSettings(Row());

        Assert.Equal((false, false, 30, 365, "Europe/Berlin", false), (settings.Enabled, settings.Countries, settings.HourlyRetentionDays, settings.DailyRetentionDays, settings.TimeZone, settings.ReadExistingLogs));
        Assert.Equal(["blog", "shop"], settings.ExcludedSites);
    }

    [Fact]
    public void The_row_gives_detection_with_its_thresholds_and_allowlist()
    {
        var attacks = TrafficMapper.ToAttacks(Row());

        Assert.True(attacks.Enabled);
        Assert.Equal(new AttackThresholds(11, 12, 3, 14, 4, 900, 6, 7), attacks.Thresholds);
        Assert.Equal(["203.0.113.0/24"], attacks.Allowlist);
        Assert.Equal(45, attacks.EventRetentionDays);
    }

    [Fact]
    public void The_row_gives_auto_block()
    {
        var block = TrafficMapper.ToAutoBlock(Row());

        Assert.Equal((true, 120, 50, 14), (block.Enabled, block.Minutes, block.MaxBlocked, block.LookbackDays));
        Assert.Equal([AttackKind.Scan, AttackKind.Flood], block.Kinds);
        Assert.Equal([120, 1440, 0], block.Steps!);
    }

    [Theory]
    [InlineData("")]
    [InlineData("[]")]
    [InlineData("not json")]
    public void A_ladder_that_does_not_read_is_the_default_one(string steps)
    {
        var row = Row();
        row.AutoBlockSteps = steps;

        Assert.Equal([60, 1440, 10080], TrafficMapper.ToAutoBlock(row).Steps!);
    }

    [Fact]
    public void A_saved_ladder_goes_back_into_the_row()
    {
        var row = Row();

        TrafficMapper.Apply(new AutoBlockSettings(true, [AttackKind.Scan], 30, 9, [30, 60, 0], 7), row);

        Assert.Equal(("[30,60,0]", 7, 30), (row.AutoBlockSteps, row.AutoBlockLookbackDays, row.AutoBlockMinutes));
    }

    [Fact]
    public void The_status_carries_the_row_and_what_the_caller_knows()
    {
        TrafficSiteStatus[] sites = [new("app", ["app.example.com"], false, true, 5_000)];

        var status = TrafficMapper.ToStatus(Row(), sites, true, 4096, "Etc/UTC", 3_000, "late");

        Assert.Same(sites, status.Sites);
        Assert.Equal((true, 4096L, "Etc/UTC", 1_000L, 3_000L, "late", 2_000L, "maria"), (status.GeoDatabaseReady, status.StorageBytes, status.DefaultTimeZone, status.CollectingSinceUnixMs, status.GeoDatabaseUpdatedAtUnixMs, status.GeoDatabaseProblem, status.ChangedAtUnixMs, status.ChangedBy));
        Assert.Equal("Europe/Berlin", status.Settings.TimeZone);
        Assert.Equal(900, status.Attacks.Thresholds.FloodRequestsPerMinute);
        Assert.Equal(120, status.AutoBlock.Minutes);
    }

    [Fact]
    public void Saved_settings_go_back_into_the_row_and_leave_the_rest()
    {
        var row = Row();

        TrafficMapper.Apply(new TrafficSettings(false, true, ["api"], 14, 60, "UTC", ReadExistingLogs: true), row);
        TrafficMapper.Apply(new AttackSettings(true, new AttackThresholds(1, 2, 3, 4, 5, 6, 7, 8), ["198.51.100.7"], 10), row);
        TrafficMapper.Apply(new AutoBlockSettings(false, [AttackKind.Injection], 0, 9), row);

        Assert.Equal((false, true, "[\"api\"]", 14, 60, "UTC"), (row.Enabled, row.Countries, row.ExcludedSites, row.HourlyRetentionDays, row.DailyRetentionDays, row.TimeZone));
        Assert.Equal((true, 1, 2, 3, 4, 5, 6, 7, 8), (row.AttackEnabled, row.ScanProbes, row.ScanNotFound, row.ScanWindowMinutes, row.BruteForceAttempts, row.BruteForceWindowMinutes, row.FloodRequestsPerMinute, row.InjectionHits, row.InjectionWindowMinutes));
        Assert.Equal(("[\"198.51.100.7\"]", 10), (row.Allowlist, row.EventRetentionDays));
        TrafficMapper.Apply(new AutoBlockSettings(true, [AttackKind.Injection], 0, 9), row);
        Assert.False(row.Enabled);
        Assert.Equal((true, "[\"injection\"]", 0, 9), (row.AutoBlockEnabled, row.AutoBlockKinds, row.AutoBlockMinutes, row.AutoBlockMaxBlocked));
        Assert.Equal((1_000L, true, "maria"), (row.EnabledAt, row.DetectionChosen, row.ChangedBy));
    }

    [Fact]
    public void An_attack_event_reaches_the_app_with_its_sample_paths()
    {
        var info = TrafficMapper.ToInfo(new AttackEvent
        {
            Id = 4,
            SiteId = "app",
            Kind = AttackKind.Scan,
            Address = "203.0.113.7",
            Country = "DE",
            FirstSeenAt = 10,
            LastSeenAt = 20,
            Count = 33,
            SamplePaths = "[\"/.env\",\"/.git/config\"]",
            Blocked = true,
        });

        Assert.Equal((4L, "app", AttackKind.Scan, "203.0.113.7", 10L, 20L, 33, true, "DE"), (info.Id, info.SiteId, info.Kind, info.Address, info.FirstSeenAtUnixMs, info.LastSeenAtUnixMs, info.Count, info.Blocked, info.Country));
        Assert.Equal(["/.env", "/.git/config"], info.SamplePaths);
    }

    [Fact]
    public void An_attack_reaches_the_app_with_its_requests_tallies_and_the_others_from_its_address()
    {
        var related = new AttackEventInfo(9, "blog", AttackKind.Injection, "203.0.113.7", 1, 2, 5, [], false);
        var row = new AttackEvent
        {
            Id = 4,
            SiteId = "app",
            Kind = AttackKind.Scan,
            Address = "203.0.113.7",
            FirstSeenAt = 10,
            LastSeenAt = 20,
            Count = 33,
            SamplePaths = "[\"/.env\"]",
        };
        TrafficMapper.WriteRequests(row, [new AttackRequestInfo(20, "GET", "/.env", 200, "app.example.com", "zgrab/0.x")], [new AttackTally("200", 1)], [new AttackTally("zgrab/0.x", 1)]);

        var details = TrafficMapper.ToDetails(row, [related]);

        Assert.Equal(4L, details.Event.Id);
        Assert.Equal(["/.env"], details.Event.SamplePaths);
        Assert.Equal(new AttackRequestInfo(20, "GET", "/.env", 200, "app.example.com", "zgrab/0.x"), Assert.Single(details.Requests));
        Assert.Equal(new AttackTally("200", 1), Assert.Single(details.Statuses));
        Assert.Equal(new AttackTally("zgrab/0.x", 1), Assert.Single(details.Agents));
        Assert.Same(related, Assert.Single(details.Related));
    }

    [Fact]
    public void Requests_that_do_not_read_come_back_as_none()
    {
        var row = new AttackEvent { SiteId = "app", Address = "203.0.113.7", Requests = "not json", Statuses = "", Agents = "null" };

        var details = TrafficMapper.ToDetails(row, []);

        Assert.Empty(details.Requests);
        Assert.Empty(details.Statuses);
        Assert.Empty(details.Agents);
    }

    [Fact]
    public void A_block_reaches_the_app()
    {
        var attack = new AttackEventInfo(4, "app", AttackKind.Scan, "198.51.100.0/24", 10, 20, 30, ["/.env"], true, "NL");
        BlockHistoryInfo[] earlier = [new(2, "Scan on app.example.com", 50, 60, AttackKind.Scan)];

        var info = TrafficMapper.ToInfo(new BlockedAddress
        {
            Id = 9,
            Network = "198.51.100.0/24",
            Reason = "Scan on app.example.com",
            Automatic = true,
            CreatedAt = 100,
            SiteId = "app",
            ExpiresAt = 200,
        },
        "NL",
        attack,
        3,
        earlier);

        Assert.Equal(new BlockedAddressInfo(9, "198.51.100.0/24", "Scan on app.example.com", true, 100, "app", null, 200, "NL", attack, 3, earlier), info);
    }

    [Fact]
    public void A_block_without_a_country_or_an_attack_has_neither()
    {
        var info = TrafficMapper.ToInfo(new BlockedAddress { Id = 3, Network = "192.0.2.1", Reason = "By hand", CreatedAt = 5, CreatedBy = "maria" }, null, null, 0, _none);

        Assert.Equal(new BlockedAddressInfo(3, "192.0.2.1", "By hand", false, 5, null, "maria", null, null, null, 0, _none), info);
    }

    [Fact]
    public void An_earlier_block_reaches_the_app_without_its_address_or_whether_it_was_forgiven()
    {
        var info = BlockHistoryMapper.ToInfo(new BlockHistory
        {
            Id = 7,
            Network = "198.51.100.7",
            Source = BlockSource.Nginx,
            Kind = AttackKind.Injection,
            Reason = "Injection on shop",
            Offence = 2,
            StartedAt = 1_000,
            EndedAt = 2_000,
            ForgivenAt = null,
        });

        Assert.Equal(new BlockHistoryInfo(2, "Injection on shop", 1_000, 2_000, AttackKind.Injection), info);
        Assert.Null(BlockHistoryMapper.ToInfo(new BlockHistory { Network = "x", Reason = "for good", Source = BlockSource.Ssh }).EndedAtUnixMs);
    }
}
