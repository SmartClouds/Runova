using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.FileIntegrity;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.MalwareScan;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// The Files card's hub calls (T032): who may do what, the audit trail with the reason, and the
/// preview's limits. No path outside the release folder is read, no link is followed, and only a
/// path the last check listed can be shown at all.
/// </summary>
public sealed class HubSiteFilesTests
{
    private static CancellationToken Cancel => FileCheckKit.Cancel;

    private static async Task<SiteFilesInfo> CheckAsync(FileCheckKit kit)
    {
        var job = await kit.Stacks.Hub.InvokeAsync<JobInfo>(nameof(ICoreHub.CheckSiteFiles), FileCheckKit.SiteId, Cancel);
        var (finished, _) = await kit.Stacks.RunAsync(job);
        Assert.Equal(JobState.Succeeded, finished.State);
        return await kit.Stacks.Hub.InvokeAsync<SiteFilesInfo>(nameof(ICoreHub.GetSiteFiles), FileCheckKit.SiteId, Cancel);
    }

    private static Task<SiteFilePreview> PreviewAsync(FileCheckKit kit, string path, SiteFileSource source = SiteFileSource.Disk, string? container = null) =>
        kit.Stacks.Hub.InvokeAsync<SiteFilePreview>(nameof(ICoreHub.PreviewSiteFile), new SiteFilePreviewRequest(FileCheckKit.SiteId, source, path, container), Cancel);

    private static Task<ExpectSiteFilesResult> ExpectAsync(FileCheckKit kit, string reason, params SiteFileExpectItem[] items) =>
        kit.Stacks.Hub.InvokeAsync<ExpectSiteFilesResult>(nameof(ICoreHub.ExpectSiteFiles), new ExpectSiteFilesRequest(FileCheckKit.SiteId, items, reason), Cancel);

