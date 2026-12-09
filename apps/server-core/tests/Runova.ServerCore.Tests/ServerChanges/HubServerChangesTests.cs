using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.DevHost.Fakes;
using Runova.ServerCore.Security;
using Runova.ServerCore.ServerChanges;
using static Runova.ServerCore.Tests.FirewallTestData;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>
/// The Server changes card through a real hub connection (T037): Admins only, a fresh step-up
/// for "This was me" and Undo, an audit row for each, the app's own key safe from Undo, and
/// Runova's own SSH and firewall changes audited without an alert.
/// </summary>
public sealed class HubServerChangesTests
{
    private static CancellationToken Cancel => ServerChangesKit.Cancel;

    private static Task<ServerChangesReport> ReportAsync(HubConnection hub, ServerChangesQuery? query = null) =>
        hub.InvokeAsync<ServerChangesReport>(nameof(ICoreHub.GetServerChanges), query ?? new ServerChangesQuery(), Cancel);

    [Theory]
    [InlineData(CoreRoles.Viewer)]
    [InlineData(CoreRoles.Operator)]
    public async Task Roles_below_admin_cannot_read_the_card(string role)
    {
        await using var kit = await ServerChangesKit.CreateAsync(role);
        await using var hub = await kit.ConnectAsync(stepUp: true);

        var refused = await Assert.ThrowsAsync<HubException>(() => ReportAsync(hub));

        Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task An_admin_checks_now_and_accepts_only_after_a_step_up_with_an_audit_row()
    {
        await using var kit = await ServerChangesKit.CreateAsync();
        await using var hub = await kit.ConnectAsync(stepUp: false);
        await hub.InvokeAsync<ServerChangesReport>(nameof(ICoreHub.CheckServerChanges), Cancel);
        kit.PlantRootKey();
        kit.Tick();

        var checkedNow = await hub.InvokeAsync<ServerChangesReport>(nameof(ICoreHub.CheckServerChanges), Cancel);
        var change = Assert.Single(checkedNow.Changes);
        var request = new AcceptServerChangesRequest([change.Id], "my laptop");
        var noStepUp = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.AcceptServerChanges), request, Cancel));
        await hub.InvokeAsync<StepUpResponse>(nameof(ICoreHub.StepUp), new StepUpRequest(AuthHarness.Password), Cancel);
        var accepted = await hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.AcceptServerChanges), request, Cancel);
        var twice = await hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.AcceptServerChanges), request, Cancel);

        Assert.Contains("unauthorized", noStepUp.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Empty(accepted.Problems);
        Assert.Empty(accepted.Report.Changes);
        Assert.Equal(["Those changes are no longer waiting."], twice.Problems);
        var audit = await kit.AuditAsync();
        Assert.Equal(["serverchanges.accept:success", "serverchanges.accept:failed"], audit.Select(e => $"{e.Action}:{e.Result}"));
        Assert.Contains("my laptop", audit[0].Parameters, StringComparison.Ordinal);
        Assert.Contains("New SSH key for root", audit[0].Parameters, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Accept_checks_what_it_is_given()
    {
        await using var kit = await ServerChangesKit.CreateAsync();
        await using var hub = await kit.ConnectAsync(stepUp: true);

        await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.AcceptServerChanges), new AcceptServerChangesRequest([]), Cancel));
        await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.AcceptServerChanges), new AcceptServerChangesRequest([1], new string('x', 501)), Cancel));
    }

    [Fact]
    public async Task Undo_needs_a_step_up_removes_the_key_and_is_audited()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        await using var hub = await kit.ConnectAsync(stepUp: false);
        var key = kit.PlantRootKey();
        await kit.CheckAsync(CheckScope.Quick);
        var change = Assert.Single((await ReportAsync(hub)).Changes);

        await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.UndoServerChange), new UndoServerChangeRequest(change.Id), Cancel));
        await hub.InvokeAsync<StepUpResponse>(nameof(ICoreHub.StepUp), new StepUpRequest(AuthHarness.Password), Cancel);
        var undone = await hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.UndoServerChange), new UndoServerChangeRequest(change.Id), Cancel);

        Assert.Empty(undone.Problems);
        Assert.Empty(undone.Report.Changes);
        Assert.DoesNotContain(key, kit.Files.Text("/root/.ssh/authorized_keys"), StringComparison.Ordinal);
        var (action, result, parameters) = Assert.Single(await kit.AuditAsync());
        Assert.Equal(("serverchanges.undo", "success"), (action, result));
        Assert.Contains("/root/.ssh/authorized_keys", parameters, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Undo_refuses_the_key_the_callers_ssh_connection_signed_in_with()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        await using var hub = await kit.ConnectAsync(stepUp: true);
        var key = kit.PlantRootKey();
        kit.Services.GetRequiredService<FakeSshLoginLog>().KeyFingerprint = TestKeys.Fingerprint(key);
        await kit.CheckAsync(CheckScope.Quick);
        var change = Assert.Single((await ReportAsync(hub)).Changes);

        var refused = await hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.UndoServerChange), new UndoServerChangeRequest(change.Id), Cancel);

        Assert.Contains("the app signs in", Assert.Single(refused.Problems), StringComparison.Ordinal);
        Assert.Contains(key, kit.Files.Text("/root/.ssh/authorized_keys"), StringComparison.Ordinal);
        Assert.Equal("serverchanges.undo:denied", Assert.Single(await kit.AuditAsync()) is var e ? $"{e.Action}:{e.Result}" : null);
    }

    [Fact]
    public async Task Undo_refuses_the_key_the_app_says_it_uses()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        await using var hub = await kit.ConnectAsync(stepUp: true);
        var key = kit.PlantRootKey();
        await kit.CheckAsync(CheckScope.Quick);
        var change = Assert.Single((await ReportAsync(hub)).Changes);

        var refused = await hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.UndoServerChange), new UndoServerChangeRequest(change.Id, TestKeys.Fingerprint(key)), Cancel);
        var garbage = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<ServerChangesActionResult>(nameof(ICoreHub.UndoServerChange), new UndoServerChangeRequest(change.Id, "MD5:aa"), Cancel));

        Assert.Single(refused.Problems);
        Assert.Contains("not one the core can read", garbage.Message, StringComparison.Ordinal);
        Assert.Contains(key, kit.Files.Text("/root/.ssh/authorized_keys"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Runova_changing_sshd_is_audited_and_raises_no_alert()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync(CoreRoles.Owner);
        await using var hub = await kit.ConnectAsync(stepUp: true);
        kit.Tick();

        var change = await hub.InvokeAsync<SshHardeningChangeInfo>(nameof(ICoreHub.ApplySshHardening), new SshHardeningRequest(DisablePasswordLogin: true, RestrictRootLogin: false), Cancel);
        await kit.CheckAsync(CheckScope.Quick);
        kit.Tick();
        await hub.InvokeAsync<SshHardeningChangeInfo>(nameof(ICoreHub.RevertSshHardening), change.Id, Cancel);
        await kit.CheckAsync(CheckScope.Quick);

        Assert.Empty((await kit.ReportAsync(new ServerChangesQuery(AllStatuses: true))).Changes);
        Assert.Null(await kit.AlertAsync());
        var expected = await kit.AuditAsync();
        Assert.Equal(2, expected.Count);
        Assert.All(expected, entry => Assert.Equal("serverchanges.expected", entry.Action));
        Assert.Contains("New SSH server setting in /etc/ssh/sshd_config.d/00-runova.conf", expected[0].Parameters, StringComparison.Ordinal);
        Assert.Contains("removed from /etc/ssh/sshd_config.d/00-runova.conf", expected[1].Parameters, StringComparison.Ordinal);
        Assert.Contains(await kit.AuditAsync("ssh."), entry => entry.Result == "success");
    }

    [Fact]
    public async Task Someone_else_changing_sshd_raises_the_alert()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        kit.Tick();
        kit.Files.Write("/etc/ssh/sshd_config.d/00-runova.conf", "PasswordAuthentication yes\n");

        await kit.CheckAsync(CheckScope.Quick);

        Assert.NotNull(await kit.AlertAsync());
    }

    [Fact]
    public async Task Runova_changing_the_firewall_is_audited_and_raises_no_alert()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        await using var hub = await kit.ConnectAsync(stepUp: true);

        await hub.InvokeAsync<FirewallChangeSetInfo>(nameof(ICoreHub.ApplyFirewallChanges), new FirewallChangeRequest([Add(Tcp(8080))]), Cancel);
        await kit.CheckAsync();

        Assert.Contains(await kit.AuditAsync("firewall."), entry => entry is { Action: "firewall.apply", Result: "success" });
        Assert.Empty((await kit.ReportAsync(new ServerChangesQuery(AllStatuses: true))).Changes);
        Assert.Null(await kit.AlertAsync());
    }

    [Fact]
    public void The_system_file_writer_leaves_a_marker_only_for_watched_places()
    {
        var data = Directory.CreateTempSubdirectory("expected-");
        var root = Directory.CreateTempSubdirectory("system-");
        try
        {
            Directory.CreateDirectory(Path.Combine(root.FullName, "etc", "systemd", "system"));
            Directory.CreateDirectory(Path.Combine(root.FullName, "etc", "ufw"));
            var expected = new ExpectedServerChanges(data.FullName, TimeProvider.System);
            var files = new ExpectingSystemFiles(new Platform.SystemFiles(root.FullName), expected);

            files.WriteText("/etc/ufw/user.rules", "rules", UnixFileMode.UserRead);
            files.WriteText("/etc/systemd/system/cloudflared.service", "[Unit]\n", UnixFileMode.UserRead);

            var marker = Assert.Single(expected.All());
            Assert.Equal(("/etc/systemd/system/cloudflared.service", ExpectedServerChanges.HashOf("[Unit]\n")), (marker.Path, marker.Sha256));
        }
        finally
        {
            data.Delete(recursive: true);
            root.Delete(recursive: true);
        }
    }

    [Theory]
    [InlineData("/root/.ssh/authorized_keys", true)]
    [InlineData("/home/bob/.ssh/authorized_keys2", true)]
    [InlineData("/etc/cron.d/x", true)]
    [InlineData("/etc/ssh/sshd_config.d/00-runova.conf", true)]
    [InlineData("/etc/ld.so.preload", true)]
    [InlineData("/etc/ufw/user.rules", false)]
    [InlineData("/etc/apt/sources.list.d/docker.list", false)]
    public void Watched_paths_are_known(string path, bool watched) => Assert.Equal(watched, WatchedPaths.IsWatched(path));
}
