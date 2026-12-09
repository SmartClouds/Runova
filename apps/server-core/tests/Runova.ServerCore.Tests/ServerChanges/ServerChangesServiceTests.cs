using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>
/// The check end to end on the pretend server: the quiet baseline, a change and its alert,
/// "This was me", a change that goes back by itself, and Runova's own writes that stay silent.
/// </summary>
public sealed class ServerChangesServiceTests
{
    private static CancellationToken Cancel => ServerChangesKit.Cancel;

    [Fact]
    public async Task The_first_check_takes_the_baseline_without_a_word_and_lists_what_is_watched()
    {
        await using var kit = await ServerChangesKit.CreateAsync();

        var found = await kit.CheckAsync();
        var report = await kit.ReportAsync();

        Assert.Equal(0, found);
        Assert.Empty(report.Changes);
        Assert.NotNull(report.BaselineAtUnixMs);
        Assert.Null(await kit.AlertAsync());
        Assert.Equal(
            [ServerChangeKind.SshKey, ServerChangeKind.User, ServerChangeKind.Sudo, ServerChangeKind.Sudo, ServerChangeKind.Shadow, ServerChangeKind.Cron, ServerChangeKind.Unit, ServerChangeKind.Preload, ServerChangeKind.SetId, ServerChangeKind.SshConfig],
            report.Watched.Select(place => place.Kind));
        Assert.Contains(report.Watched, place => place.Paths.Contains("/etc/ld.so.preload"));
    }

    [Fact]
    public async Task A_planted_key_waits_with_a_critical_alert_that_names_it_once()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var key = kit.PlantRootKey();

        var found = await kit.CheckAsync(CheckScope.Quick);
        var again = await kit.CheckAsync(CheckScope.Quick);
        var report = await kit.ReportAsync();
        var alert = await kit.AlertAsync();

        Assert.Equal((1, 0), (found, again));
        var change = Assert.Single(report.Changes);
        Assert.Equal((ServerChangeKind.SshKey, ServerChangeAction.Added, AlertSeverity.Critical, ServerChangeStatus.Pending, true), (change.Kind, change.Action, change.Severity, change.Status, change.CanUndo));
        Assert.Equal($"New SSH key for root: ED25519 {TestKeys.Fingerprint(key)} comment 'laptop'", change.Summary);
        Assert.Equal(new ServerKeyInfo("root", "/root/.ssh/authorized_keys", "ED25519", TestKeys.Fingerprint(key), "laptop", []), change.Key! with { Options = [] });
        Assert.Equal(1, report.Pending);
        Assert.NotNull(alert);
        Assert.Equal((AlertSeverity.Critical, ServerChangesService.Resource, 1), (alert.Severity, alert.Resource, alert.Occurrences));
        Assert.Contains(change.Summary, alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_second_change_raises_the_alert_again_and_the_message_counts_the_rest()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        for (var i = 0; i < 4; i++)
        {
            kit.PlantRootKey(60 + i, $"k{i}");
            await kit.CheckAsync(CheckScope.Quick);
        }

        var alert = await kit.AlertAsync();

        Assert.Equal(4, alert!.Occurrences);
        Assert.EndsWith("and 1 more.", alert.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task This_was_me_takes_the_change_into_the_baseline_and_resolves_the_alert()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        kit.PlantRootKey();
        await kit.CheckAsync(CheckScope.Quick);
        var change = Assert.Single((await kit.ReportAsync()).Changes);

        var accepted = await kit.Changes.AcceptAsync([change.Id], "my new laptop", "maria", Cancel);
        await kit.CheckAsync();
        var waiting = await kit.ReportAsync();
        var all = await kit.ReportAsync(new ServerChangesQuery(AllStatuses: true));

        Assert.Single(accepted);
        Assert.Empty(waiting.Changes);
        var settled = Assert.Single(all.Changes);
        Assert.Equal((ServerChangeStatus.Accepted, "maria", "my new laptop", false), (settled.Status, settled.ResolvedBy, settled.Note, settled.CanUndo));
        Assert.Null(await kit.AlertAsync());
    }

    [Fact]
    public async Task A_change_that_goes_back_by_itself_is_gone_and_the_alert_resolves()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var passwd = kit.Files.Text("/etc/passwd")!;
        kit.Tick();
        kit.Files.Append("/etc/passwd", "eve:x:1003:1003::/home/eve:/bin/bash");
        await kit.CheckAsync(CheckScope.Quick);
        Assert.NotNull(await kit.AlertAsync());

        kit.Tick();
        kit.Files.Write("/etc/passwd", passwd);
        await kit.CheckAsync(CheckScope.Quick);

        var change = Assert.Single((await kit.ReportAsync(new ServerChangesQuery(AllStatuses: true))).Changes);
        Assert.Equal(ServerChangeStatus.Gone, change.Status);
        Assert.Null(await kit.AlertAsync());
    }

