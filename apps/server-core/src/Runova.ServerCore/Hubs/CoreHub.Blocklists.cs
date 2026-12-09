using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// Shared blocklists (T039). Everyone signed in sees the sources and can check an address. Turning
/// a source on makes nginx refuse whole networks on every site, so it takes an Owner with a fresh
/// step-up, as does saving a key; turning one off or downloading again is an Admin's. Every change
/// is audited, the refusals as Denied, and a key never reaches the audit or the answer.
/// </summary>
internal sealed partial class CoreHub
{
    private const int MaxBlocklistId = 64;

    [Authorize(Policy = CorePolicies.Viewer)]
    public Task<BlocklistsInfo> ListBlocklists() => traffic.Blocklists.ListAsync(Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Viewer)]
    public Task<BlocklistAddressCheck> CheckBlocklistAddress(CheckBlocklistAddressRequest request) =>
        traffic.Blocklists.CheckAsync(request?.Address is { Length: <= 100 } address ? address : null, Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Owner)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<BlocklistsResult> EnableBlocklist(BlocklistSourceRequest request)
    {
        var id = BlocklistId(request?.SourceId);
        var result = await traffic.Blocklists.EnableAsync(id, Caller.UserName, Context.ConnectionAborted);
        await AuditTrafficAsync("blocklist.enable", result.Problems, id, []);
        return result;
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<BlocklistsResult> DisableBlocklist(BlocklistSourceRequest request)
    {
        var id = BlocklistId(request?.SourceId);
        var result = await traffic.Blocklists.DisableAsync(id, Context.ConnectionAborted);
        await AuditTrafficAsync("blocklist.disable", result.Problems, id, []);
        return result;
    }

    [Authorize(Policy = CorePolicies.Owner)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<BlocklistsResult> SaveBlocklistKey(SaveBlocklistKeyRequest request)
    {
        var id = BlocklistId(request?.SourceId);
        var result = await traffic.Blocklists.SaveKeyAsync(id, request!.Key, Context.ConnectionAborted);
        await AuditTrafficAsync("blocklist.key", result.Problems, id, new() { ["change"] = string.IsNullOrWhiteSpace(request.Key) ? "removed" : "saved" });
        return result;
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<BlocklistsResult> RefreshBlocklists()
    {
        var result = await traffic.Blocklists.RefreshAsync(Context.ConnectionAborted);
        await AuditTrafficAsync("blocklist.refresh", result.Problems, null, []);
        return result;
    }

    private static string BlocklistId(string? id) =>
        id is { Length: > 0 and <= MaxBlocklistId } ? id : throw new HubException("Pick a blocklist.");
}
