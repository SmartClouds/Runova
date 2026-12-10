using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// The firewall for requests (T041). Every role reads its state and what it found; installing it
/// is an Admin's, like installing nginx. Turning it on for a site is part of saving the site.
/// </summary>
internal sealed partial class CoreHub
{
    [Authorize(Policy = CorePolicies.Viewer)]
    public async Task<WafStatus> GetWafStatus()
    {
        var (_, layout) = await web.Sites.InspectAsync(Context.ConnectionAborted);
        return await web.Waf.StatusAsync(layout, Context.ConnectionAborted);
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public Task<JobInfo> InstallWaf() =>
        StartJobAsync("waf.install", () => web.Jobs.InstallWafAsync(Caller, Context.ConnectionAborted));

    [Authorize(Policy = CorePolicies.Viewer)]
    public async Task<WafFindings> GetWafFindings(string siteId)
    {
        if (!NginxValidator.IsId(siteId))
        {
            throw new HubException("There is no such site.");
        }

        return await web.WafFindings.GetAsync(siteId, Context.ConnectionAborted);
    }
}
