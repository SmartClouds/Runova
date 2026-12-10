using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Docker;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// Reads the facts for the checklist's container items (T040): every container Docker knows,
/// inspected one by one, each tied to the Runova app it belongs to. A container is an app's only
/// when a stack has the compose project's name and its live revision lists the service, since
/// another compose project can share the name (the same test as "make private", E13).
/// </summary>
internal sealed class ContainerChecks(IDockerEngine engine, IDbContextFactory<CoreDbContext> contexts)
{
    /// <summary>Every container, or null when Docker does not answer.</summary>
    public async Task<IReadOnlyList<ContainerFact>?> ReadAsync(CancellationToken cancellationToken)
    {
        IReadOnlyList<EngineContainer> listed;
        try
        {
            listed = await engine.ListContainersAsync(cancellationToken);
        }
        catch (DockerUnavailableException)
        {
            return null;
        }

        var apps = await AppsAsync(cancellationToken);
        var facts = new List<ContainerFact>(listed.Count);
        foreach (var container in listed)
        {
            var summary = container.Summary;
            EngineInspection? inspection = null;
            try
            {
                inspection = await engine.InspectContainerAsync(summary.Id, cancellationToken);
            }
            catch (DockerNotFoundException)
            {
                // Removed between the list and the inspect: nothing left to judge.
                continue;
            }
            catch (DockerUnavailableException)
            {
                // Left unknown; the other containers still count.
            }

            var app = summary.ComposeProject is { } project && summary.ComposeService is { } service
                && apps.TryGetValue(project, out var stack) && stack.Services.Contains(service, StringComparer.Ordinal)
                ? stack
                : null;
            facts.Add(new ContainerFact(
                summary.Name,
                summary.Image,
                summary.State is ContainerState.Running or ContainerState.Restarting or ContainerState.Paused,
                summary.ComposeProject,
                summary.ComposeService,
                app?.Id,
                app?.Name,
                inspection?.Hardening,
                inspection?.Details.Mounts));
        }

        return facts;
    }

    private sealed record App(Guid Id, string Name, string[] Services);

    /// <summary>The apps that run a revision, by compose project name, with that revision's services.</summary>
    private async Task<Dictionary<string, App>> AppsAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var live = await db.Stacks.AsNoTracking()
            .Where(stack => stack.LiveRevision != null)
            .Join(
                db.StackRevisions.AsNoTracking(),
                stack => new { StackId = stack.Id, Number = stack.LiveRevision!.Value },
                revision => new { revision.StackId, revision.Number },
                (stack, revision) => new { stack.Id, stack.Name, revision.Services })
            .ToListAsync(cancellationToken);
        return live.ToDictionary(
            app => app.Name,
            app => new App(app.Id, app.Name, Names(app.Services)),
            StringComparer.Ordinal);
    }

    private static string[] Names(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<string[]>(json) ?? [];
        }
        catch (JsonException)
        {
            return [];
        }
    }
}
