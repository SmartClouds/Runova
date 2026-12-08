using System.Security.Cryptography;
using System.Text;
using Runova.ServerCore.FileIntegrity;
using Runova.ServerCore.Stacks;
using Runova.ServerCore.Tests.MalwareScan;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// The walk of a release folder: every file with its size, SHA-256, mode and time, links recorded
/// with their target and never followed, the core's own files left out, and on a later scan only
/// files whose size or time moved are read again.
/// </summary>
public sealed class DiskScannerTests : IDisposable
{
    private static readonly DateTime _deployed = new(2026, 12, 1, 10, 0, 0, DateTimeKind.Utc);

    private readonly string _root = TestFolders.Create("disk-scan");
    private readonly string _outside = TestFolders.Create("disk-scan-outside");

    public DiskScannerTests()
    {
        Write(StackOperations.ComposeFileName, "services: {}\n");
        Write(StackOperations.EnvFileName, "A=1\n");
        Write(LoopbackOverride.FileName, "# core\n");
        Write(StackOperations.ReleaseDownloadFileName, "partial");
        Write("files/index.php", "<?php echo 'hi';");
        Write("files/assets/app.css", "body{}");
        Write("files/café/文件.txt", "unicode");
        Write("files/empty.txt", string.Empty);
        Directory.CreateDirectory(Path.Combine(_root, "files", "empty-folder"));
        Directory.CreateDirectory(_outside);
        File.WriteAllText(Path.Combine(_outside, "secret.txt"), "secret");
    }

    public void Dispose()
    {
        TestFolders.Delete(_root);
        TestFolders.Delete(_outside);
    }

    private void Write(string path, string content)
    {
        var full = Path.Combine(_root, path.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllText(full, content);
        File.SetLastWriteTimeUtc(full, _deployed);
    }

    private static string Sha(string content) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(content)));

    private static ScanResult Scan(string root, IReadOnlyDictionary<string, ManifestEntry>? known = null) =>
        DiskScanner.Scan(root, known, progress: null, TestContext.Current.CancellationToken);

    [Fact]
    public void The_manifest_rows_match_the_release_folder()
    {
        var result = Scan(_root);

        Assert.Equal(
            [".env", "compose.yaml", "files/assets/app.css", "files/café/文件.txt", "files/empty.txt", "files/index.php"],
            result.Entries.Select(entry => entry.Path));
        var index = result.Entries.Single(entry => entry.Path == "files/index.php");
        Assert.Equal(ManifestEntryKind.File, index.Kind);
        Assert.Equal(Sha("<?php echo 'hi';"), index.Sha256);
        Assert.Equal(16, index.Size);
        Assert.Equal(new DateTimeOffset(_deployed).ToUnixTimeMilliseconds(), index.MtimeMs);
        Assert.Equal(Sha(string.Empty), result.Entries.Single(entry => entry.Path == "files/empty.txt").Sha256);
        Assert.Equal(6, result.Hashed);
        Assert.Equal(result.Entries.Sum(entry => entry.Size), result.Bytes);
    }

    [Fact]
    public void Records_the_mode_where_the_platform_has_one()
    {
        var index = Scan(_root).Entries.Single(entry => entry.Path == "files/index.php");

        if (OperatingSystem.IsWindows())
        {
            Assert.Null(index.Mode);
        }
        else
        {
            Assert.Equal((int)File.GetUnixFileMode(Path.Combine(_root, "files", "index.php")), index.Mode);
        }
    }

    [Fact]
    public void Records_a_link_with_its_target_and_never_follows_it()
    {
        Assert.SkipUnless(SiteFilePathsTests.TryLink(Path.Combine(_root, "files", "escape"), _outside, folder: true), "This machine cannot make links.");
        Assert.SkipUnless(SiteFilePathsTests.TryLink(Path.Combine(_root, "files", "secret"), Path.Combine(_outside, "secret.txt"), folder: false), "This machine cannot make links.");

        var result = Scan(_root);

        var escape = result.Entries.Single(entry => entry.Path == "files/escape");
        Assert.Equal(ManifestEntryKind.Link, escape.Kind);
        Assert.Equal(_outside, escape.LinkTarget);
        Assert.Null(escape.Sha256);
        Assert.Equal(ManifestEntryKind.Link, result.Entries.Single(entry => entry.Path == "files/secret").Kind);
        Assert.DoesNotContain(result.Entries, entry => entry.Path.StartsWith("files/escape/", StringComparison.Ordinal));
        Assert.Equal(6, result.Hashed);
    }

    [Fact]
    public void A_later_scan_hashes_only_files_whose_size_or_time_moved()
    {
        var release = Scan(_root).Entries.ToDictionary(entry => entry.Path, StringComparer.Ordinal);
        // Same size, new time.
        Write("files/index.php", "<?php echo 'yo';");
        File.SetLastWriteTimeUtc(Path.Combine(_root, "files", "index.php"), _deployed.AddMinutes(5));
        // New size, same time.
        Write("files/assets/app.css", "body{color:red}");
        // A new file.
        Write("files/uploads/x.php", MalwareSamples.CommandShell);

        var now = Scan(_root, release);

        Assert.Equal(3, now.Hashed);
        Assert.Equal(Sha("<?php echo 'yo';"), now.Entries.Single(entry => entry.Path == "files/index.php").Sha256);
        Assert.Equal(release["compose.yaml"].Sha256, now.Entries.Single(entry => entry.Path == "compose.yaml").Sha256);
    }

    [Fact]
    public void Content_changed_with_its_size_and_time_kept_is_not_read_again()
    {
        var release = Scan(_root).Entries.ToDictionary(entry => entry.Path, StringComparer.Ordinal);
        Write("files/index.php", "<?php echo 'yo';");

        var now = Scan(_root, release);

        Assert.Equal(0, now.Hashed);
        Assert.Equal(release["files/index.php"].Sha256, now.Entries.Single(entry => entry.Path == "files/index.php").Sha256);
    }

    [Fact]
    public void Leaves_out_the_cores_own_files_only_at_the_top()
    {
        Write("files/" + LoopbackOverride.FileName, "# the app's own");

        var paths = Scan(_root).Entries.Select(entry => entry.Path).ToList();

        Assert.DoesNotContain(LoopbackOverride.FileName, paths);
        Assert.DoesNotContain(StackOperations.ReleaseDownloadFileName, paths);
        Assert.Contains("files/" + LoopbackOverride.FileName, paths);
    }

    [Fact]
    public void Reports_progress_as_it_goes()
    {
        var seen = new List<int>();

        DiskScanner.Scan(_root, null, seen.Add, TestContext.Current.CancellationToken);

        Assert.Equal(6, seen[^1]);
    }

    [Fact]
    public void Stops_past_the_entry_cap()
    {
        var error = Assert.Throws<FileCheckException>(() => DiskScanner.Scan(_root, null, null, TestContext.Current.CancellationToken, maxEntries: 3));

        Assert.Contains("more than 3 files", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_missing_folder_is_refused()
    {
        Assert.Throws<FileCheckException>(() => Scan(Path.Combine(_root, "nope")));
    }

    [Fact]
    public void A_manifest_survives_the_round_trip_compressed()
    {
        var entries = Scan(_root).Entries;

        var data = ManifestCodec.Write(entries);

        Assert.Equal(entries, ManifestCodec.Read(data));
        Assert.Equal(new byte[] { 0x1F, 0x8B }, data[..2]);
    }
}
