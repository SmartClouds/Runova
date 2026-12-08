using Runova.ServerCore.FileIntegrity;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// A disk path from the app is relative to the release folder and is resolved one name at a time
/// without following a link, so nothing outside the folder can be read, through a name or a link.
/// </summary>
public sealed class SiteFilePathsTests : IDisposable
{
    private readonly string _root = TestFolders.Create("site-paths");
    private readonly string _outside = TestFolders.Create("site-paths-outside");

    public SiteFilePathsTests()
    {
        Directory.CreateDirectory(Path.Combine(_root, "files", "uploads"));
        System.IO.File.WriteAllText(Path.Combine(_root, "files", "index.php"), "<?php echo 1;");
        System.IO.File.WriteAllText(Path.Combine(_root, "files", "uploads", "caf\u00e9.txt"), "x");
        Directory.CreateDirectory(_outside);
        System.IO.File.WriteAllText(Path.Combine(_outside, "secret.txt"), "secret");
    }

    public void Dispose()
    {
        TestFolders.Delete(_root);
        TestFolders.Delete(_outside);
    }

    [Theory]
    [InlineData("files/index.php", "files/index.php")]
    [InlineData("compose.yaml", "compose.yaml")]
    [InlineData("files/uploads/caf\u00e9.txt", "files/uploads/caf\u00e9.txt")]
    [InlineData("files/...", "files/...")]
    [InlineData("files/a b.txt", "files/a b.txt")]
    public void Takes_a_relative_path(string path, string expected)
    {
        Assert.True(SiteFilePaths.TryParse(path, out var parsed));
        Assert.Equal(expected, parsed);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("/etc/passwd")]
    [InlineData("../outside.txt")]
    [InlineData("files/../../etc/passwd")]
    [InlineData("files/./index.php")]
    [InlineData("files//index.php")]
    [InlineData("files/")]
    [InlineData("..")]
    [InlineData(".")]
    [InlineData("files\\..\\..\\etc\\passwd")]
    [InlineData("C:\\Windows\\win.ini")]
    [InlineData("C:/Windows/win.ini")]
    [InlineData("files/index.php\0.txt")]
    [InlineData("files/a\nb")]
    public void Refuses_a_path_that_could_leave_the_folder(string? path)
    {
        Assert.False(SiteFilePaths.TryParse(path, out _));
    }

    [Fact]
    public void Refuses_an_overlong_path()
    {
        Assert.False(SiteFilePaths.TryParse("files/" + new string('a', SiteFilePaths.MaxLength), out _));
    }

    [Fact]
    public void Resolves_a_file_inside_the_folder()
    {
        Assert.Equal(Path.Combine(_root, "files", "index.php"), SiteFilePaths.ResolveFile(_root, "files/index.php"));
        Assert.Equal(Path.Combine(_root, "files", "uploads", "caf\u00e9.txt"), SiteFilePaths.ResolveFile(_root, "files/uploads/caf\u00e9.txt"));
    }

    [Theory]
    [InlineData("files/missing.php")]
    [InlineData("files/uploads")]
    [InlineData("files")]
    [InlineData("../" + "secret.txt")]
    [InlineData("/etc/passwd")]
    public void Refuses_what_is_not_a_file_inside(string path)
    {
        Assert.Null(SiteFilePaths.ResolveFile(_root, path));
    }

    [Fact]
    public void Never_follows_a_link_to_a_file_outside()
    {
        var link = Path.Combine(_root, "files", "leak.txt");
        Assert.SkipUnless(TryLink(link, Path.Combine(_outside, "secret.txt"), folder: false), "This machine cannot make links.");

        Assert.Null(SiteFilePaths.ResolveFile(_root, "files/leak.txt"));
    }

    [Fact]
    public void Never_follows_a_link_to_a_folder_outside()
    {
        var link = Path.Combine(_root, "files", "escape");
        Assert.SkipUnless(TryLink(link, _outside, folder: true), "This machine cannot make links.");

        Assert.Null(SiteFilePaths.ResolveFile(_root, "files/escape/secret.txt"));
    }

    [Fact]
    public void Never_follows_a_link_even_inside()
    {
        var link = Path.Combine(_root, "files", "same.php");
        Assert.SkipUnless(TryLink(link, Path.Combine(_root, "files", "index.php"), folder: false), "This machine cannot make links.");

        Assert.Null(SiteFilePaths.ResolveFile(_root, "files/same.php"));
    }

    [Fact]
    public void Refuses_a_root_that_is_a_link()
    {
        var linked = _root + "-link";
        Assert.SkipUnless(TryLink(linked, _root, folder: true), "This machine cannot make links.");
        try
        {
            Assert.Null(SiteFilePaths.ResolveFile(linked, "files/index.php"));
        }
        finally
        {
            Directory.Delete(linked);
        }
    }

    internal static bool TryLink(string link, string target, bool folder)
    {
        try
        {
            if (folder)
            {
                Directory.CreateSymbolicLink(link, target);
            }
            else
            {
                System.IO.File.CreateSymbolicLink(link, target);
            }

            return true;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or PlatformNotSupportedException)
        {
            return false;
        }
    }
}
