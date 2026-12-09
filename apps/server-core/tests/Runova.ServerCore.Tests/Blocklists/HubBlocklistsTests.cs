using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>
/// T039 through the hub: every role sees the lists and checks an address, turning a source on and
/// saving a key take an Owner with a step-up, turning one off and downloading again an Admin, and
/// every change is audited without the key.
/// </summary>
public sealed class HubBlocklistsTests
{
    private const string Key = "c0ffee0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static BlocklistSourceRequest FireHol => new("firehol-level1");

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

    private static async Task<List<(string Action, string Result, string? Target, string? Parameters)>> AuditAsync(AuthHarness harness)
    {
        await using var scope = harness.Services.CreateAsyncScope();
        var rows = await scope.ServiceProvider.GetRequiredService<CoreDbContext>().AuditEvents
            .Where(e => e.Action.StartsWith("blocklist."))
            .OrderBy(e => e.Id)
            .ToListAsync(Cancel);
        return [.. rows.Select(e => (e.Action, e.Result, e.Target, e.Parameters))];
    }

    [Fact]
    public async Task A_viewer_sees_the_lists_and_checks_an_address_but_changes_nothing()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Viewer, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var info = await hub.InvokeAsync<BlocklistsInfo>(nameof(ICoreHub.ListBlocklists), Cancel);
        var check = await hub.InvokeAsync<BlocklistAddressCheck>(nameof(ICoreHub.CheckBlocklistAddress), new CheckBlocklistAddressRequest("1.10.16.7"), Cancel);
        var refusals = new[]
        {
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), FireHol, Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.DisableBlocklist), FireHol, Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.SaveBlocklistKey), new SaveBlocklistKeyRequest("abuseipdb", Key), Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.RefreshBlocklists), Cancel)),
        };

        Assert.Equal(3, info.Sources.Length);
        Assert.Empty(check.Matches);
        Assert.All(refusals, refused => Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task An_admin_cannot_turn_a_source_on_even_with_a_step_up()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var enable = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), FireHol, Cancel));
        var key = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.SaveBlocklistKey), new SaveBlocklistKeyRequest("abuseipdb", Key), Cancel));
        var disabled = await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.DisableBlocklist), FireHol, Cancel);
        var refreshed = await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.RefreshBlocklists), Cancel);

        Assert.Contains("unauthorized", enable.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("unauthorized", key.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Empty(disabled.Problems);
        Assert.Empty(refreshed.Problems);
        Assert.Equal([("blocklist.disable", "success"), ("blocklist.refresh", "success")], (await AuditAsync(harness)).Select(a => (a.Action, a.Result)));
    }

    [Fact]
    public async Task An_owner_needs_a_fresh_step_up_to_turn_a_source_on()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: false);

        var refused = await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), FireHol, Cancel));

        Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase);
        Assert.False((await hub.InvokeAsync<BlocklistsInfo>(nameof(ICoreHub.ListBlocklists), Cancel)).Sources.Single(s => s.Id == "firehol-level1").Enabled);
    }

    [Fact]
    public async Task An_owner_with_a_step_up_turns_a_source_on_and_nginx_refuses_its_networks()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var result = await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), FireHol, Cancel);
        var check = await hub.InvokeAsync<BlocklistAddressCheck>(nameof(ICoreHub.CheckBlocklistAddress), new CheckBlocklistAddressRequest("1.10.16.7"), Cancel);

        Assert.Empty(result.Problems);
        var firehol = result.Blocklists.Sources.Single(s => s.Id == "firehol-level1");
        Assert.Equal((true, BlocklistState.Ok, 29), (firehol.Enabled, firehol.State, firehol.InUse));
        Assert.Equal(new BlocklistMatch("firehol-level1", "FireHOL level 1", "1.10.16.0/20", true, null), Assert.Single(check.Matches));
        var machine = harness.Services.GetRequiredService<SimulatedNginxMachine>();
        Assert.Contains("1.10.16.0/20 1;", machine.Text(NginxLayout.Debian.ListsFile), StringComparison.Ordinal);
        Assert.Equal([("blocklist.enable", "success", "firehol-level1")], (await AuditAsync(harness)).Select(a => (a.Action, a.Result, a.Target)));
    }

    [Fact]
    public async Task The_key_is_saved_with_a_step_up_and_never_audited_or_sent_back()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var saved = await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.SaveBlocklistKey), new SaveBlocklistKeyRequest("abuseipdb", Key), Cancel);
        var enabled = await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), new BlocklistSourceRequest("abuseipdb"), Cancel);

        Assert.Empty(saved.Problems);
        Assert.Empty(enabled.Problems);
        Assert.True(enabled.Blocklists.Sources.Single(s => s.Id == "abuseipdb").HasKey);
        Assert.DoesNotContain(Key, JsonSerializer.Serialize(saved), StringComparison.Ordinal);
        Assert.DoesNotContain(Key, JsonSerializer.Serialize(enabled), StringComparison.Ordinal);
        var audit = await AuditAsync(harness);
        Assert.Equal(["blocklist.key", "blocklist.enable"], audit.Select(a => a.Action));
        Assert.All(audit, entry => Assert.DoesNotContain(Key, entry.Parameters, StringComparison.Ordinal));
        Assert.Contains("saved", audit[0].Parameters, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Turning_on_a_source_that_needs_a_key_without_one_is_refused_and_audited_as_denied()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        var result = await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), new BlocklistSourceRequest("abuseipdb"), Cancel);

        Assert.NotEmpty(result.Problems);
        Assert.Equal([("blocklist.enable", "denied")], (await AuditAsync(harness)).Select(a => (a.Action, a.Result)));
    }

    [Theory]
    [InlineData("")]
    [InlineData("'; DROP TABLE BlocklistSources; --")]
    [InlineData("' OR '1'='1")]
    public async Task A_source_id_that_is_not_one_changes_nothing(string id)
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Owner, fakeClock: false);
        await using var hub = await ConnectAsync(harness, stepUp: true);

        if (id.Length == 0)
        {
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), new BlocklistSourceRequest(id), Cancel));
        }
        else
        {
            Assert.NotEmpty((await hub.InvokeAsync<BlocklistsResult>(nameof(ICoreHub.EnableBlocklist), new BlocklistSourceRequest(id), Cancel)).Problems);
        }

        await using var scope = harness.Services.CreateAsyncScope();
        Assert.Empty(await scope.ServiceProvider.GetRequiredService<CoreDbContext>().BlocklistSources.ToListAsync(Cancel));
    }
}
