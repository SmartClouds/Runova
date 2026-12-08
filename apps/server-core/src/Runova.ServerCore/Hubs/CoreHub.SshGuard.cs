using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// The SSH guard (T031). Every role reads the attempts and blocks. Admins block, unblock and set the
/// guard up. Auto-block lets the core block addresses by itself, so it is an Owner's call with a
/// step-up. Blocks are audited by the guard itself (with the caller), settings here.
/// </summary>
internal sealed partial class CoreHub
{
    [Authorize(Policy = CorePolicies.Viewer)]
    public Task<SshAttemptsInfo> GetSshAttempts() => security.Guard.Guard.AttemptsAsync(Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Viewer)]
    public Task<SshBlockInfo[]> ListSshBlocks() => security.Guard.Blocks.ListAsync(Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<BlockSshAddressResult> BlockSshAddress(BlockSshAddressRequest request)
    {
        var caller = await traffic.App.OfAsync(Context, Context.ConnectionAborted);
        var settings = await security.Guard.Guard.SettingsAsync(Context.ConnectionAborted);
        return await security.Guard.Blocks.BlockAsync(request, settings.BlockMinutes, SshActor, caller, Context.ConnectionAborted);
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public Task<string[]> UnblockSshAddress(long blockId) =>
        security.Guard.Blocks.UnblockAsync(blockId, SshActor, forgive: false, Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Admin)]
    public Task<string[]> ForgiveSshAddress(long blockId) =>
        security.Guard.Blocks.UnblockAsync(blockId, SshActor, forgive: true, Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<SshGuardSaveResult> SaveSshGuardSettings(SaveSshGuardSettingsRequest request)
    {
        if (request is null)
        {
            throw new HubException("Nothing to save.");
        }

        var result = await security.Guard.Guard.SaveSettingsAsync(request, Caller.UserName, Context.ConnectionAborted);
        await AuditGuardAsync("sshguard.save", result.Problems, new()
        {
            ["enabled"] = request.Enabled.ToString(),
            ["attempts"] = request.Attempts.ToString(CultureInfo.InvariantCulture),
            ["windowMinutes"] = request.WindowMinutes.ToString(CultureInfo.InvariantCulture),
            ["blockMinutes"] = request.BlockMinutes.ToString(CultureInfo.InvariantCulture),
        });
        return result;
    }

    [Authorize(Policy = CorePolicies.Owner)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<SshGuardSaveResult> SaveSshAutoBlock(bool autoBlock)
    {
        var result = await security.Guard.Guard.SaveAutoBlockAsync(autoBlock, Caller.UserName, Context.ConnectionAborted);
        await AuditGuardAsync("sshguard.autoblock", result.Problems, new() { ["enabled"] = autoBlock.ToString() });
        return result;
    }

    private SshBlockActor SshActor => new(Caller.UserName, UserId, DeviceId, PeerUid());

    private Task AuditGuardAsync(string action, string[] problems, Dictionary<string, string?> parameters)
    {
        if (problems.Length > 0)
        {
            parameters["reason"] = string.Join(' ', problems);
        }

        return AuditAsync(action, problems.Length == 0 ? AuditResult.Success : AuditResult.Denied, null, parameters);
    }
}
