using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.FileIntegrity;

namespace Runova.ServerCore.Tests.Mapping;

public sealed class FileIntegrityMapperTests
{
    [Fact]
    public void A_change_maps_without_its_hash()
    {
        var info = FileIntegrityMapper.ToInfo(new FoundChange(
            SiteFileSource.Container,
            SiteFileChangeKind.Renamed,
            "/srv/new.php",
            Script: true,
            Container: "shop-web-1",
            OldPath: "/srv/old.php",
            Size: 12,
            Mode: 0x1ED,
            OldMode: 0x1A4,
            LinkTarget: "/etc",
            LinkOutside: true,
            Sha256: new string('a', 64)));

        Assert.Equal(new SiteFileChangeInfo(SiteFileSource.Container, SiteFileChangeKind.Renamed, "/srv/new.php", true, "shop-web-1", "/srv/old.php", 12, 0x1ED, 0x1A4, "/etc", true), info);
    }

    [Fact]
    public void An_expectation_maps_to_the_filter_and_to_the_app_without_its_hash()
    {
        var row = new FileExpectationRecord
        {
            Id = 7,
            SiteId = "shop",
            Source = SiteFileSource.Disk,
            Path = "files/uploads",
            Folder = true,
            Sha256 = "bbbb",
            Reason = "Customer photos.",
            CreatedBy = "maria",
            CreatedAt = 1_800_000_000_000,
        };

        Assert.Equal(new Expectation(SiteFileSource.Disk, "files/uploads", true, "bbbb"), FileIntegrityMapper.ToExpectation(row));
        Assert.Equal(new SiteFileExpectationInfo(7, SiteFileSource.Disk, "files/uploads", true, "Customer photos.", "maria", 1_800_000_000_000), FileIntegrityMapper.ToInfo(row));
    }

    [Fact]
    public void A_marked_path_becomes_a_row_with_what_the_request_does_not_hold()
    {
        var row = FileIntegrityMapper.ToRecord(new SiteFileExpectItem(SiteFileSource.Container, "/tmp/x.sh"), "shop", null, "Our cron.", "maria", 1_800_000_000_000);

        Assert.Equal(
            (0L, "shop", SiteFileSource.Container, "/tmp/x.sh", false, (string?)null, "Our cron.", "maria", 1_800_000_000_000L),
            (row.Id, row.SiteId, row.Source, row.Path, row.Folder, row.Sha256, row.Reason, row.CreatedBy, row.CreatedAt));
    }
}
