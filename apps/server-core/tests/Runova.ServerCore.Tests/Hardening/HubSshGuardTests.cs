using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The SSH guard through the hub (T031): every role reads, Admins block, unblock and set the guard
/// up, auto-block is an Owner's call with a step-up, nobody blocks the address they are connected
/// from, and every change is audited.
/// </summary>
public sealed class HubSshGuardTests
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
            .Where(e => e.Action.StartsWith("ssh.") || e.Action.StartsWith("sshguard."))
            .OrderBy(e => e.Id)
            .Select(e => e.Action + ":" + e.Result)
            .ToListAsync(Cancel);
    }

    [Fact]
    public async Task A_viewer_reads_the_attempts_and_blocks_and_changes_nothing()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Viewer, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);
        var log = harness.Services.GetRequiredService<FakeSshLog>();
        log.Fail("198.51.100.24", "root", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), count: 3);
        await harness.Services.GetRequiredService<SshGuard>().TickAsync(Cancel);

        var attempts = await hub.InvokeAsync<SshAttemptsInfo>(nameof(ICoreHub.GetSshAttempts), Cancel);
        var blocks = await hub.InvokeAsync<SshBlockInfo[]>(nameof(ICoreHub.ListSshBlocks), Cancel);
        var refusals = new[]
        {
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlockSshAddressResult>(nameof(ICoreHub.BlockSshAddress), new BlockSshAddressRequest("198.51.100.24"), Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<string[]>(nameof(ICoreHub.UnblockSshAddress), 1L, Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<string[]>(nameof(ICoreHub.ForgiveSshAddress), 1L, Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshGuardSettings), new SaveSshGuardSettingsRequest(true, 5, 10, 60), Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshAutoBlock), true, Cancel)),
        };

        Assert.Equal(3, attempts.Last24Hours);
        Assert.Equal("root", Assert.Single(attempts.Users).UserName);
        Assert.True(attempts.PasswordsAccepted);
        Assert.Equal((FirewallBackendKind.Ufw, true), (attempts.Firewall, attempts.FirewallActive));
        Assert.Empty(blocks);
        Assert.All(refusals, refused => Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task An_admin_sets_the_guard_up_but_cannot_turn_auto_block_on()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var refused = await hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshGuardSettings), new SaveSshGuardSettingsRequest(true, 1, 10, 60), Cancel);
        var saved = await hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshGuardSettings), new SaveSshGuardSettingsRequest(true, 5, 15, 90), Cancel);
        var noAutoBlock = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshAutoBlock), true, Cancel));

        Assert.NotEmpty(refused.Problems);
        Assert.Equal((5, 15, 90, false), (saved.Settings.Attempts, saved.Settings.WindowMinutes, saved.Settings.BlockMinutes, saved.Settings.AutoBlock));
        Assert.Contains("unauthorized", noAutoBlock.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(["sshguard.save:denied", "sshguard.save:success"], await AuditAsync(harness));
    }

    [Fact]
    public async Task An_owner_turns_auto_block_on_only_after_a_step_up()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: false);

        var noStepUp = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshAutoBlock), true, Cancel));
        await hub.InvokeAsync<StepUpResponse>(nameof(ICoreHub.StepUp), new StepUpRequest(AuthHarness.Password), Cancel);
        var saved = await hub.InvokeAsync<SshGuardSaveResult>(nameof(ICoreHub.SaveSshAutoBlock), true, Cancel);

        Assert.Contains("unauthorized", noStepUp.Message, StringComparison.OrdinalIgnoreCase);
        Assert.True(saved.Settings.AutoBlock);
        Assert.Equal(["sshguard.autoblock:success"], await AuditAsync(harness));
    }

    [Fact]
    public async Task Blocking_refuses_the_callers_own_address_blocks_another_at_the_firewall_and_lets_it_back()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: false);
        var firewall = harness.Services.GetRequiredService<FakeFirewallBackend>();

        var own = await hub.InvokeAsync<BlockSshAddressResult>(nameof(ICoreHub.BlockSshAddress), new BlockSshAddressRequest(FirewallTestData.App.ToString()), Cancel);
        var other = await hub.InvokeAsync<BlockSshAddressResult>(nameof(ICoreHub.BlockSshAddress), new BlockSshAddressRequest("198.51.100.7", 30, "Guessing"), Cancel);
        var listed = await hub.InvokeAsync<SshBlockInfo[]>(nameof(ICoreHub.ListSshBlocks), Cancel);
        var blockedRule = firewall.State.Rules.Single(rule => rule.Source == System.Net.IPNetwork.Parse("198.51.100.7/32"));
        var shown = (await harness.Services.GetRequiredService<FirewallManager>().StatusAsync(Cancel)).Rules.Single(rule => rule.Source == "198.51.100.7");
        var unblocked = await hub.InvokeAsync<string[]>(nameof(ICoreHub.UnblockSshAddress), other.Blocked!.Id, Cancel);
        var missing = await hub.InvokeAsync<string[]>(nameof(ICoreHub.UnblockSshAddress), other.Blocked.Id, Cancel);

        Assert.NotEmpty(own.Problems);
        Assert.Empty(other.Problems);
        Assert.Equal(("198.51.100.7", "Guessing"), (Assert.Single(listed).Address, listed[0].Reason));
        Assert.Equal(FirewallAction.Deny, blockedRule.Action);
        Assert.False(shown.Editable);
        Assert.Empty(unblocked);
        Assert.DoesNotContain(firewall.State.Rules, rule => rule.Source == System.Net.IPNetwork.Parse("198.51.100.7/32"));
        Assert.Equal(["There is no such block."], missing);
        Assert.Equal(["ssh.block:denied", "ssh.block:success", "ssh.unblock:success", "ssh.unblock:failed"], await AuditAsync(harness));
    }

    [Fact]
    public async Task An_admin_forgives_an_ssh_block_which_lets_it_back_and_is_audited()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: false);
        var firewall = harness.Services.GetRequiredService<FakeFirewallBackend>();

        var other = await hub.InvokeAsync<BlockSshAddressResult>(nameof(ICoreHub.BlockSshAddress), new BlockSshAddressRequest("198.51.100.7", 30, "Guessing"), Cancel);
        var forgiven = await hub.InvokeAsync<string[]>(nameof(ICoreHub.ForgiveSshAddress), other.Blocked!.Id, Cancel);
        var missing = await hub.InvokeAsync<string[]>(nameof(ICoreHub.ForgiveSshAddress), other.Blocked.Id, Cancel);

        Assert.Empty(forgiven);
        Assert.DoesNotContain(firewall.State.Rules, rule => rule.Source == System.Net.IPNetwork.Parse("198.51.100.7/32"));
        Assert.Equal(["There is no such block."], missing);
        Assert.Equal(["ssh.block:success", "ssh.forgive:success", "ssh.forgive:failed"], await AuditAsync(harness));
    }
}
