using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Docker;
using Runova.ServerCore.FileIntegrity;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Stacks;
using Runova.ServerCore.Web;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// A deployed app ("shop", service "web" publishing 8080, a release with files) and a site whose
/// upstream is that port, for the file check's tests.
/// </summary>
internal sealed class FileCheckKit(StackKit stacks, StackInfo stack, int release) : IAsyncDisposable
{
    public const string SiteId = "shop";

    public const string Container = "shop-web-1";

    public const string Index = "<?php echo 'shop';";

    public StackKit Stacks { get; } = stacks;

    public StackInfo Stack { get; } = stack;

    public int Release { get; } = release;

    public static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public IServiceProvider Services => Stacks.Harness.Services;

    public FileChecker Checker => Services.GetRequiredService<FileChecker>();

    public SiteFiles Files => Services.GetRequiredService<SiteFiles>();

    public InMemoryDockerEngine Engine => Services.GetRequiredService<InMemoryDockerEngine>();

    public string ReleaseFolder => Path.Combine(Stacks.DataDirectory, "stacks", Stack.Id.ToString("N"), "revisions", Release.ToString(System.Globalization.CultureInfo.InvariantCulture));

    public static async Task<FileCheckKit> CreateAsync(string role = CoreRoles.Admin, UpstreamTarget? upstream = null, Action<IServiceCollection>? services = null)
    {
        var stacks = await StackKit.CreateAsync(role, services is null ? null : (collection, _) => services(collection));
        var stack = await stacks.CreateStackAsync("shop");
        var revision = await stacks.UploadAsync(stack.Id, StackKit.Upload(context: true));
        using (var archive = StackKit.Archive(StackKit.File("index.php", Index), StackKit.File("css/site.css", "body{}"), StackKit.File("robots.txt", "User-agent: *\n")))
        using (var response = await stacks.PutContextAsync(stack.Id, revision.Number, archive, StackKit.Sha(archive)))
        {
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Cancel));
        }

        var (job, _) = await stacks.RunAsync(await stacks.DeployAsync(stack.Id, revision.Number));
        Assert.Equal(JobState.Succeeded, job.State);
        await AddSiteAsync(stacks.Harness.Services, SiteId, upstream ?? new UpstreamTarget(UpstreamKind.ServicePort, Port: 8080));
        return new FileCheckKit(stacks, stack, revision.Number);
    }

    public static async Task AddSiteAsync(IServiceProvider services, string id, UpstreamTarget upstream)
    {
        await using var scope = services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoreDbContext>();
        db.Sites.Add(new Site { Id = id, Settings = SiteMapping.Serialize(new SiteSettings(id, [id + ".test"], upstream)) });
        await db.SaveChangesAsync(Cancel);
    }

    /// <summary>A file in the release folder, written as an attacker would.</summary>
    public void Plant(string path, string content)
    {
        var full = Path.Combine(ReleaseFolder, path.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        File.WriteAllText(full, content);
    }

    public void PlantInContainer(string path, string content, int? mode = null) =>
        Engine.PlantEntry(FileTargetKind.Container, Container, path, 'f', mode, System.Text.Encoding.UTF8.GetBytes(content));

    public Task<FileCheckOutcome> CheckAsync() => Checker.CheckAsync(SiteId, null, Cancel);

    public Task<SiteFilesInfo> StatusAsync() => Files.StatusAsync(SiteId, Cancel);

    public async Task<AlertInfo[]> AlertsAsync() =>
        [.. (await Services.GetRequiredService<AlertCenter>().ListAsync(new AlertQuery(IncludeResolved: true), Cancel)).Where(alert => alert.Kind == AlertKind.FilesChanged)];

    public async Task ExpectAsync(SiteFileSource source, string path, bool folder = false)
    {
        var result = await Files.ExpectAsync(new ExpectSiteFilesRequest(SiteId, [new SiteFileExpectItem(source, path, folder)], "Part of the theme."), "admin", Cancel);
        Assert.Empty(result.Problems);
    }

    public async Task ForgetManifestAsync()
    {
        await using var scope = Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoreDbContext>();
        await db.FileManifests.ExecuteDeleteAsync(Cancel);
    }

    public ValueTask DisposeAsync() => Stacks.DisposeAsync();
}
