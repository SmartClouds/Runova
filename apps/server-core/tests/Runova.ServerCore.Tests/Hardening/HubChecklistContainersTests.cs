using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Stacks;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The checklist's container items through a real hub (T040): a deployed app's public port shows
/// with its stack and the fix, an item is ignored only with a reason and every ignore is audited,
/// and the port fix previews without changing anything, refuses what it must, and otherwise moves
/// the service to 127.0.0.1 as a new revision.
/// </summary>
public sealed class HubChecklistContainersTests
{
    private static CancellationToken Cancel => StackKit.Cancel;

    /// <summary>"site" with web on 0.0.0.0:8080, deployed and running.</summary>
    private static async Task<(StackKit Kit, StackInfo Stack)> PublicAppAsync(string role, string compose = StackKit.Compose, string acknowledged = "public-port:web:*:8080:80/tcp")
    {
        var kit = await StackKit.CreateAsync(role);
        var stack = await kit.CreateStackAsync();
        await kit.UploadAsync(stack.Id, StackKit.Upload(compose, proxied: [], acknowledged: [acknowledged]));
        await kit.RunAsync(await kit.DeployAsync(stack.Id, 1));
        return (kit, stack);
    }

    private static Task<SecurityChecklist> ChecklistAsync(StackKit kit) =>
        kit.Hub.InvokeAsync<SecurityChecklist>(nameof(ICoreHub.GetSecurityChecklist), new SecurityChecklistRequest(), Cancel);

    private static ChecklistItem Item(SecurityChecklist checklist, string id) => checklist.Items.Single(item => item.Id == id);

    private static Task<ContainerPortFixPreview> PreviewAsync(StackKit kit, Guid stackId, string service = "web") =>
        kit.Hub.InvokeAsync<ContainerPortFixPreview>(nameof(ICoreHub.PreviewContainerPortFix), new ContainerPortFixRequest(stackId, service), Cancel);

    private static Task<ContainerPortFixResult> ApplyAsync(StackKit kit, Guid stackId, bool accept) =>
        kit.Hub.InvokeAsync<ContainerPortFixResult>(nameof(ICoreHub.ApplyContainerPortFix), new ContainerPortFixRequest(stackId, "web", accept), Cancel);

    [Fact]
    public async Task A_deployed_apps_public_port_shows_with_its_stack_and_the_fix()
    {
        var (kit, stack) = await PublicAppAsync(CoreRoles.Admin);
        await using var _ = kit;

        var checklist = await ChecklistAsync(kit);
        var ports = Item(checklist, "container-ports");

        Assert.Equal(ChecklistStatus.Fail, ports.Status);
        var web = Assert.Single(ports.Containers!, row => row.Name == "site-web-1");
        Assert.Equal((stack.Id, "site", "web", "site/web"), (web.StackId!.Value, web.Stack, web.Service, web.Subject));
        Assert.True(web.CanBindToLoopback);
        Assert.Contains("8080/tcp on every address", web.Risk, StringComparison.Ordinal);
        // The pretend engine's own grafana publishes 0.0.0.0:3001 from a compose project no app owns.
        var grafana = Assert.Single(ports.Containers!, row => row.Name == "monitoring-grafana-1");
        Assert.False(grafana.CanBindToLoopback);
        Assert.Null(grafana.StackId);
        // Docker's ports are judged here, not again in "No unexpected public ports".
        Assert.DoesNotContain("Docker publishes", Item(checklist, "exposure").Detail, StringComparison.Ordinal);
        Assert.Equal(14, checklist.Items.Length);
    }