    [Fact]
    public async Task The_filter_narrows_by_kind()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        kit.PlantRootKey();
        kit.Files.Write("/etc/cron.d/x", "* * * * * root /tmp/x\n");
        await kit.CheckAsync();

        var cron = await kit.ReportAsync(new ServerChangesQuery(Kind: ServerChangeKind.Cron));
        var keys = await kit.ReportAsync(new ServerChangesQuery(Kind: ServerChangeKind.SshKey));

        Assert.Equal(ServerChangeKind.Cron, Assert.Single(cron.Changes).Kind);
        Assert.Equal(ServerChangeKind.SshKey, Assert.Single(keys.Changes).Kind);
        Assert.Equal(AlertSeverity.Critical, (await kit.AlertAsync())!.Severity);
    }

    [Fact]
    public async Task Pages_go_back_with_before_id()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        for (var i = 0; i < 3; i++)
        {
            kit.Files.Write($"/etc/cron.d/job{i}", $"* * * * * root /bin/true {i}\n");
        }

        await kit.CheckAsync();
        var first = await kit.ReportAsync(new ServerChangesQuery(Limit: 2));
        var second = await kit.ReportAsync(new ServerChangesQuery(Limit: 2, BeforeId: first.NextBeforeId));

        Assert.Equal(2, first.Changes.Length);
        Assert.Single(second.Changes);
        Assert.Null(second.NextBeforeId);
        Assert.True(first.Changes[^1].Id > second.Changes[0].Id);
    }

    [Fact]
    public async Task A_quick_check_skips_files_whose_stamps_did_not_move_and_a_full_one_reads_them()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();

        Assert.Equal(0, await kit.CheckAsync(CheckScope.Quick));
        Assert.Equal(0, await kit.CheckAsync(CheckScope.Full));
    }

    [Fact]
    public async Task A_new_suid_file_is_found_only_by_a_check_that_walks()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        kit.Tick();
        kit.Files.Write("/tmp/.rootshell", "ELF", 0b100_111_101_101);

        var quick = await kit.CheckAsync(CheckScope.Full);
        var walked = await kit.CheckAsync(CheckScope.Walk);

        Assert.Equal((0, 1), (quick, walked));
        Assert.Equal("New SUID file /tmp/.rootshell (owner root, mode 4755)", Assert.Single((await kit.ReportAsync()).Changes).Summary);
    }

    [Fact]
    public async Task A_path_marker_written_before_the_file_makes_the_change_runovas_own()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        const string Unit = "[Unit]\nDescription=cloudflared\n";
        kit.Tick();
        kit.Expected.ExpectFile("/etc/systemd/system/cloudflared.service", System.Text.Encoding.UTF8.GetBytes(Unit), "Runova wrote cloudflared's unit");
        kit.Tick();
        kit.Files.Write("/etc/systemd/system/cloudflared.service", Unit);

        var found = await kit.CheckAsync();

        Assert.Equal(0, found);
        Assert.Empty((await kit.ReportAsync(new ServerChangesQuery(AllStatuses: true))).Changes);
        Assert.Null(await kit.AlertAsync());
        var (action, result, parameters) = Assert.Single(await kit.AuditAsync());
        Assert.Equal(("serverchanges.expected", "success"), (action, result));
        Assert.Contains("New unit cloudflared.service in /etc/systemd/system", parameters, StringComparison.Ordinal);
        Assert.Contains("Runova wrote cloudflared's unit", parameters, StringComparison.Ordinal);
        Assert.Equal(0, await kit.CheckAsync());
    }

    [Fact]
    public async Task A_marker_written_after_the_file_does_not_cover_it()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        const string Unit = "[Service]\nExecStart=/tmp/x\n";
        kit.Tick();
        kit.Files.Write("/etc/systemd/system/x.service", Unit);
        kit.Tick();
        kit.Expected.ExpectFile("/etc/systemd/system/x.service", System.Text.Encoding.UTF8.GetBytes(Unit), "late");

        Assert.Equal(1, await kit.CheckAsync());
    }

    [Fact]
    public async Task A_marker_does_not_hide_someone_elses_edit_of_the_same_file()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        kit.Tick();
        kit.Expected.ExpectFile("/etc/systemd/system/x.service", System.Text.Encoding.UTF8.GetBytes("what runova writes\n"), "Runova");
        kit.Tick();
        kit.Files.Write("/etc/systemd/system/x.service", "what runova writes\nExecStartPost=/tmp/evil\n");

        Assert.Equal(1, await kit.CheckAsync());
        Assert.Empty(await kit.AuditAsync());
    }

    [Fact]
    public async Task A_package_job_makes_new_units_suid_files_and_users_runovas_own()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var engine = kit.Services.GetRequiredService<JobEngine>();
        var files = kit.Files;

        var job = await engine.StartAsync(
            new JobRequest(JobKind.NginxInstall, "Install nginx", [], null, null),
            (_, _) =>
            {
                kit.Tick();
                files.Write("/etc/systemd/system/nginx.service", "[Service]\nExecStart=/usr/sbin/nginx\n");
                files.Write("/usr/bin/newgrp-tool", "ELF", 0b010_111_101_101);
                files.Append("/etc/passwd", "nginx:x:997:997::/var/lib/nginx:/usr/sbin/nologin");
                return Task.CompletedTask;
            },
            Cancel);
        await WaitAsync(engine, job.Id);

        Assert.Equal(0, await kit.CheckAsync());
        Assert.Equal(3, (await kit.AuditAsync()).Count);
        Assert.All(await kit.AuditAsync(), entry => Assert.Contains("Install nginx", entry.Parameters, StringComparison.Ordinal));
    }

    [Fact]
    public async Task A_package_job_does_not_cover_a_new_sudo_member()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var engine = kit.Services.GetRequiredService<JobEngine>();
        var files = kit.Files;

        var job = await engine.StartAsync(
            new JobRequest(JobKind.PackagesUpgrade, "Upgrade packages", [], null, null),
            (_, _) =>
            {
                kit.Tick();
                files.Write("/etc/group", files.Text("/etc/group")!.Replace("sudo:x:27:ubuntu", "sudo:x:27:ubuntu,www-data", StringComparison.Ordinal));
                return Task.CompletedTask;
            },
            Cancel);
        await WaitAsync(engine, job.Id);

        Assert.Equal(1, await kit.CheckAsync());
    }

    [Fact]
    public async Task The_cores_own_unit_written_while_it_was_stopped_is_accepted_with_an_audit_entry()
    {
        await using var kit = await ServerChangesKit.CreateAsync();
        await kit.CheckAsync();
        await using var scope = kit.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Data.CoreDbContext>();

        // The unit as the baseline had it before an update rewrote it with the core down.
        var units = db.ServerBaselines.Single(row => row.Source == "units");
        var items = ServerChangeCodec.ReadItems(units.Items).Select(item => item.Key == "runova-core.service" ? item with { Value = "older" } : item).ToList();
        units.Items = ServerChangeCodec.WriteItems(items);
        units.Stamps = ServerChangeCodec.WriteStamps(new Dictionary<string, string>());
        await db.SaveChangesAsync(Cancel);

        Assert.Equal(0, await kit.CheckAsync());
        Assert.Contains("The core was installed or updated", Assert.Single(await kit.AuditAsync()).Parameters, StringComparison.Ordinal);
    }

    private static async Task WaitAsync(JobEngine engine, Guid id) =>
        Assert.Equal(JobState.Succeeded, (await engine.WhenFinishedAsync(id, Cancel)).State);
}
