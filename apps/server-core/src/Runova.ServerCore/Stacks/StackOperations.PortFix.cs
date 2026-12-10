using System.Globalization;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Stacks;

/// <summary>
/// The Security checklist's port fix (T040) on a Runova app: Compose's own reading of the live
/// revision, planned by <see cref="ContainerPortFix"/>, then "make private" (E13) as a new revision
/// copied on the server and deployed. The preview writes nothing; the apply plans again, so a
/// refusal holds even when the app asks without a preview. Both outcomes are audited as
/// checklist.port-fix, next to the stack.revise the new revision makes.
/// </summary>
internal sealed partial class StackOperations
{
    public async Task<ContainerPortFixPreview> PreviewPortFixAsync(
        ContainerPortFixRequest? request,
        IReadOnlyCollection<ContainerPortFix.SiteUpstream> sites,
        IReadOnlyDictionary<int, string> reserved,
        CancellationToken cancellationToken)
    {
        if (request?.Service is not { } service || !StackRules.IsServiceName(service))
        {
            throw new ContainerPortFixRefusedException("Name the app and the service.");
        }

        var stack = await StackAsync(request.StackId, cancellationToken);
        if (stack.LiveRevision is not int live)
        {
            throw new ContainerPortFixRefusedException($"{stack.Name} has no revision running yet, so there is nothing to change.");
        }

        var row = await RevisionAsync(stack.Id, live, cancellationToken);
        try
        {
            using var config = await ConfigAsync(Project(stack.Name, RevisionFolder(stack.Id, live), withOverride: false), cancellationToken);
            return ContainerPortFix.Plan(stack.Id, stack.Name, live, service, config, ShapeOf(row), sites, reserved);
        }
        catch (ComposeConfigException refused)
        {
            throw new ContainerPortFixRefusedException(refused.Message);
        }
    }

    public async Task<ContainerPortFixResult> ApplyPortFixAsync(
        ContainerPortFixRequest? request,
        StackCaller caller,
        IReadOnlyCollection<ContainerPortFix.SiteUpstream> sites,
        IReadOnlyDictionary<int, string> reserved,
        CancellationToken cancellationToken)
    {
        ContainerPortFixPreview preview;
        try
        {
            preview = await PreviewPortFixAsync(request, sites, reserved, cancellationToken);
            if (preview.DirectUse && request?.AcceptDirectUse != true)
            {
                throw new ContainerPortFixRefusedException(
                    $"Nothing in Websites serves {preview.Service}'s ports, so people may open it on them directly. Confirm they may lose that first.");
            }
        }
        catch (Exception refused) when (refused is ContainerPortFixRefusedException or StackRefusedException)
        {
            await AuditAsync(
                "checklist.port-fix",
                AuditResult.Denied,
                caller,
                request?.StackId.ToString("D"),
                new() { ["service"] = request?.Service, ["reason"] = refused.Message },
                cancellationToken);
            throw;
        }

        var row = await RevisionAsync(preview.StackId, preview.Revision, cancellationToken);
        var revision = await ReviseAsync(
            new ReviseStackRequest(preview.StackId, preview.Revision, [.. ShapeOf(row).Proxied, preview.Service], Purpose: StackRevisionPurpose.MakePrivate),
            caller,
            cancellationToken);
        Guid? job = null;
        if (revision.State == StackRevisionState.Ready && revision.UnacknowledgedRisks.Length == 0)
        {
            job = (await DeployAsync(preview.StackId, revision.Number, caller, cancellationToken)).Id;
        }

        await AuditAsync(
            "checklist.port-fix",
            AuditResult.Success,
            caller,
            preview.Stack,
            new()
            {
                ["service"] = preview.Service,
                ["revision"] = revision.Number.ToString(CultureInfo.InvariantCulture),
                ["ports"] = string.Join(", ", preview.Changes.Select(change => $"{change.Before} to {change.After}")),
                ["directUse"] = preview.DirectUse ? "accepted" : "none",
            },
            cancellationToken);
        return new ContainerPortFixResult(revision, job);
    }
}
