using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// SSH sign-ins through the hub (T033): the guard's reader feeds the recorder, every role reads the
/// list, and only an Owner after a step-up changes who hears about a sign-in, audited.
/// </summary>
public sealed class HubSshSignInsTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<HubConnection> ConnectAsync(AuthHarness harness, bool stepUp)
    {
        var signedIn = await harness.SignInAsync();
        var hub = harness.Hub(signedIn.AccessToken);
        await hub.StartAsync(Cancel);
        if (stepUp)
        {
            await hub.InvokeAsync<StepUpResponse>(nameof(ICoreHub.StepUp), new StepUpRequest(AuthHarness.Password), Cancel);
        }

        return hub;
    }

    private static async Task<List<string>> AuditAsync(AuthHarness harness)
    {
        await using var scope = harness.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<CoreDbContext>().AuditEvents
            .Where(e => e.Action.StartsWith("sshsignin."))
            .OrderBy(e => e.Id)
            .Select(e => e.Action + ":" + e.Result)
            .ToListAsync(Cancel);
    }

    [Fact]
    public async Task A_sign_in_the_guard_reads_is_listed_for_a_viewer_who_cannot_change_the_settings()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Viewer, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);
        var guard = harness.Services.GetRequiredService<SshGuard>();
        await guard.TickAsync(Cancel);
        harness.Services.GetRequiredService<FakeSshLog>().Accept("198.51.100.24", "deploy", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        await guard.TickAsync(Cancel);

        var listed = await hub.InvokeAsync<SshSignInsInfo>(nameof(ICoreHub.ListSshSignIns), new SshSignInsQuery(), Cancel);
        var one = await hub.InvokeAsync<SshSignInsInfo>(nameof(ICoreHub.ListSshSignIns), new SshSignInsQuery("198.51.100.24", 5), Cancel);
        var refused = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshSignInSaveResult>(
            nameof(ICoreHub.SaveSshSignInSettings),
            new SaveSshSignInSettingsRequest(SshSignInNotify.Never, [], 90),
            Cancel));

        var signIn = Assert.Single(listed.Items);
        Assert.Equal(("deploy", "publickey", "198.51.100.24", SshSignInPlace.FirstEver), (signIn.User, signIn.Method, signIn.Address, signIn.Place));
        Assert.Equal(signIn, Assert.Single(one.Items));
        Assert.Equal(SshSignInNotify.NewPlaces, listed.Settings.Notify);
        Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task An_admin_cannot_quiet_sign_ins()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var refused = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshSignInSaveResult>(
            nameof(ICoreHub.SaveSshSignInSettings),
            new SaveSshSignInSettingsRequest(SshSignInNotify.Never, [], 90),
            Cancel));

        Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Empty(await AuditAsync(harness));
    }

    [Fact]
    public async Task An_owner_changes_the_settings_only_after_a_step_up_and_each_save_is_audited()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: false);
        var request = new SaveSshSignInSettingsRequest(SshSignInNotify.Every, ["203.0.113.0/24"], 30);

        var noStepUp = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshSignInSaveResult>(nameof(ICoreHub.SaveSshSignInSettings), request, Cancel));
        await hub.InvokeAsync<StepUpResponse>(nameof(ICoreHub.StepUp), new StepUpRequest(AuthHarness.Password), Cancel);
        var bad = await hub.InvokeAsync<SshSignInSaveResult>(nameof(ICoreHub.SaveSshSignInSettings), request with { KeepDays = 1 }, Cancel);
        var saved = await hub.InvokeAsync<SshSignInSaveResult>(nameof(ICoreHub.SaveSshSignInSettings), request, Cancel);

        Assert.Contains("unauthorized", noStepUp.Message, StringComparison.OrdinalIgnoreCase);
        Assert.NotEmpty(bad.Problems);
        Assert.Equal((SshSignInNotify.Every, 30), (saved.Settings.Notify, saved.Settings.KeepDays));
        Assert.Equal(["203.0.113.0/24"], saved.Settings.Trusted);
        Assert.Equal(["sshsignin.save:denied", "sshsignin.save:success"], await AuditAsync(harness));
    }
}