    [Fact]
    public async Task A_viewer_reads_but_cannot_check_read_a_file_or_mark_one()
    {
        // An Admin deploys the app; then the same person is only a Viewer and signs in again.
        await using var kit = await FileCheckKit.CreateAsync();
        await using (var scope = kit.Services.CreateAsyncScope())
        {
            var users = scope.ServiceProvider.GetRequiredService<UserManager<CoreUser>>();
            var maria = (await users.FindByNameAsync("maria"))!;
            await users.RemoveFromRoleAsync(maria, CoreRoles.Admin);
            await users.AddToRoleAsync(maria, CoreRoles.Viewer);
        }

        await using var hub = kit.Stacks.Harness.Hub((await kit.Stacks.Harness.SignInAsync()).AccessToken);
        await hub.StartAsync(Cancel);
        Task<SiteFilePreview> PreviewAsync(FileCheckKit _, string path) =>
            hub.InvokeAsync<SiteFilePreview>(nameof(ICoreHub.PreviewSiteFile), new SiteFilePreviewRequest(FileCheckKit.SiteId, SiteFileSource.Disk, path), Cancel);
        Task<ExpectSiteFilesResult> ExpectAsync(FileCheckKit _, string reason, SiteFileExpectItem item) =>
            hub.InvokeAsync<ExpectSiteFilesResult>(nameof(ICoreHub.ExpectSiteFiles), new ExpectSiteFilesRequest(FileCheckKit.SiteId, [item], reason), Cancel);

        var status = await hub.InvokeAsync<SiteFilesInfo>(nameof(ICoreHub.GetSiteFiles), FileCheckKit.SiteId, Cancel);

        Assert.Equal(SiteFilesCoverage.ReleaseAndContainers, status.Coverage);
        Assert.Contains("unauthorized", (await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<JobInfo>(nameof(ICoreHub.CheckSiteFiles), FileCheckKit.SiteId, Cancel))).Message, StringComparison.OrdinalIgnoreCase);
        await Assert.ThrowsAsync<HubException>(() => PreviewAsync(kit, "files/index.php"));
        await Assert.ThrowsAsync<HubException>(() => ExpectAsync(kit, "fine", new SiteFileExpectItem(SiteFileSource.Disk, "files/x")));
        await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SiteFilesInfo>(nameof(ICoreHub.RemoveSiteFileExpectation), FileCheckKit.SiteId, 1L, Cancel));
    }

    [Fact]
    public async Task An_operator_checks_but_cannot_read_a_file()
    {
        await using var kit = await FileCheckKit.CreateAsync(CoreRoles.Operator);
        kit.Plant("files/uploads/x.php", "<?php");

        var status = await CheckAsync(kit);

        Assert.Equal("files/uploads/x.php", Assert.Single(status.Changes).Path);
        await Assert.ThrowsAsync<HubException>(() => PreviewAsync(kit, "files/uploads/x.php"));
    }

    [Theory]
    [InlineData("nope")]
    [InlineData("../shop")]
    [InlineData("Shop; DROP TABLE Sites; --")]
    [InlineData("")]
    public async Task An_unknown_or_malformed_site_is_refused(string siteId)
    {
        await using var kit = await FileCheckKit.CreateAsync();

        var refused = await Assert.ThrowsAsync<HubException>(() => kit.Stacks.Hub.InvokeAsync<SiteFilesInfo>(nameof(ICoreHub.GetSiteFiles), siteId, Cancel));

        Assert.Contains("no such website", refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_changed_file_previews_with_the_release_copy_and_is_audited()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/index.php", MalwareSamples.EvalShell);
        await CheckAsync(kit);

        var preview = await PreviewAsync(kit, "files/index.php");

        Assert.Equal(MalwareSamples.EvalShell, preview.Text);
        Assert.Equal(FileCheckKit.Index, preview.Original);
        Assert.True(preview.OriginalKept);
        Assert.False(preview.Binary);
        Assert.False(preview.Truncated);
        Assert.Contains(await kit.Stacks.AuditAsync(), entry => entry.Action == "files.preview" && entry.Result == "success" && entry.Target == FileCheckKit.SiteId && entry.Parameters!.Contains("files/index.php", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Markup_comes_back_as_text_for_the_app_to_escape()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/uploads/x.html", "<script>alert(1)</script><img src=x onerror=alert(2)>");
        await CheckAsync(kit);

        Assert.Equal("<script>alert(1)</script><img src=x onerror=alert(2)>", (await PreviewAsync(kit, "files/uploads/x.html")).Text);
    }

    [Fact]
    public async Task A_large_file_is_cut_at_the_cap()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/uploads/big.txt", new string('a', SiteFiles.PreviewBytes * 2));
        await CheckAsync(kit);

        var preview = await PreviewAsync(kit, "files/uploads/big.txt");

        Assert.True(preview.Truncated);
        Assert.Equal(SiteFiles.PreviewBytes, preview.Text!.Length);
        Assert.Equal(SiteFiles.PreviewBytes * 2, preview.Size);
    }

    [Fact]
    public async Task A_binary_file_shows_no_text()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        File.WriteAllBytes(Path.Combine(kit.ReleaseFolder, "files", "kworker"), [0x7F, (byte)'E', (byte)'L', (byte)'F', 0, 0, 1, 2]);
        await CheckAsync(kit);

        var preview = await PreviewAsync(kit, "files/kworker");

        Assert.True(preview.Binary);
        Assert.Null(preview.Text);
    }

    [Theory]
    [InlineData("files/index.php")]
    [InlineData("files/../../../../etc/passwd")]
    [InlineData("../compose.yaml")]
    [InlineData("/etc/passwd")]
    [InlineData("files/uploads/x.php/../../index.php")]
    [InlineData("files\\..\\compose.yaml")]
    public async Task Only_a_path_the_check_listed_can_be_read(string path)
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/uploads/x.php", "<?php");
        await CheckAsync(kit);

        var refused = await Assert.ThrowsAsync<HubException>(() => PreviewAsync(kit, path));

        Assert.Contains("not in the website's changes", refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_env_file_is_never_shown()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant(".env", "DB_PASSWORD=stolen\n");
        await CheckAsync(kit);

        var preview = await PreviewAsync(kit, ".env");

        Assert.Null(preview.Text);
        Assert.Null(preview.Original);
        Assert.Contains("secrets", preview.Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_planted_link_is_never_followed_to_read_what_it_points_at()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        var outside = TestFolders.Create("preview-outside");
        Directory.CreateDirectory(outside);
        File.WriteAllText(Path.Combine(outside, "secret.txt"), "top secret");
        try
        {
            Assert.SkipUnless(SiteFilePathsTests.TryLink(Path.Combine(kit.ReleaseFolder, "files", "leak.txt"), Path.Combine(outside, "secret.txt"), folder: false), "This machine cannot make links.");
            await CheckAsync(kit);

            var preview = await PreviewAsync(kit, "files/leak.txt");

            Assert.Null(preview.Text);
            Assert.DoesNotContain("top secret", preview.Problem ?? string.Empty, StringComparison.Ordinal);
        }
        finally
        {
            TestFolders.Delete(outside);
        }
    }

    [Fact]
    public async Task A_link_swapped_in_after_the_check_is_not_followed()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/uploads/x.txt", "hello");
        await CheckAsync(kit);
        var outside = TestFolders.Create("preview-swap");
        Directory.CreateDirectory(outside);
        File.WriteAllText(Path.Combine(outside, "secret.txt"), "top secret");
        try
        {
            var planted = Path.Combine(kit.ReleaseFolder, "files", "uploads");
            Directory.Delete(planted, recursive: true);
            Assert.SkipUnless(SiteFilePathsTests.TryLink(planted, outside, folder: true), "This machine cannot make links.");
            File.Copy(Path.Combine(outside, "secret.txt"), Path.Combine(outside, "x.txt"));

            var preview = await PreviewAsync(kit, "files/uploads/x.txt");

            Assert.Null(preview.Text);
        }
        finally
        {
            TestFolders.Delete(outside);
        }
    }

    [Fact]
    public async Task A_container_file_previews_through_the_archive_api()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.PlantInContainer("/usr/share/nginx/html/x.php", "<?php system('id');");
        await CheckAsync(kit);

        var preview = await PreviewAsync(kit, "/usr/share/nginx/html/x.php", SiteFileSource.Container, FileCheckKit.Container);
        var wrongContainer = await Assert.ThrowsAsync<HubException>(() => PreviewAsync(kit, "/usr/share/nginx/html/x.php", SiteFileSource.Container, "other-web-1"));

        Assert.Equal("<?php system('id');", preview.Text);
        Assert.Null(preview.Original);
        Assert.Contains("not in the website's changes", wrongContainer.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Marking_files_as_expected_needs_a_reason_and_audits_it()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/uploads/a.jpg", "jpeg");
        kit.Plant("files/uploads/b.jpg", "jpeg2");
        await CheckAsync(kit);
        SiteFileExpectItem[] items = [new(SiteFileSource.Disk, "files/uploads/a.jpg"), new(SiteFileSource.Disk, "files/uploads/b.jpg")];

        var refused = await ExpectAsync(kit, "  ", items);
        var marked = await ExpectAsync(kit, "Customer photos.", items);

        Assert.Contains("Say why these files are expected.", refused.Problems);
        Assert.Null(refused.Files);
        Assert.Empty(marked.Problems);
        Assert.Empty(marked.Files!.Changes);
        Assert.Equal(["files/uploads/a.jpg", "files/uploads/b.jpg"], marked.Files.Expected.Select(e => e.Path));
        Assert.All(marked.Files.Expected, e => Assert.Equal("Customer photos.", e.Reason));
        var audit = await kit.Stacks.AuditAsync();
        Assert.Contains(audit, entry => entry.Action == "files.expect" && entry.Result == "denied");
        Assert.Contains(audit, entry => entry.Action == "files.expect" && entry.Result == "success" && entry.Parameters!.Contains("Customer photos.", StringComparison.Ordinal) && entry.Parameters.Contains("files/uploads/a.jpg", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData(SiteFileSource.Disk, "../outside")]
    [InlineData(SiteFileSource.Disk, "/etc")]
    [InlineData(SiteFileSource.Disk, "files//x")]
    [InlineData(SiteFileSource.Container, "var/www")]
    [InlineData(SiteFileSource.Container, "/var/www/../../etc")]
    [InlineData(SiteFileSource.Container, "/var/www/")]
    public async Task A_path_that_is_not_the_sites_is_refused_as_expected(SiteFileSource source, string path)
    {
        await using var kit = await FileCheckKit.CreateAsync();

        var result = await ExpectAsync(kit, "Because.", new SiteFileExpectItem(source, path, Folder: true));

        Assert.Contains(result.Problems, problem => problem.Contains("is not a path of this website", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_reason_on_many_lines_or_too_long_is_refused()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        var item = new SiteFileExpectItem(SiteFileSource.Disk, "files/x");

        Assert.NotEmpty((await ExpectAsync(kit, "one\ntwo", item)).Problems);
        Assert.NotEmpty((await ExpectAsync(kit, new string('a', 201), item)).Problems);
        Assert.Empty((await ExpectAsync(kit, "'; DROP TABLE FileExpectations; --", item)).Problems);
        var status = await kit.Stacks.Hub.InvokeAsync<SiteFilesInfo>(nameof(ICoreHub.GetSiteFiles), FileCheckKit.SiteId, Cancel);
        Assert.Equal("'; DROP TABLE FileExpectations; --", Assert.Single(status.Expected).Reason);
    }

    [Fact]
    public async Task Removing_an_expectation_shows_the_change_again()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        kit.Plant("files/uploads/a.jpg", "jpeg");
        await CheckAsync(kit);
        var marked = await ExpectAsync(kit, "Photos.", new SiteFileExpectItem(SiteFileSource.Disk, "files/uploads", Folder: true));

        var status = await kit.Stacks.Hub.InvokeAsync<SiteFilesInfo>(nameof(ICoreHub.RemoveSiteFileExpectation), FileCheckKit.SiteId, marked.Files!.Expected[0].Id, Cancel);

        Assert.Empty(status.Expected);
        Assert.Equal("files/uploads/a.jpg", Assert.Single(status.Changes).Path);
        Assert.Contains(await kit.Stacks.AuditAsync(), entry => entry.Action == "files.unexpect" && entry.Result == "success");
    }

    [Fact]
    public async Task Checking_twice_at_once_gives_the_running_job()
    {
        await using var kit = await FileCheckKit.CreateAsync();

        var jobs = await Task.WhenAll(
            kit.Stacks.Hub.InvokeAsync<JobInfo>(nameof(ICoreHub.CheckSiteFiles), FileCheckKit.SiteId, Cancel),
            kit.Stacks.Hub.InvokeAsync<JobInfo>(nameof(ICoreHub.CheckSiteFiles), FileCheckKit.SiteId, Cancel));
        foreach (var job in jobs)
        {
            await kit.Stacks.RunAsync(job);
        }

        Assert.All(jobs, job => Assert.Equal(JobKind.FileCheck, job.Kind));
        Assert.Equal("site:shop", jobs[0].Resource);
    }
}
