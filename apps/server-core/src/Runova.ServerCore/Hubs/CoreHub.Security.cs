using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Hubs;

/// <summary>
/// The Security center (E15): the checklist, read by Admins, and the SSH changes it offers, made by
/// Owners after a step-up. Each fact the checklist reads is read on its own, so one the core cannot
/// read leaves its item unknown instead of failing the whole list. Every SSH change and every
/// refusal lands in the audit trail.
/// </summary>
internal sealed partial class CoreHub
{
    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<SecurityChecklist> GetSecurityChecklist(SecurityChecklistRequest request)
    {
        var token = Context.ConnectionAborted;
        var available = request?.AvailableCoreVersion is { Length: > 0 and <= 64 } wanted && ReleaseVersion().IsMatch(wanted)
            ? wanted
            : null;
        var ssh = await security.Ssh.PolicyAsync(token);
        var ports = await firewall.Sshd.ReadAsync(token);
        var exposure = await TryReadAsync(() => firewall.Exposure.ReadAsync(token));
        var containers = await security.Containers.ReadAsync(token);
        // docker ps not found and the engine not answering: Docker is not installed, so nothing runs.
        var dockerMissing = containers is null && exposure is { DockerAvailable: false };
        var facts = new ChecklistFacts
        {
            Firewall = await TryReadAsync(() => firewall.Manager.StatusAsync(token)),
            Ssh = ssh,
            Updates = server.Updates.Current,
            RebootRequired = (await TryReadAsync(() => server.Info.GetAsync(token)))?.RebootRequired,
            Exposure = exposure,
            Containers = dockerMissing ? [] : containers,
            DockerMissing = dockerMissing,
            Ignores = await db.ChecklistIgnores.AsNoTracking().OrderBy(i => i.Id).Select(i => ChecklistMapper.ToInfo(i)).ToListAsync(token),
            SshPorts = ports.Ports,
            Certificates = await TryReadAsync(() => web.Certificates.ListAsync(token)),
            ThroughTunnel = await web.Certificates.PausedByTunnelAsync(token),
            Owners = await OwnersAsync(),
            CoreVersion = CoreVersion.Current,
            AvailableCoreVersion = available,
            NowUnixMs = Now,
        };
        return ChecklistRules.Build(facts, security.Ssh.Pending());
    }

    /// <summary>
    /// Ignores an item, or one container of a container item, with a reason (T040). Asking again
    /// for the same one replaces the reason. A bad request is refused and audited too.
    /// </summary>
    [Authorize(Policy = CorePolicies.Admin)]
    public async Task<ChecklistIgnoreInfo> IgnoreChecklistItem(IgnoreChecklistItemRequest request)
    {
        var token = Context.ConnectionAborted;
        var item = request?.ItemId ?? string.Empty;
        var subject = request?.Subject?.Trim() ?? string.Empty;
        var reason = request?.Reason?.Trim() ?? string.Empty;
        if (IgnoreProblem(item, subject, reason) is { } problem)
        {
            await AuditAsync("checklist.ignore", AuditResult.Denied, ChecklistRules.ItemIds.Contains(item) ? item : null, new() { ["subject"] = Shorter(subject), ["problem"] = problem });
            throw new HubException(problem);
        }

        var row = await db.ChecklistIgnores.FirstOrDefaultAsync(i => i.ItemId == item && i.Subject == subject, token);
        if (row is null)
        {
            row = ChecklistMapper.ToRecord(new IgnoreChecklistItemRequest(item, subject, reason), Caller.UserName ?? "someone", Now);
            db.ChecklistIgnores.Add(row);
        }
        else
        {
            row.Reason = reason;
            row.CreatedBy = Caller.UserName ?? "someone";
            row.CreatedAt = Now;
        }

        await db.SaveChangesAsync(token);
        await AuditAsync("checklist.ignore", AuditResult.Success, item, new() { ["subject"] = subject.Length == 0 ? "the whole item" : subject, ["reason"] = reason });
        return ChecklistMapper.ToInfo(row);
    }

