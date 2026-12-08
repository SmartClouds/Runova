using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.FileIntegrity;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Stacks;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>
/// Every release deploy saves a manifest of its folder (T032), whatever started it: a deploy, a
/// rollback. The rows match the folder, the core's own files aside, and the content of small text
/// files is kept for diffs, never the .env.
/// </summary>
public sealed class ReleaseManifestTests
{
    private const string Index = "<?php echo 'shop';";
    private const string Script = "#!/bin/sh\necho hi\n";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static string Sha(string content) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(content)));

    private static async Task<(StackInfo Stack, int Number)> DeployWithFilesAsync(StackKit kit)
    {
        var stack = await kit.CreateStackAsync("shop");
        var revision = await kit.UploadAsync(stack.Id, StackKit.Upload(context: true));
        using var archive = StackKit.Archive(StackKit.File("index.php", Index), StackKit.File("bin/run.sh", Script));
        using (var response = await kit.PutContextAsync(stack.Id, revision.Number, archive, StackKit.Sha(archive)))
        {
            Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Cancel));
        }

        var (job, _) = await kit.RunAsync(await kit.DeployAsync(stack.Id, revision.Number));
        Assert.Equal(JobState.Succeeded, job.State);
        return (stack, revision.Number);
    }

    private static async Task<FileManifestRecord?> ManifestAsync(StackKit kit, Guid stackId, int number)
    {
        await using var scope = kit.Harness.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoreDbContext>();
        return await db.FileManifests.AsNoTracking().SingleOrDefaultAsync(m => m.StackId == stackId && m.Number == number, Cancel);
    }

    private static string RevisionFolder(StackKit kit, Guid stackId, int number) =>
        Path.Combine(kit.DataDirectory, "stacks", stackId.ToString("N"), "revisions", number.ToString(System.Globalization.CultureInfo.InvariantCulture));

    [Fact]
    public async Task A_deploy_saves_a_manifest_whose_rows_match_the_release_folder()
    {
        await using var kit = await StackKit.CreateAsync(CoreRoles.Operator);
        var (stack, number) = await DeployWithFilesAsync(kit);

        var manifest = await ManifestAsync(kit, stack.Id, number);

        Assert.NotNull(manifest);
        var entries = ManifestCodec.Read(manifest.Data);
        Assert.Equal([".env", "compose.yaml", "files/bin/run.sh", "files/index.php"], entries.Select(entry => entry.Path));
        Assert.Equal(Sha(Index), entries.Single(entry => entry.Path == "files/index.php").Sha256);
        Assert.Equal(Sha(Script), entries.Single(entry => entry.Path == "files/bin/run.sh").Sha256);
        var folder = RevisionFolder(kit, stack.Id, number);
        foreach (var entry in entries)
        {
            var file = new FileInfo(Path.Combine(folder, entry.Path.Replace('/', Path.DirectorySeparatorChar)));
            Assert.Equal(file.Length, entry.Size);
            Assert.Equal(DiskScanner.Hash(file.FullName, Cancel), entry.Sha256);
        }

        Assert.Equal(entries.Count, manifest.Files);
        Assert.Equal(entries.Sum(entry => entry.Size), manifest.Bytes);
    }

    [Fact]
    public async Task Small_text_files_are_kept_for_diffs_but_never_the_env()
    {
        await using var kit = await StackKit.CreateAsync(CoreRoles.Operator);
        var (stack, number) = await DeployWithFilesAsync(kit);
        var manifests = kit.Harness.Services.GetRequiredService<ReleaseManifests>();

        var entries = ManifestCodec.Read((await ManifestAsync(kit, stack.Id, number))!.Data);
        var env = entries.Single(entry => entry.Path == ".env");

        Assert.Equal(Index, manifests.ReadOriginal(stack.Id, Sha(Index)));
        Assert.Null(manifests.ReadOriginal(stack.Id, env.Sha256!));
        Assert.Equal(3, (await ManifestAsync(kit, stack.Id, number))!.OriginalsKept);
    }

    [Fact]
    public async Task The_deploy_log_says_the_manifest_was_kept()
    {
        await using var kit = await StackKit.CreateAsync(CoreRoles.Operator);
        var stack = await kit.CreateStackAsync("shop");
        var revision = await kit.UploadAsync(stack.Id, StackKit.Upload());

        var (job, log) = await kit.RunAsync(await kit.DeployAsync(stack.Id, revision.Number));

        Assert.Equal(JobState.Succeeded, job.State);
        Assert.Contains(log, line => line.Text.Contains("manifest of 2 files", StringComparison.Ordinal));
        Assert.NotNull(await ManifestAsync(kit, stack.Id, revision.Number));
    }

    [Fact]
    public async Task A_rollback_saves_a_manifest_for_its_new_release()
    {
        await using var kit = await StackKit.CreateAsync(CoreRoles.Operator);
        var (stack, first) = await DeployWithFilesAsync(kit);
        var second = await kit.UploadAsync(stack.Id, StackKit.Upload());
        await kit.RunAsync(await kit.DeployAsync(stack.Id, second.Number));

        var rollback = await kit.Hub.InvokeAsync<JobInfo>(nameof(ICoreHub.RollbackStack), new StackRevisionRef(stack.Id, first), Cancel);
        await kit.RunAsync(rollback);
        var live = (await kit.GetAsync(stack.Id)).Stack.LiveRevision!.Value;

        Assert.Equal(3, live);
        var entries = ManifestCodec.Read((await ManifestAsync(kit, stack.Id, live))!.Data);
        Assert.Contains(entries, entry => entry.Path == "files/index.php" && entry.Sha256 == Sha(Index));
    }

    [Fact]
    public async Task A_failed_deploy_saves_no_manifest()
    {
        await using var kit = await StackKit.CreateAsync(CoreRoles.Operator);
        var stack = await kit.CreateStackAsync("shop");
        var revision = await kit.UploadAsync(stack.Id, StackKit.Upload());
        kit.Simulated.Failing["up"] = true;

        var (job, _) = await kit.RunAsync(await kit.DeployAsync(stack.Id, revision.Number));

        Assert.NotEqual(JobState.Succeeded, job.State);
        Assert.Null(await ManifestAsync(kit, stack.Id, revision.Number));
    }
}