    [Fact]
    public async Task Ignoring_needs_a_reason_fades_the_container_and_is_audited_both_ways()
    {
        var (kit, _) = await PublicAppAsync(CoreRoles.Admin);
        await using var __ = kit;

        var noReason = await Assert.ThrowsAsync<HubException>(() =>
            kit.Hub.InvokeAsync<ChecklistIgnoreInfo>(nameof(ICoreHub.IgnoreChecklistItem), new IgnoreChecklistItemRequest("container-ports", "site/web", "  "), Cancel));
        var wholeContainerItem = await Assert.ThrowsAsync<HubException>(() =>
            kit.Hub.InvokeAsync<ChecklistIgnoreInfo>(nameof(ICoreHub.IgnoreChecklistItem), new IgnoreChecklistItemRequest("container-ports", string.Empty, "All fine."), Cancel));
        var unknownItem = await Assert.ThrowsAsync<HubException>(() =>
            kit.Hub.InvokeAsync<ChecklistIgnoreInfo>(nameof(ICoreHub.IgnoreChecklistItem), new IgnoreChecklistItemRequest("made-up", string.Empty, "All fine."), Cancel));
        var ignore = await kit.Hub.InvokeAsync<ChecklistIgnoreInfo>(
            nameof(ICoreHub.IgnoreChecklistItem), new IgnoreChecklistItemRequest("container-ports", "site/web", " Behind the office VPN only. "), Cancel);
        var ignored = await ChecklistAsync(kit);

        Assert.Contains("why", noReason.Message, StringComparison.Ordinal);
        Assert.Contains("a container at a time", wholeContainerItem.Message, StringComparison.Ordinal);
        Assert.Contains("no such checklist item", unknownItem.Message, StringComparison.Ordinal);
        Assert.Equal(("container-ports", "site/web", "Behind the office VPN only."), (ignore.ItemId, ignore.Subject, ignore.Reason));
        var row = Assert.Single(Item(ignored, "container-ports").Containers!, c => c.Name == "site-web-1");
        Assert.Equal(ignore.Id, row.Ignore?.Id);
        Assert.DoesNotContain("site-web-1", Item(ignored, "container-ports").Targets);

        await kit.Hub.InvokeAsync(nameof(ICoreHub.RemoveChecklistIgnore), ignore.Id, Cancel);
        var back = await ChecklistAsync(kit);

        Assert.Null(Assert.Single(Item(back, "container-ports").Containers!, c => c.Name == "site-web-1").Ignore);
        var audit = await kit.AuditAsync();
        Assert.Equal(3, audit.Count(e => e.Action == "checklist.ignore" && e.Result == "denied"));
        Assert.Contains(audit, e => e.Action == "checklist.ignore" && e.Result == "success" && e.Target == "container-ports" && e.Parameters!.Contains("Behind the office VPN only.", StringComparison.Ordinal));
        Assert.Contains(audit, e => e.Action == "checklist.unignore" && e.Result == "success" && e.Target == "container-ports");
    }

    [Fact]
    public async Task A_whole_item_without_containers_is_ignored_and_leaves_the_score()
    {
        await using var kit = await StackKit.CreateAsync(CoreRoles.Admin);
        var before = await ChecklistAsync(kit);
        var failing = before.Items.First(item => item.Status is ChecklistStatus.Fail or ChecklistStatus.Warn && item.Containers is not { Length: > 0 });

        await kit.Hub.InvokeAsync<ChecklistIgnoreInfo>(nameof(ICoreHub.IgnoreChecklistItem), new IgnoreChecklistItemRequest(failing.Id, string.Empty, "Handled by the hosting company."), Cancel);
        var after = await ChecklistAsync(kit);

        Assert.True(Item(after, failing.Id).Ignored);
        Assert.Equal(failing.Status, Item(after, failing.Id).Status);
        Assert.True(after.Score > before.Score);
    }

