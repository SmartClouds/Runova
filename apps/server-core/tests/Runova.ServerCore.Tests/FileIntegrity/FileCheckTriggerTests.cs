using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.FileIntegrity;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.MalwareScan;

namespace Runova.ServerCore.Tests.FileIntegrity;

/// <summary>A web shell that answered on a site (T030) starts a check of that site's files at once (T032).</summary>
public sealed class FileCheckTriggerTests
{
    private static CancellationToken Cancel => FileCheckKit.Cancel;

    private static async Task<FileCheckRecord?> LastCheckAsync(FileCheckKit kit)
    {
        await using var scope = kit.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<CoreDbContext>().FileChecks.AsNoTracking().FirstOrDefaultAsync(c => c.SiteId == FileCheckKit.SiteId, Cancel);
    }

    [Fact]
    public async Task An_answered_web_shell_alert_starts_a_check_of_its_site()
    {
        await using var kit = await FileCheckKit.CreateAsync(
            CoreRoles.Admin,
            services: services => services.AddSingleton(new FileIntegrityOptions(RunInBackground: false, WatchShellAlerts: true)));
        kit.Plant("files/wp-content/uploads/x.php", MalwareSamples.CommandShell);

        await kit.Services.GetRequiredService<AlertCenter>().RaiseAsync(AlertKind.WebShellAnswered, "site:shop", AlertSeverity.Critical, "/wp-content/uploads/x.php answered 200.", Cancel);
        // The check saves its row before it raises the alert, so wait for both.
        FileCheckRecord? check = null;
        IReadOnlyList<AlertInfo> alerts = [];
        for (var i = 0; i < 200 && ((check = await LastCheckAsync(kit)) is null || (alerts = await kit.AlertsAsync()).Count == 0); i++)
        {
            await Task.Delay(50, Cancel);
        }

        Assert.NotNull(check);
        var alert = Assert.Single(alerts);
        Assert.Contains("files/wp-content/uploads/x.php", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Other_alerts_and_resolved_ones_start_nothing()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        var scheduler = kit.Services.GetRequiredService<FileIntegrityScheduler>();
        AlertInfo Alert(AlertKind kind, string resource, long? resolved = null) =>
            new(1, 1, kind, AlertSeverity.Critical, resource, "m", 0, 0, 1, ResolvedAtUnixMs: resolved);

        Assert.Null(await scheduler.OnAlertAsync(Alert(AlertKind.WebShell, "site:shop"), Cancel));
        Assert.Null(await scheduler.OnAlertAsync(Alert(AlertKind.WebShellAnswered, "site:shop", resolved: 5), Cancel));
        Assert.Null(await scheduler.OnAlertAsync(Alert(AlertKind.WebShellAnswered, "ssh"), Cancel));
        var job = await scheduler.OnAlertAsync(Alert(AlertKind.WebShellAnswered, "site:shop"), Cancel);

        Assert.NotNull(job);
        Assert.Equal(JobKind.FileCheck, job.Kind);
        await kit.Services.GetRequiredService<JobEngine>().WhenFinishedAsync(job.Id, Cancel);
        Assert.NotNull(await LastCheckAsync(kit));
    }

    [Fact]
    public async Task The_hourly_round_checks_every_site()
    {
        await using var kit = await FileCheckKit.CreateAsync();
        await FileCheckKit.AddSiteAsync(kit.Services, "docs", new UpstreamTarget(UpstreamKind.Url, Address: "https://example.com"));
        kit.Plant("files/uploads/x.php", "<?php");

        var round = await kit.Services.GetRequiredService<FileCheckJobs>().StartRoundAsync(Cancel);
        var finished = await kit.Services.GetRequiredService<JobEngine>().WhenFinishedAsync(round!.Id, Cancel);

        Assert.Equal(JobState.Succeeded, finished.State);
        await using var scope = kit.Services.CreateAsyncScope();
        var checks = await scope.ServiceProvider.GetRequiredService<CoreDbContext>().FileChecks.AsNoTracking().Select(c => c.SiteId).OrderBy(id => id).ToListAsync(Cancel);
        Assert.Equal(["docs", "shop"], checks);
        Assert.Single(await kit.AlertsAsync());
    }
}
