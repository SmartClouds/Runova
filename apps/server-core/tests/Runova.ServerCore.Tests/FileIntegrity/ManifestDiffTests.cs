using Runova.ServerCore.Contracts;
using Runova.ServerCore.FileIntegrity;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// Two manifests compared by path, ordinally: names are data, never cleaned up into another path,
/// and the same content under a new name is a rename only when the pairing is unambiguous.
/// </summary>
public sealed class ManifestDiffTests
{
    private const string HashA = "aaaa";
    private const string HashB = "bbbb";
    private const string HashC = "cccc";

    private static ManifestEntry File(string path, string sha, long size = 10, int? mode = 0x1A4) =>
        new(path, ManifestEntryKind.File, size, sha, mode, 1_000);

    private static ManifestEntry Link(string path, string target) =>
        new(path, ManifestEntryKind.Link, 0, null, null, 1_000, target);

    [Fact]
    public void Same_manifests_have_no_changes()
    {
        ManifestEntry[] release = [File("files/index.php", HashA), File("compose.yaml", HashB)];

        Assert.Empty(ManifestDiff.Compare(release, release));
    }

    [Fact]
    public void Reports_an_added_file()
    {
        var diff = ManifestDiff.Compare([File("files/index.php", HashA)], [File("files/index.php", HashA), File("files/shell.php", HashB)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Added, change.Kind);
        Assert.Equal("files/shell.php", change.Path);
        Assert.Equal(HashB, change.After!.Sha256);
    }

    [Fact]
    public void Reports_a_changed_file()
    {
        var diff = ManifestDiff.Compare([File("files/index.php", HashA)], [File("files/index.php", HashB, size: 12)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Changed, change.Kind);
        Assert.Equal(HashA, change.Before!.Sha256);
        Assert.Equal(HashB, change.After!.Sha256);
    }

    [Fact]
    public void Reports_a_deleted_file()
    {
        var diff = ManifestDiff.Compare([File("files/index.php", HashA), File("files/robots.txt", HashB)], [File("files/index.php", HashA)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Deleted, change.Kind);
        Assert.Equal("files/robots.txt", change.Path);
    }

    [Fact]
    public void Same_content_under_a_new_name_is_a_rename()
    {
        var diff = ManifestDiff.Compare([File("files/old.php", HashA)], [File("files/uploads/new.php", HashA)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Renamed, change.Kind);
        Assert.Equal("files/uploads/new.php", change.Path);
        Assert.Equal("files/old.php", change.OldPath);
    }

    [Fact]
    public void Ambiguous_renames_stay_added_and_deleted()
    {
        var diff = ManifestDiff.Compare(
            [File("files/a.txt", HashA), File("files/b.txt", HashA)],
            [File("files/c.txt", HashA), File("files/d.txt", HashA)]);

        Assert.Equal(
            [(SiteFileChangeKind.Deleted, "files/a.txt"), (SiteFileChangeKind.Deleted, "files/b.txt"), (SiteFileChangeKind.Added, "files/c.txt"), (SiteFileChangeKind.Added, "files/d.txt")],
            diff.Select(change => (change.Kind, change.Path)).OrderBy(pair => pair.Path, StringComparer.Ordinal));
    }

    [Fact]
    public void Empty_files_are_never_paired_as_renames()
    {
        var diff = ManifestDiff.Compare([File("files/a.log", HashC, size: 0)], [File("files/b.log", HashC, size: 0)]);

        Assert.Equal([SiteFileChangeKind.Added, SiteFileChangeKind.Deleted], diff.Select(change => change.Kind).Order());
    }

    [Fact]
    public void Reports_a_mode_change_alone()
    {
        var diff = ManifestDiff.Compare([File("files/run.sh", HashA, mode: 0x1A4)], [File("files/run.sh", HashA, mode: 0x1ED)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.ModeChanged, change.Kind);
        Assert.Equal(0x1A4, change.Before!.Mode);
        Assert.Equal(0x1ED, change.After!.Mode);
    }

    [Fact]
    public void An_unknown_mode_is_not_a_change()
    {
        Assert.Empty(ManifestDiff.Compare([File("files/run.sh", HashA, mode: null)], [File("files/run.sh", HashA, mode: 0x1ED)]));
    }

    [Fact]
    public void A_file_that_became_a_link_is_changed()
    {
        var diff = ManifestDiff.Compare([File("files/config.php", HashA)], [Link("files/config.php", "/etc/passwd")]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Changed, change.Kind);
        Assert.Equal("/etc/passwd", change.After!.LinkTarget);
    }

    [Fact]
    public void A_link_pointed_elsewhere_is_changed()
    {
        var diff = ManifestDiff.Compare([Link("files/current", "releases/1")], [Link("files/current", "../../../../etc")]);

        Assert.Equal(SiteFileChangeKind.Changed, Assert.Single(diff).Kind);
    }

    [Theory]
    [InlineData("files/current", "releases/1", false)]
    [InlineData("files/current", "../compose.yaml", false)]
    [InlineData("files/a/b", "../../files/x", false)]
    [InlineData("files/current", "../../escape", true)]
    [InlineData("files/a/b", "../../../../etc/passwd", true)]
    [InlineData("files/x", "/etc/passwd", true)]
    [InlineData("files/x", "/", true)]
    [InlineData("files/x", "a/../../..", true)]
    [InlineData("files/x", "./././..", false)]
    [InlineData("files/x", "", true)]
    [InlineData("top", "..", true)]
    [InlineData("files/x", "C:\\Windows", true)]
    [InlineData("files/x", "c:/x", true)]
    [InlineData("files/x", "\\\\server\\share", true)]
    [InlineData("files/x", "a:b", false)]
    public void Knows_whether_a_link_leaves_the_release_folder(string path, string target, bool outside)
    {
        Assert.Equal(outside, ManifestDiff.LeavesRoot(path, target));
    }

    [Fact]
    public void A_link_pointing_outside_is_reported_when_added()
    {
        var diff = ManifestDiff.Compare([], [Link("files/uploads/x", "/etc/shadow")]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Added, change.Kind);
        Assert.True(ManifestDiff.LeavesRoot(change.Path, change.After!.LinkTarget!));
    }

    [Theory]
    [InlineData("files/../compose.yaml")]
    [InlineData("files/..\\..\\etc\\passwd")]
    [InlineData("files/%2e%2e/secret")]
    [InlineData("files/...")]
    [InlineData("files/ shell.php")]
    [InlineData("files/a\nb.php")]
    public void Traversal_looking_names_are_kept_as_written(string hostile)
    {
        ManifestEntry[] release = [File("compose.yaml", HashA), File("files/index.php", HashB)];
        var diff = ManifestDiff.Compare(release, [.. release, File(hostile, HashC)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Added, change.Kind);
        Assert.Equal(hostile, change.Path);
    }

    [Fact]
    public void Unicode_names_compare_ordinally()
    {
        const string composed = "files/caf\u00e9.php";
        const string decomposed = "files/cafe\u0301.php";

        var diff = ManifestDiff.Compare([File(composed, HashA), File("files/\u6587\u4ef6.txt", HashB)], [File(decomposed, HashA), File("files/\u6587\u4ef6.txt", HashB)]);

        var change = Assert.Single(diff);
        Assert.Equal(SiteFileChangeKind.Renamed, change.Kind);
        Assert.Equal(decomposed, change.Path);
        Assert.Equal(composed, change.OldPath);
    }

    [Fact]
    public void Changes_come_sorted_by_path()
    {
        var diff = ManifestDiff.Compare([File("files/z.txt", HashA)], [File("files/b.txt", HashB), File("files/a.txt", HashC)]);

        Assert.Equal(["files/a.txt", "files/b.txt", "files/z.txt"], diff.Select(change => change.Path));
    }
}
