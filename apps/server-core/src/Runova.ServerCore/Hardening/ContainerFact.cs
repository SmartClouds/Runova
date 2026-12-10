using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// A container as the Security checklist judges it (T040): what inspect said about it and the
/// Runova app it belongs to, if any. A part the core could not read is null, and the rules that
/// need it call the container unknown instead of guessing.
/// </summary>
/// <param name="Project">Its compose project, from the com.docker.compose labels.</param>
/// <param name="StackId">The Runova app it belongs to: a stack named like the project whose live revision lists the service.</param>
/// <param name="Hardening">Null when inspect failed or left out HostConfig or Config.</param>
/// <param name="Mounts">Null when inspect failed.</param>
internal sealed record ContainerFact(
    string Name,
    string Image,
    bool Running,
    string? Project,
    string? Service,
    Guid? StackId,
    string? Stack,
    ContainerHardening? Hardening,
    IReadOnlyList<ContainerMount>? Mounts)
{
    /// <summary>What an ignore names: project/service survives a recreate, which gives a new name and id.</summary>
    public string Subject => Project is not null && Service is not null ? $"{Project}/{Service}" : Name;
}
