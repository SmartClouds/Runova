using Runova.ServerCore.Contracts;
using Runova.ServerCore.FileIntegrity;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// What a check leaves out: the folders Docker lists because something inside changed, container
/// noise (temp, run, log and cache folders, pid and socket files) and what someone marked as
/// expected. A new script is never left out by a folder or by the noise list.
/// </summary>
public sealed class ChangeFilterTests
{
    private static ContainerChange Change(string path, SiteFileChangeKind kind = SiteFileChangeKind.Added) => new(path, kind);

    [Fact]
    public void Drops_the_folders_docker_lists_above_a_change()
    {
        var files = ChangeFilter.Files([
            Change("/var", SiteFileChangeKind.Changed),
            Change("/var/www", SiteFileChangeKind.Changed),
            Change("/var/www/html", SiteFileChangeKind.Changed),
            Change("/var/www/html/shell.php"),
            Change("/etc/passwd", SiteFileChangeKind.Changed),
            Change("/opt/gone", SiteFileChangeKind.Deleted),
        ]);

        Assert.Equal(["/etc/passwd", "/opt/gone", "/var/www/html/shell.php"], files.Select(change => change.Path).Order(StringComparer.Ordinal));
    }

    [Fact]
    public void A_folder_name_that_only_starts_like_another_stays()
    {
        var files = ChangeFilter.Files([Change("/srv/app"), Change("/srv/app2/x.txt")]);

        Assert.Equal(["/srv/app", "/srv/app2/x.txt"], files.Select(change => change.Path).Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData("/tmp/sess_123")]
    [InlineData("/tmp")]
    [InlineData("/var/tmp/cache.bin")]
    [InlineData("/run/nginx.pid")]
    [InlineData("/var/run/docker.sock")]
    [InlineData("/var/log/nginx/access.log")]
    [InlineData("/var/cache/apt/pkgcache.bin")]
    [InlineData("/root/.cache/pip/http/x")]
    [InlineData("/home/app/.cache/thing")]
    [InlineData("/var/www/html/app.pid")]
    [InlineData("/srv/php-fpm.sock")]
    [InlineData("/proc/1/status")]
    [InlineData("/dev/shm/x")]
    public void Container_noise_is_dropped(string path)
    {
        Assert.True(ChangeFilter.IsNoise(path));
    }

    [Theory]
    [InlineData("/tmpfiles/x")]
    [InlineData("/var/www/tmp/upload.txt")]
    [InlineData("/var/logs/x")]
    [InlineData("/etc/passwd")]
    [InlineData("/var/www/html/index.php")]
    [InlineData("/home/app/cache/x")]
    public void Other_container_paths_are_not_noise(string path)
    {
        Assert.False(ChangeFilter.IsNoise(path));
    }

    [Fact]
    public void A_new_script_in_the_noise_is_still_reported()
    {
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Container, "/tmp/x.sh", script: true, sha: null, []));
        Assert.True(ChangeFilter.Hidden(SiteFileSource.Container, "/tmp/x.txt", script: false, sha: null, []));
    }

    [Fact]
    public void An_expected_folder_hides_changes_but_not_scripts()
    {
        Expectation[] expected = [new(SiteFileSource.Container, "/var/www/html/wp-content/uploads", Folder: true, Sha256: null)];

        Assert.True(ChangeFilter.Hidden(SiteFileSource.Container, "/var/www/html/wp-content/uploads/2026/photo.jpg", false, null, expected));
        Assert.True(ChangeFilter.Hidden(SiteFileSource.Container, "/var/www/html/wp-content/uploads", false, null, expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Container, "/var/www/html/wp-content/uploads/2026/cache.php", true, null, expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Container, "/var/www/html/wp-content/uploads-old/photo.jpg", false, null, expected));
    }

    [Fact]
    public void The_root_folder_as_expected_hides_every_change_but_scripts()
    {
        Expectation[] expected = [new(SiteFileSource.Container, "/", Folder: true, Sha256: null)];

        Assert.True(ChangeFilter.Hidden(SiteFileSource.Container, "/etc/hosts", false, null, expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Container, "/etc/cron.d/x.sh", true, null, expected));
    }

    [Fact]
    public void An_exact_expected_path_hides_even_a_script()
    {
        Expectation[] expected = [new(SiteFileSource.Container, "/usr/local/bin/entry.sh", Folder: false, Sha256: null)];

        Assert.True(ChangeFilter.Hidden(SiteFileSource.Container, "/usr/local/bin/entry.sh", true, null, expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Container, "/usr/local/bin/entry.sh.bak.sh", true, null, expected));
    }

    [Fact]
    public void An_expected_disk_file_comes_back_when_its_content_changes_again()
    {
        Expectation[] expected = [new(SiteFileSource.Disk, "files/config.php", Folder: false, Sha256: "aaaa")];

        Assert.True(ChangeFilter.Hidden(SiteFileSource.Disk, "files/config.php", true, "aaaa", expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Disk, "files/config.php", true, "bbbb", expected));
    }

    [Fact]
    public void An_expected_deleted_disk_file_stays_hidden_while_it_is_gone()
    {
        Expectation[] expected = [new(SiteFileSource.Disk, "files/old.txt", Folder: false, Sha256: null)];

        Assert.True(ChangeFilter.Hidden(SiteFileSource.Disk, "files/old.txt", false, null, expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Disk, "files/old.txt", false, "cccc", expected));
    }

    [Fact]
    public void Expectations_count_only_for_their_own_source()
    {
        Expectation[] expected = [new(SiteFileSource.Disk, "/tmp/x.txt", Folder: false, Sha256: null), new(SiteFileSource.Disk, "/etc", Folder: true, Sha256: null)];

        Assert.False(ChangeFilter.Hidden(SiteFileSource.Container, "/etc/hosts", false, null, expected));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Disk, "files/etc/hosts", false, null, expected));
    }

    [Fact]
    public void Disk_paths_are_never_container_noise()
    {
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Disk, "tmp/x.txt", false, "aaaa", []));
        Assert.False(ChangeFilter.Hidden(SiteFileSource.Disk, "files/app.pid", false, "aaaa", []));
    }
}
