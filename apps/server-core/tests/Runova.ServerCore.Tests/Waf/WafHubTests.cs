using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Tests.Web;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Waf;

/// <summary>
/// The firewall for requests (T041) through the hub: every role reads its state and what it
/// found; an Admin installs it as a job; then a site turns it on in Detect only, and what the
/// audit log says comes back as the site's findings.
/// </summary>
public sealed class WafHubTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<string[]> AuditAsync(AuthHarness harness)
    {
        await using var scope = harness.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<CoreDbContext>().AuditEvents
            .Where(e => e.Action.StartsWith("waf."))
            .OrderBy(e => e.Id)
            .Select(e => e.Action + ":" + e.Result)
            .ToArrayAsync(Cancel);
    }

    private static async Task InstallAsync(AuthHarness harness, HubConnection hub)
    {
        var job = await hub.InvokeAsync<JobInfo>(nameof(ICoreHub.InstallWaf), Cancel);
        var done = await harness.Services.GetRequiredService<JobEngine>().WhenFinishedAsync(job.Id, Cancel).WaitAsync(TimeSpan.FromSeconds(30), Cancel);
        Assert.True(done.State == JobState.Succeeded, done.Error);
        Assert.Equal(JobKind.WafInstall, done.Kind);
    }

    [Fact]
    public async Task A_viewer_reads_the_state_and_the_findings_but_cannot_install()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Viewer);
        await using var hub = await WebHubTests.ConnectAsync(harness);

        var status = await hub.InvokeAsync<WafStatus>(nameof(ICoreHub.GetWafStatus), Cancel);
        var findings = await hub.InvokeAsync<WafFindings>(nameof(ICoreHub.GetWafFindings), "shop", Cancel);
        var install = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<JobInfo>(nameof(ICoreHub.InstallWaf), Cancel));

        Assert.Equal((false, false), (status.Installed, status.Possible));
        Assert.NotNull(status.Problem);
        Assert.Equal(("shop", 0), (findings.SiteId, findings.Groups.Length));
        Assert.Contains("unauthorized", install.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task A_site_id_that_cannot_be_one_is_refused()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Viewer);
        await using var hub = await WebHubTests.ConnectAsync(harness);

        await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<WafFindings>(nameof(ICoreHub.GetWafFindings), "../x' OR '1'='1", Cancel));
    }

    [Fact]
    public async Task An_admin_installs_it_turns_it_on_for_a_site_and_its_detections_come_back_grouped()
    {
        // The install runs on the Debian family; the test machine's own OS may be anything.
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, services: (services, _) => services.AddSingleton(NginxKit.Ubuntu));
        await using var hub = await WebHubTests.ConnectAsync(harness);
        await WebHubTests.SetUpNginxAsync(harness, hub);
        Assert.True((await hub.InvokeAsync<WafStatus>(nameof(ICoreHub.GetWafStatus), Cancel)).Possible);

        await InstallAsync(harness, hub);

        Assert.Equal(new WafStatus(true, true, "4.31.0"), await hub.InvokeAsync<WafStatus>(nameof(ICoreHub.GetWafStatus), Cancel));
        Assert.Equal(["waf.install:success"], await AuditAsync(harness));
        var shop = new SiteSettings("shop", ["shop.example.com"], new UpstreamTarget(UpstreamKind.ServicePort, Port: 3000, Service: "web"), Firewall: new SiteFirewall(SiteFirewallMode.DetectOnly));
        Assert.Empty((await hub.InvokeAsync<SiteSaveResult>(nameof(ICoreHub.SaveSite), shop, Cancel)).Problems);
        var applied = await hub.InvokeAsync<NginxApplyResult>(nameof(ICoreHub.ApplyNginx), Cancel);
        Assert.True(applied.Applied, applied.Error);

        var manager = harness.Services.GetRequiredService<TrafficManager>();
        await manager.EnsureLoadedAsync(Cancel);
        await manager.SaveAttacksAsync(manager.Current.Attacks with { Enabled = true }, "test", Cancel);
        var tailer = harness.Services.GetRequiredService<TrafficTailer>();
        await tailer.TickAsync(Cancel);
        var line = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "waf", "debian-13-detect.json")).TrimEnd('\n')
            .Replace("\"site1-", "\"shop-", StringComparison.Ordinal)
            .Replace("\"client_ip\":\"127.0.0.1\"", "\"client_ip\":\"198.51.100.9\"", StringComparison.Ordinal);
        harness.Services.GetRequiredService<SimulatedNginxMachine>().AppendText(NginxLayout.Debian.FirewallAuditLog, line + "\n");
        await tailer.TickAsync(Cancel);
        await tailer.FlushAsync(Cancel);

        var findings = await hub.InvokeAsync<WafFindings>(nameof(ICoreHub.GetWafFindings), "shop", Cancel);

        var group = Assert.Single(findings.Groups);
        Assert.Equal((942100, "/", 1, 1), (group.RuleId, group.Path, group.Requests, group.Addresses));
        Assert.Equal((1, 1, 0), (findings.Detections, findings.NormalLooking, findings.Refused));
    }
}
