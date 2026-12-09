using System.Globalization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Security;
using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// The Server changes card (T037). Admins read what changed and check now. Saying "This was me"
/// and undoing an added SSH key change what the core trusts, so both need a fresh step-up, and
/// both land in the audit trail, refusals included.
/// </summary>
internal sealed partial class CoreHub
{
    private const int MaxFingerprint = 100;

    [Authorize(Policy = CorePolicies.Admin)]
    public Task<ServerChangesReport> GetServerChanges(ServerChangesQuery? query) =>
        serverChanges.Changes.ReportAsync(query, Context.ConnectionAborted);

    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<ServerChangesReport> CheckServerChanges()
    {
        await serverChanges.Changes.CheckAsync(CheckScope.Everything, Context.ConnectionAborted);
        return await serverChanges.Changes.ReportAsync(null, Context.ConnectionAborted);
    }

    [Authorize(Policy = CorePolicies.Admin)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<ServerChangesActionResult> AcceptServerChanges(AcceptServerChangesRequest request)
    {
        if (request?.Ids is not { Length: > 0 and <= ServerChangesService.MaxAccept })
        {
            throw new HubException("Pick the changes that were you.");
        }

        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note is { Length: > ServerChangesModel.MaxNote })
        {
            throw new HubException($"Keep the note under {ServerChangesModel.MaxNote} characters.");
        }

        var accepted = await serverChanges.Changes.AcceptAsync(request.Ids.Distinct().ToArray(), note, Caller.UserName ?? "someone", Context.ConnectionAborted);
        var problems = new List<string>();
        if (accepted.Count < request.Ids.Distinct().Count())
        {
            problems.Add(accepted.Count == 0
                ? "Those changes are no longer waiting."
                : string.Create(CultureInfo.InvariantCulture, $"{request.Ids.Distinct().Count() - accepted.Count} of the changes were no longer waiting."));
        }

        await AuditAsync("serverchanges.accept", accepted.Count > 0 ? AuditResult.Success : AuditResult.Failed, ServerChangesService.Resource, new()
        {
            ["changes"] = string.Join('\n', accepted.Take(50).Select(row => row.Summary)),
            ["count"] = accepted.Count.ToString(CultureInfo.InvariantCulture),
            ["note"] = note,
        });
        return new ServerChangesActionResult([.. problems], await serverChanges.Changes.ReportAsync(null, Context.ConnectionAborted));
    }

    [Authorize(Policy = CorePolicies.Admin)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<ServerChangesActionResult> UndoServerChange(UndoServerChangeRequest request)
    {
        if (request is null || request.Id <= 0)
        {
            throw new HubException("Pick the key to remove.");
        }

        var appKeys = new List<string>();
        if (request.AppKeyFingerprint is { } sent)
        {
            if (sent.Length > MaxFingerprint || !sent.StartsWith("SHA256:", StringComparison.Ordinal))
            {
                throw new HubException("The app's key fingerprint is not one the core can read.");
            }

            appKeys.Add(sent);
        }

        var caller = await SshCallerAsync();
        if (caller.Connection.Ssh is { } connection
            && await serverChanges.Logins.FindAsync(connection, Context.ConnectionAborted) is { KeyFingerprint: { } signedInWith })
        {
            appKeys.Add(signedInWith);
        }

        var id = request.Id.ToString(CultureInfo.InvariantCulture);
        try
        {
            var row = await serverChanges.Changes.UndoAsync(request.Id, appKeys, Caller.UserName ?? "someone", Context.ConnectionAborted);
            await AuditAsync("serverchanges.undo", AuditResult.Success, ServerChangesService.Resource, new()
            {
                ["change"] = id,
                ["removed"] = row.Summary,
                ["file"] = row.File,
            });
            return new ServerChangesActionResult([], await serverChanges.Changes.ReportAsync(null, Context.ConnectionAborted));
        }
        catch (ServerChangeRefusedException refused)
        {
            await AuditAsync("serverchanges.undo", AuditResult.Denied, ServerChangesService.Resource, new()
            {
                ["change"] = id,
                ["reason"] = refused.Message,
            });
            return new ServerChangesActionResult([refused.Message], await serverChanges.Changes.ReportAsync(null, Context.ConnectionAborted));
        }
    }
}
