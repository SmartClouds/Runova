using Microsoft.Extensions.Logging.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;
using Runova.ServerCore.FileIntegrity;

namespace Runova.ServerCore.Tests.Docker;

/// <summary>
/// A container's changes from the Docker changes API (docker diff, T032): Docker's kinds (0 changed,
/// 1 added, 2 deleted) read into the check's own, null read as no changes, and the same from the
/// in-memory engine the DevHost uses, which records what is planted in a container.
/// </summary>
public sealed class DockerEngineChangesTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Reads_a_containers_changes_from_the_engine()
    {
        await using var daemon = await FakeDockerDaemon.StartAsync();
        using var engine = new DockerEngine(daemon.Endpoint, NullLogger<DockerEngine>.Instance);

        var changes = await engine.GetContainerChangesAsync("shop-api-1", Cancel);

        Assert.Contains(new ContainerChange("/srv/app/uploads/x.php", SiteFileChangeKind.Added), changes);
        Assert.Contains(new ContainerChange("/srv/app/config.php", SiteFileChangeKind.Changed), changes);
        Assert.Contains(new ContainerChange("/etc/motd", SiteFileChangeKind.Deleted), changes);
        Assert.Equal(9, changes.Count);
        Assert.Contains("GET /containers/shop-api-1/changes", daemon.Requests);
    }

    [Fact]
    public async Task No_changes_is_an_empty_list()
    {
        await using var daemon = await FakeDockerDaemon.StartAsync();
        using var engine = new DockerEngine(daemon.Endpoint, NullLogger<DockerEngine>.Instance);

        Assert.Empty(await engine.GetContainerChangesAsync("shop-worker-1", Cancel));
    }

    [Fact]
    public async Task A_missing_container_is_not_found()
    {
        await using var daemon = await FakeDockerDaemon.StartAsync();
        using var engine = new DockerEngine(daemon.Endpoint, NullLogger<DockerEngine>.Instance);

        await Assert.ThrowsAsync<DockerNotFoundException>(() => engine.GetContainerChangesAsync("no-such-container", Cancel));
    }

    [Fact]
    public async Task The_in_memory_engine_reports_what_was_planted_with_its_folders_and_the_noise_drops_out()
    {
        using var engine = new InMemoryDockerEngine(TimeProvider.System);
        engine.ComposeUp("blog", [new ComposeContainerSpec("web", "wordpress:6", [], [], [], HasHealthcheck: false)]);
        var container = (await engine.ListContainersAsync(Cancel)).Single(c => c.Summary.ComposeProject == "blog").Summary.Name;

        engine.PlantEntry(FileTargetKind.Container, container, "/var/www/html/wp-content/uploads/x.php", 'f', content: "<?php"u8.ToArray());
        engine.RecordChange(container, "/run/apache2/apache2.pid", SiteFileChangeKind.Added);
        engine.RecordChange(container, "/etc/motd", SiteFileChangeKind.Deleted);
        var changes = await engine.GetContainerChangesAsync(container, Cancel);
        var files = ChangeFilter.Files(changes).Where(change => !ChangeFilter.IsNoise(change.Path)).ToList();

        Assert.Contains(new ContainerChange("/var/www/html/wp-content", SiteFileChangeKind.Changed), changes);
        Assert.Equal(
            [new ContainerChange("/etc/motd", SiteFileChangeKind.Deleted), new ContainerChange("/var/www/html/wp-content/uploads/x.php", SiteFileChangeKind.Added)],
            files.OrderBy(change => change.Path, StringComparer.Ordinal));
    }
}
