using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.SystemTests.Nginx;

public sealed class DebianNginxUploadScriptsTests(DebianNginxFixture fixture) : NginxUploadScriptsSystemTests(fixture), IClassFixture<DebianNginxFixture>;

public sealed class RockyNginxUploadScriptsTests(RockyNginxFixture fixture) : NginxUploadScriptsSystemTests(fixture), IClassFixture<RockyNginxFixture>;

/// <summary>
/// T030 against real nginx.org nginx: with BlockUploadScripts on, a script under an upload folder
/// gets 403 even when the site's snippet has a PHP-style location of its own, while images, PDFs and
/// scripts outside the upload folders are served as before; nginx -t takes the release.
/// </summary>
public abstract class NginxUploadScriptsSystemTests(NginxHarnessFixture fixture)
{
    private const string Domain = "uploads.test";

    /// <summary>A PHP-style location, the kind a PHP site has, written by the Owner in the server snippet.</summary>
    private const string PhpLocation = "location ~ \\.php$ {\n    return 418;\n}\n";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static string[] Http(string path) => ["-o", "/dev/null", "-w", "%{http_code}", "--resolve", $"{Domain}:80:127.0.0.1", $"http://{Domain}{path}"];

    [Fact]
    public async Task With_the_switch_on_scripts_in_upload_folders_get_403_and_images_and_pdfs_are_served()
    {
        DockerCli.RequireAvailable();
        var core = NginxApplySystemTests.Connect(await fixture.GetAsync());
        var site = NginxApplySystemTests.Site("uploads-app", Domain) with { BasicAuth = null, BlockUploadScripts = true, ServerSnippet = PhpLocation };

        var applied = await core.ApplyAsync(new NginxConfiguration([site], []));

        Assert.True(applied.Applied, string.Join("\n", applied.Problems) + applied.Error);
        var test = await core.Harness.ShellAsync("nginx -t 2>&1", Cancel);
        Assert.Equal(0, test.ExitCode);
        Assert.Equal("403", await StatusAsync(core, "/uploads/shell.php"));
        Assert.Equal("403", await StatusAsync(core, "/wp-content/uploads/2026/12/x.php"));
        Assert.Equal("403", await StatusAsync(core, "/uploads/x.phtml/info"));
        Assert.Equal("200", await StatusAsync(core, "/uploads/photo.jpg"));
        Assert.Equal("200", await StatusAsync(core, "/uploads/report.pdf"));
        Assert.Equal("418", await StatusAsync(core, "/index.php"));
    }

    [Fact]
    public async Task With_the_switch_off_the_sites_own_php_location_answers_in_upload_folders_too()
    {
        DockerCli.RequireAvailable();
        var core = NginxApplySystemTests.Connect(await fixture.GetAsync());
        var site = NginxApplySystemTests.Site("uploads-app", Domain) with { BasicAuth = null, ServerSnippet = PhpLocation };

        var applied = await core.ApplyAsync(new NginxConfiguration([site], []));

        Assert.True(applied.Applied, string.Join("\n", applied.Problems) + applied.Error);
        Assert.Equal("418", await StatusAsync(core, "/uploads/shell.php"));
        Assert.Equal("200", await StatusAsync(core, "/uploads/photo.jpg"));
    }

    private static async Task<string> StatusAsync(NginxApplySystemTests.Core core, string path) =>
        (await core.Harness.CurlRawAsync(Cancel, Http(path))).Output.Trim();
}
