using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.ProcessWatch;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// Suspicious processes (T038, D022). Admins read the evidence and the live trees, kill a process,
/// stop its container and mark evidence reviewed. A pid, a start time and a full container id are
/// all that cross: nothing from a command line is ever passed on. Every action is audited, the
/// refusals as Denied.
/// </summary>
internal sealed partial class CoreHub
{
    private const int MaxContainerName = 256;

    [Authorize(Policy = CorePolicies.Admin)]
    public Task<ProcessEvidenceReport> GetProcessEvidence(ProcessEvidenceQuery? query) =>
        processWatch.EvidenceAsync(query, Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Admin)]
    public Task<ProcessTreeInfo> GetContainerProcesses(ContainerProcessesQuery? query)
    {
        if (query?.Container is { Length: 0 or > MaxContainerName })
        {
            throw new HubException("Pick a container by its id or name.");
        }

        return processWatch.TreeAsync(query?.Container, Context.ConnectionAborted);
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<ProcessActionResult> KillProcess(KillProcessRequest request)
    {
        if (request is null || request.Pid <= 0 || request.StartTicks < 0)
        {
            throw new HubException("Pick the process to kill.");
        }

        if (request.Container is not null && !FullContainerId().IsMatch(request.Container))
        {
            throw new HubException("Pick the container by its full id.");
        }

        var resource = await processWatch.ResourceOfAsync(request.Container, Context.ConnectionAborted);
        var parameters = new Dictionary<string, string?>
        {
            ["pid"] = request.Pid.ToString(CultureInfo.InvariantCulture),
            ["start"] = request.StartTicks.ToString(CultureInfo.InvariantCulture),
            ["container"] = request.Container,
            ["evidence"] = request.EvidenceId?.ToString(CultureInfo.InvariantCulture),
        };
        try
        {
            var done = await processWatch.KillAsync(request.Container, request.Pid, request.StartTicks, Context.ConnectionAborted);
            await AuditAsync("processes.kill", AuditResult.Success, resource, parameters);
            return done;
        }
        catch (ProcessActionRefusedException refused)
        {
            parameters["reason"] = refused.Message;
            await AuditAsync("processes.kill", AuditResult.Denied, resource, parameters);
            return new ProcessActionResult([refused.Message], null);
        }
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<ProcessActionResult> StopProcessContainer(StopProcessContainerRequest request)
    {
        if (request?.Container is not { } container || !FullContainerId().IsMatch(container))
        {
            throw new HubException("Pick the container by its full id.");
        }

        var resource = await processWatch.ResourceOfAsync(container, Context.ConnectionAborted);
        var parameters = new Dictionary<string, string?>
        {
            ["container"] = container,
            ["evidence"] = request.EvidenceId?.ToString(CultureInfo.InvariantCulture),
        };
        try
        {
            var done = await processWatch.StopAsync(container, Context.ConnectionAborted);
            await AuditAsync("processes.stop", AuditResult.Success, resource, parameters);
            return done;
        }
        catch (ProcessActionRefusedException refused)
        {
            parameters["reason"] = refused.Message;
            await AuditAsync("processes.stop", AuditResult.Denied, resource, parameters);
            return new ProcessActionResult([refused.Message], null);
        }
    }

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<ProcessEvidenceReport> ReviewProcessEvidence(ReviewProcessEvidenceRequest request)
    {
        if (request?.Ids is not { Length: > 0 and <= ProcessWatchService.MaxReview } || request.Ids.Any(id => id <= 0))
        {
            throw new HubException("Pick the evidence you looked at.");
        }

        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note is { Length: > ProcessWatchModel.MaxNote })
        {
            throw new HubException($"Keep the note under {ProcessWatchModel.MaxNote} characters.");
        }

        var ids = request.Ids.Distinct().ToArray();
        var report = await processWatch.ReviewAsync(ids, note, Caller.UserName ?? "someone", Context.ConnectionAborted);
        await AuditAsync("processes.review", AuditResult.Success, ProcessWatchService.ResourcePrefix + "evidence", new()
        {
            ["ids"] = string.Join(',', ids.Take(50).Select(id => id.ToString(CultureInfo.InvariantCulture))),
            ["note"] = note,
        });
        return report;
    }

    [GeneratedRegex("^[0-9a-f]{64}$", RegexOptions.CultureInvariant)]
    private static partial Regex FullContainerId();
}