    [Fact]
    public async Task Only_admins_ignore_and_viewers_cannot_touch_the_port_fix()
    {
        await using var operatorKit = await StackKit.CreateAsync(CoreRoles.Operator);
        await using var viewerKit = await StackKit.CreateAsync(CoreRoles.Viewer);

        var ignore = await Assert.ThrowsAsync<HubException>(() =>
            operatorKit.Hub.InvokeAsync<ChecklistIgnoreInfo>(nameof(ICoreHub.IgnoreChecklistItem), new IgnoreChecklistItemRequest("reboot", string.Empty, "Later."), Cancel));
        var preview = await Assert.ThrowsAsync<HubException>(() => PreviewAsync(viewerKit, Guid.NewGuid()));

        Assert.Contains("unauthorized", ignore.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("unauthorized", preview.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task The_preview_shows_the_change_and_writes_nothing()
    {
        var (kit, stack) = await PublicAppAsync(CoreRoles.Operator);
        await using var _ = kit;

        var preview = await PreviewAsync(kit, stack.Id);

        Assert.Equal(1, preview.Revision);
        Assert.Equal([new ContainerPortChange(80, "tcp", "0.0.0.0:8080", "127.0.0.1:8080")], preview.Changes);
        Assert.Contains("host_ip: 127.0.0.1", preview.OverrideText, StringComparison.Ordinal);
        Assert.True(preview.DirectUse);
        Assert.Single((await kit.GetAsync(stack.Id)).Revisions);
    }

    [Fact]
    public async Task Applying_without_accepting_direct_use_is_refused_and_audited()
    {
        var (kit, stack) = await PublicAppAsync(CoreRoles.Operator);
        await using var _ = kit;

        var refused = await Assert.ThrowsAsync<HubException>(() => ApplyAsync(kit, stack.Id, accept: false));

        Assert.Contains("Confirm", refused.Message, StringComparison.Ordinal);
        Assert.Single((await kit.GetAsync(stack.Id)).Revisions);
        Assert.Contains(await kit.AuditAsync(), e => e.Action == "checklist.port-fix" && e.Result == "denied");
    }

    [Fact]
    public async Task Applying_moves_the_service_to_loopback_as_a_new_revision_and_deploys_it()
    {
        var (kit, stack) = await PublicAppAsync(CoreRoles.Operator);
        await using var _ = kit;

        var result = await ApplyAsync(kit, stack.Id, accept: true);
        Assert.NotNull(result.JobId);
        await kit.Harness.Services.GetRequiredService<Jobs.JobEngine>().WhenFinishedAsync(result.JobId.Value, Cancel).WaitAsync(TimeSpan.FromSeconds(60), Cancel);

        Assert.Equal((2, StackRevisionState.Ready), (result.Revision.Number, result.Revision.State));
        Assert.Equal(["web"], result.Revision.ProxiedServices);
        var engine = kit.Harness.Services.GetRequiredService<InMemoryDockerEngine>();
        var web = (await engine.ListContainersAsync(Cancel)).Single(c => c.Summary.Name == "site-web-1");
        Assert.All(web.Summary.Ports, port => Assert.Equal("127.0.0.1", port.HostIp));
        var audit = await kit.AuditAsync();
        Assert.Contains(audit, e => e.Action == "stack.revise" && e.Result == "success" && e.Parameters!.Contains("make-private", StringComparison.Ordinal));
        Assert.Contains(audit, e => e.Action == "checklist.port-fix" && e.Result == "success" && e.Target == "site" && e.Parameters!.Contains("0.0.0.0:8080 to 127.0.0.1:8080", StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_port_the_core_needs_is_refused_and_nothing_changes()
    {
        const string compose = """
            services:
              web:
                image: nginx:1.29
                ports:
                  - "7810:80"
            """;
        var (kit, stack) = await PublicAppAsync(CoreRoles.Operator, compose, "public-port:web:*:7810:80/tcp");
        await using var _ = kit;

        var preview = await Assert.ThrowsAsync<HubException>(() => PreviewAsync(kit, stack.Id));
        var apply = await Assert.ThrowsAsync<HubException>(() => ApplyAsync(kit, stack.Id, accept: true));

        Assert.Contains("7810", preview.Message, StringComparison.Ordinal);
        Assert.Contains("Runova core", apply.Message, StringComparison.Ordinal);
        Assert.Single((await kit.GetAsync(stack.Id)).Revisions);
        Assert.Contains(await kit.AuditAsync(), e => e.Action == "checklist.port-fix" && e.Result == "denied" && e.Parameters!.Contains("7810", StringComparison.Ordinal));
    }
}
