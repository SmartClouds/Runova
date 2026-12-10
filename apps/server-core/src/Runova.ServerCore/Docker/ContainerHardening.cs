namespace Runova.ServerCore.Docker;

/// <summary>
/// How a container is set up, as far as the Security checklist judges it (T040): the parts of
/// inspect's HostConfig that let a container reach past itself, and the user it runs as. Built
/// only when inspect gave both HostConfig and Config; a container without them is unknown.
/// </summary>
/// <param name="NetworkMode">"host", "bridge", "none", "container:x" or a network name.</param>
/// <param name="PidMode">"host", "container:x", or empty for its own.</param>
/// <param name="CapAdd">Capabilities as written (with or without CAP_, any case); null and [] from older and newer engines both arrive as none.</param>
/// <param name="User">Config.User as written: empty means the image's user, which is root unless the image says otherwise.</param>
/// <param name="Bindings">What HostConfig.PortBindings asks for, so a stopped container shows them too.</param>
internal sealed record ContainerHardening(
    bool Privileged,
    string NetworkMode,
    string PidMode,
    string[] CapAdd,
    string User,
    HardeningBinding[] Bindings);

/// <param name="HostIp">As written: empty means every address, like 0.0.0.0 and ::.</param>
/// <param name="HostPort">Null when Docker picks the port.</param>
internal sealed record HardeningBinding(int ContainerPort, string Protocol, string HostIp, int? HostPort);