    /// <summary>Shows an ignored item or container again, back in the score.</summary>
    [Authorize(Policy = CorePolicies.Admin)]
    public async Task RemoveChecklistIgnore(long ignoreId)
    {
        var row = await db.ChecklistIgnores.FirstOrDefaultAsync(i => i.Id == ignoreId, Context.ConnectionAborted);
        if (row is null)
        {
            await AuditAsync("checklist.unignore", AuditResult.Failed, null, new() { ["ignore"] = ignoreId.ToString(System.Globalization.CultureInfo.InvariantCulture), ["problem"] = "no such ignore" });
            throw new HubException("That item is not ignored any more.");
        }

        db.ChecklistIgnores.Remove(row);
        await db.SaveChangesAsync(Context.ConnectionAborted);
        await AuditAsync("checklist.unignore", AuditResult.Success, row.ItemId, new() { ["subject"] = row.Subject.Length == 0 ? "the whole item" : row.Subject, ["reason"] = row.Reason });
    }

    /// <summary>What binding a Runova app's service to 127.0.0.1 would change (T040). Changes nothing.</summary>
    [Authorize(Policy = CorePolicies.Operator)]
    public async Task<ContainerPortFixPreview> PreviewContainerPortFix(ContainerPortFixRequest request)
    {
        try
        {
            return await stacks.PreviewPortFixAsync(request, await SiteUpstreamsAsync(), await ReservedPortsAsync(), Context.ConnectionAborted);
        }
        catch (Exception refused) when (refused is ContainerPortFixRefusedException or Stacks.StackRefusedException)
        {
            throw new HubException(refused.Message);
        }
    }

    /// <summary>Binds the service's public ports to 127.0.0.1: a new revision of the app ("make private"), deployed at once.</summary>
    [Authorize(Policy = CorePolicies.Operator)]
    public async Task<ContainerPortFixResult> ApplyContainerPortFix(ContainerPortFixRequest request)
    {
        try
        {
            return await stacks.ApplyPortFixAsync(request, await AcknowledgingCallerAsync(), await SiteUpstreamsAsync(), await ReservedPortsAsync(), Context.ConnectionAborted);
        }
        catch (Exception refused) when (refused is ContainerPortFixRefusedException or Stacks.StackRefusedException)
        {
            throw new HubException(refused.Message);
        }
    }

    private static string? IgnoreProblem(string item, string subject, string reason)
    {
        if (!ChecklistRules.ItemIds.Contains(item))
        {
            return "There is no such checklist item.";
        }

        var containerItem = ChecklistRules.ContainerItemIds.Contains(item);
        if (containerItem && (subject.Length == 0 || subject.Length > ChecklistModel.MaxSubject || subject.Any(c => char.IsControl(c) || char.IsWhiteSpace(c))))
        {
            return "Name the container to ignore: container items are ignored a container at a time.";
        }

        if (!containerItem && subject.Length > 0)
        {
            return "This item has no containers. Ignore it as a whole.";
        }

        return reason.Length == 0 || reason.Length > ChecklistModel.MaxReason || reason.Any(char.IsControl)
            ? $"Say why it is fine to ignore, in {ChecklistModel.MaxReason} characters or fewer, on one line."
            : null;
    }

    private static string Shorter(string text) => text.Length <= 80 ? text : text[..80];

    /// <summary>Every site and the loopback port its upstream reaches, named by its first domain.</summary>
    private async Task<ContainerPortFix.SiteUpstream[]> SiteUpstreamsAsync() =>
        [.. (await web.Sites.ListSitesAsync(Context.ConnectionAborted))
            .Where(site => site.Settings.Upstream.Port is not null)
            .Select(site => new ContainerPortFix.SiteUpstream(site.Settings.Domains.FirstOrDefault() ?? site.Settings.Id, site.Settings.Upstream.Port!.Value))];

    /// <summary>The ports the core's own sites need from outside: nginx's, the core's listeners and the Docker API.</summary>
    private async Task<Dictionary<int, string>> ReservedPortsAsync()
    {
        var reserved = new Dictionary<int, string>(security.Upstreams.ReservedPorts)
        {
            [80] = "the websites (nginx), and certificate renewals",
            [443] = "the websites (nginx)",
        };
        var direct = await TryReadAsync(() => directTls.StatusAsync(Context.ConnectionAborted));
        reserved[direct?.Port ?? DirectTls.DirectTlsSettings.DefaultPort] = "the core's direct TLS listener";
        return reserved;
    }

    [Authorize(Policy = CorePolicies.Owner)]
    public async Task<SshHardeningPreview> PreviewSshHardening(SshHardeningRequest request)
    {
        try
        {
            return await security.Ssh.PreviewAsync(request, await SshCallerAsync(), Context.ConnectionAborted);
        }
        catch (SshHardeningRefusedException refused)
        {
            throw new HubException(refused.Message);
        }
    }

