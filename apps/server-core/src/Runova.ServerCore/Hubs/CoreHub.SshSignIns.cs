using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// SSH sign-ins (T033). Every role reads them. The settings decide whether anyone hears about a
/// sign-in, and "never" or a wide trusted range would hide a break-in, so they are an Owner's call
/// with a step-up, audited.
/// </summary>
internal sealed partial class CoreHub
{
    [Authorize(Policy = CorePolicies.Viewer)]
    public Task<SshSignInsInfo> ListSshSignIns(SshSignInsQuery query) =>
        security.Guard.SignIns.ListAsync(query, Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Owner)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<SshSignInSaveResult> SaveSshSignInSettings(SaveSshSignInSettingsRequest request)
    {
        if (request is null)
        {
            throw new HubException("Nothing to save.");
        }

        var result = await security.Guard.SignIns.SaveSettingsAsync(request, Caller.UserName, Context.ConnectionAborted);
        await AuditGuardAsync("sshsignin.save", result.Problems, new()
        {
            ["notify"] = request.Notify.ToString(),
            ["trusted"] = result.Problems.Length == 0
                ? string.Join(' ', result.Settings.Trusted)
                : $"{(request.Trusted?.Length ?? 0).ToString(CultureInfo.InvariantCulture)} entries",
            ["keepDays"] = request.KeepDays.ToString(CultureInfo.InvariantCulture),
        });
        return result;
    }
}