    [Authorize(Policy = CorePolicies.Owner)]
    [Authorize(Policy = CorePolicies.StepUp)]
    public async Task<SshHardeningChangeInfo> ApplySshHardening(SshHardeningRequest request)
    {
        var caller = await SshCallerAsync();
        var parameters = SshParameters(caller, new()
        {
            ["passwordLogin"] = request?.DisablePasswordLogin == true ? "off" : null,
            ["rootLogin"] = request?.RestrictRootLogin == true ? "prohibit-password" : null,
        });
        try
        {
            var change = await security.Ssh.ApplyAsync(request!, caller, Context.ConnectionAborted);
            parameters["summary"] = change.Summary;
            await AuditAsync("ssh.apply", AuditResult.Success, change.Id.ToString("D"), parameters);
            return change;
        }
        catch (SshHardeningRefusedException refused)
        {
            parameters["reason"] = refused.Message;
            await AuditAsync("ssh.apply", AuditResult.Denied, null, parameters);
            throw new HubException(refused.Message);
        }
    }

    [Authorize(Policy = CorePolicies.Owner)]
    public async Task<SshHardeningChangeInfo> ConfirmSshHardening(Guid changeId)
    {
        var caller = await SshCallerAsync();
        return await SshDecisionAsync("ssh.confirm", changeId, caller, () => security.Ssh.ConfirmAsync(changeId, caller, Context.ConnectionAborted));
    }

    [Authorize(Policy = CorePolicies.Owner)]
    public async Task<SshHardeningChangeInfo> RevertSshHardening(Guid changeId)
    {
        var caller = await SshCallerAsync();
        return await SshDecisionAsync("ssh.revert", changeId, caller, () => security.Ssh.RevertAsync(changeId, Context.ConnectionAborted));
    }

    private async Task<SshHardeningChangeInfo> SshDecisionAsync(string action, Guid changeId, SshCaller caller, Func<Task<SshHardeningChangeInfo>> decide)
    {
        var target = changeId.ToString("D");
        try
        {
            var change = await decide();
            await AuditAsync(action, AuditResult.Success, target, SshParameters(caller, new() { ["state"] = change.State.ToString() }));
            return change;
        }
        catch (SshHardeningRefusedException refused)
        {
            await AuditAsync(action, AuditResult.Denied, target, SshParameters(caller, new() { ["reason"] = refused.Message }));
            throw new HubException(refused.Message);
        }
    }

    private async Task<SshCaller> SshCallerAsync()
    {
        var ssh = await firewall.Sshd.ReadAsync(Context.ConnectionAborted);
        return new SshCaller(Caller.UserName, firewall.Connections.Identify(Context.GetHttpContext(), Context.ConnectionId, ssh.Ports));
    }

    private static Dictionary<string, string?> SshParameters(SshCaller caller, Dictionary<string, string?> parameters)
    {
        parameters["sshConnection"] = caller.Connection.Ssh is { } ssh ? ssh.Key : "unknown";
        return parameters;
    }

    private async Task<IReadOnlyList<OwnerFact>?> OwnersAsync()
    {
        try
        {
            var owners = await users.GetUsersInRoleAsync(CoreRoles.Owner);
            var facts = new List<OwnerFact>();
            foreach (var owner in owners)
            {
                facts.Add(new OwnerFact(
                    owner.UserName ?? owner.Id.ToString("D"),
                    await users.GetTwoFactorEnabledAsync(owner),
                    CoreIdentity.IsDisabled(owner),
                    owner.Id == UserId));
            }

            return facts;
        }
        catch (InvalidOperationException)
        {
            return null;
        }
    }

    /// <summary>A fact the core could not read is left unknown; the others still count.</summary>
    private static async Task<T?> TryReadAsync<T>(Func<Task<T>> read)
        where T : class
    {
        try
        {
            return await read();
        }
        catch (Exception error) when (error is IOException or InvalidOperationException or UnauthorizedAccessException or Execution.ProcessFailedException or Execution.ProcessStartException)
        {
            return null;
        }
    }

    [GeneratedRegex("^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$", RegexOptions.CultureInvariant)]
    private static partial Regex ReleaseVersion();
}
