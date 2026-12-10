using System.Text.Json;
using System.Text.RegularExpressions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hosting;

namespace Runova.ServerCore.Stacks;

/// <summary>
/// The core's own look at what a compose file reaches past its containers, on Compose's reading
/// of it (`docker compose config`). It covers the findings that need an acknowledgment (critical,
/// high and medium) and builds their ids the way the app's linter does
/// (packages/core/src/deploy/compose/lint.ts: rule:service[:subject]), so what was acknowledged
/// in the app counts here. Where Compose's reading differs from the file as written (a `~` mount
/// becomes /root/...), the id differs too and the app shows the core's finding to acknowledge.
/// A mount of the core's own files is not a risk to acknowledge: it is refused. Docker follows
/// symbolic links in a bind mount's source, so every check also looks at where the source really
/// leads on this server.
/// </summary>
internal static partial class ComposeConfigLint
{
    private static readonly (string Key, string Rule, StackRiskSeverity Severity, string Message)[] _hostSettings =
    [
        ("privileged", "privileged", StackRiskSeverity.Critical, "{0} runs privileged."),
        ("pid", "host-pid", StackRiskSeverity.Critical, "{0} shares the server's process list (pid: host)."),
        ("network_mode", "host-network", StackRiskSeverity.High, "{0} uses the server's network directly (network_mode: host)."),
        ("ipc", "host-ipc", StackRiskSeverity.High, "{0} shares the server's shared memory (ipc: host)."),
        ("userns_mode", "host-userns", StackRiskSeverity.High, "{0} turns off user namespace remapping (userns_mode: host)."),
        ("uts", "host-uts", StackRiskSeverity.Medium, "{0} shares the server's hostname (uts: host)."),
        ("cgroup", "host-cgroup", StackRiskSeverity.Medium, "{0} uses the server's control groups (cgroup: host)."),
    ];

    /// <summary>
    /// Namespaces a service can borrow from another container by name. That container may sit
    /// outside the app (a Docker socket proxy, a privileged agent), and its access comes along.
    /// </summary>
    private static readonly (string Key, string Rule, string What)[] _containerJoins =
    [
        ("pid", "container-pid", "process list"),
        ("network_mode", "container-network", "network"),
        ("ipc", "container-ipc", "shared memory"),
    ];

    private static readonly string[] _socketPaths =
    [
        "/run", "/var/run", "/run/docker.sock", "/var/run/docker.sock", "/run/docker", "/var/run/docker",
        "/run/containerd", "/var/run/containerd", "/run/podman", "/var/run/podman", "/run/crio", "/var/run/crio",
    ];

    private static readonly string[] _corePaths =
    [
        CoreLayout.Current.DataDirectory, CoreLayout.Current.ConfigDirectory, CoreLayout.Current.Root, CoreLayout.Current.RuntimeDirectory,
    ];

    /// <summary>The longest chain of symbolic links followed before a path counts as unresolvable.</summary>
    private const int MaxLinkHops = 40;

    private static readonly string[] _sensitivePaths =
    [
        "/etc", "/proc", "/sys", "/dev", "/boot", "/root", "/home", "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64",
        "/libx32", "/var/lib", "/var/log", "/var/spool",
    ];

    private static readonly string[] _harmlessReadOnly = ["/etc/localtime", "/etc/timezone", "/usr/share/zoneinfo"];

    private static readonly HashSet<string> _defaultCapabilities = new(StringComparer.Ordinal)
    {
        "CHOWN", "DAC_OVERRIDE", "FSETID", "FOWNER", "MKNOD", "NET_RAW", "SETGID", "SETUID", "SETFCAP", "SETPCAP",
        "NET_BIND_SERVICE", "SYS_CHROOT", "KILL", "AUDIT_WRITE",
    };

    private static readonly HashSet<string> _escapeCapabilities = new(StringComparer.Ordinal)
    {
        "ALL", "SYS_ADMIN", "SYS_MODULE", "SYS_RAWIO", "SYS_PTRACE", "SYS_BOOT", "DAC_READ_SEARCH", "MAC_ADMIN", "MAC_OVERRIDE", "BPF",
    };

    private static readonly HashSet<string> _serverCapabilities = new(StringComparer.Ordinal)
    {
        "NET_ADMIN", "SYS_TIME", "SYSLOG", "SYS_RESOURCE", "LINUX_IMMUTABLE", "AUDIT_CONTROL", "AUDIT_READ", "IPC_OWNER",
        "WAKE_ALARM", "BLOCK_SUSPEND",
    };

    private static readonly Dictionary<string, string> _unconfined = new(StringComparer.Ordinal)
    {
        ["seccomp=unconfined"] = "turns off its system call filter (seccomp=unconfined)",
        ["apparmor=unconfined"] = "runs without an AppArmor profile (apparmor=unconfined)",
        ["label=disable"] = "turns off SELinux separation (label=disable)",
        ["label=type:spc_t"] = "runs as a super privileged SELinux container (spc_t)",
        ["systempaths=unconfined"] = "can see all of /proc and /sys (systempaths=unconfined)",
    };

    /// <summary>
    /// Whether a bind mount of this server path reaches a container runtime's socket: the socket, a
    /// folder holding it, or the whole filesystem. The Security checklist judges running containers
    /// by the same list (T040).
    /// </summary>
    internal static bool ReachesDockerSocket(string path) =>
        path == "/" || _socketPaths.Any(socket => StackRules.Within(path, socket));

    /// <summary>
    /// A capability's name (upper case, without CAP_) and what it gives a container: Critical for a
    /// way out of it, High for power over the server, Medium for one Docker does not give by
    /// default, null for a default one. Shared with the Security checklist (T040).
    /// </summary>
    internal static StackRiskSeverity? CapabilitySeverity(string raw, out string capability)
    {
        ArgumentNullException.ThrowIfNull(raw);
        capability = raw.Trim().ToUpperInvariant();
        if (capability.StartsWith("CAP_", StringComparison.Ordinal))
        {
            capability = capability[4..];
        }

        return _escapeCapabilities.Contains(capability) ? StackRiskSeverity.Critical
            : _serverCapabilities.Contains(capability) ? StackRiskSeverity.High
            : _defaultCapabilities.Contains(capability) || capability.Length == 0 ? null
            : StackRiskSeverity.Medium;
    }

    /// <summary>Whether a finding of this severity needs an acknowledgment before a deploy.</summary>
    public static bool NeedsAcknowledgment(StackRiskSeverity severity) => severity != StackRiskSeverity.Low;

    /// <param name="projectDirectory">The revision's files/ folder: bind mounts inside it are the app's own.</param>
    /// <param name="coreData">The core's data folder: a mount inside it (outside the project) is refused.</param>
    /// <param name="resolveLinks">
    /// Where an absolute path really leads, every symbolic link in it followed. Defaults to this
    /// server's file system (<see cref="ResolveLinks"/>); tests pass a map.
    /// </param>
    public static List<StackRisk> Lint(
        ComposeConfig config,
        IReadOnlyCollection<string> proxiedServices,
        string projectDirectory,
        string coreData,
        Func<string, string>? resolveLinks = null)
    {
        ArgumentNullException.ThrowIfNull(config);
        ArgumentNullException.ThrowIfNull(proxiedServices);
        resolveLinks ??= ResolveLinks;
        var project = Clean(projectDirectory);
        var core = Clean(coreData);
        var realProject = Clean(resolveLinks(project));
        var realCore = Clean(resolveLinks(core));
        var risks = new List<StackRisk>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        void Add(string rule, StackRiskSeverity severity, string? service, string? subject, string message)
        {
            // A finding for the file as a whole has "-" for its service, as in the app's ids.
            var id = subject is null ? $"{rule}:{service ?? "-"}" : $"{rule}:{service ?? "-"}:{subject}";
            if (seen.Add(id))
            {
                risks.Add(new StackRisk(id, rule, severity, message, service));
            }
        }

        // A file Compose reads from the server for the project (a secret or config file, or what a
        // build sends to the builder) is a read-only bind mount by another name: refused inside
        // the core's data, and anywhere outside the app's files a finding to acknowledge. Null
        // when it is the app's own; otherwise whether it reaches the server's root, the Docker
        // socket or the core's files, and where a link in it leads.
        (StackRiskSeverity Severity, string Leads)? HostRead(string path, string what)
        {
            var real = path.StartsWith('/') ? Clean(resolveLinks(path)) : path;
            var writtenInProject = StackRules.Within(path, project);
            if (writtenInProject && StackRules.Within(real, realProject))
            {
                return null;
            }

            var leads = real == path ? string.Empty : $" (a link to {real})";
            if (StackRules.Within(real, realCore) || StackRules.Within(real, core) || (!writtenInProject && StackRules.Within(path, core)))
            {
                throw new ComposeConfigException(
                    $"{what} reads {path}{leads}, which is inside the core's own data. Keep it inside the app's files.");
            }

            var found = (writtenInProject ? null : Classify(path, readOnly: true)) ?? (real == path ? null : Classify(real, readOnly: true));
            var severe = found?.Rule is "host-root" or "docker-socket" or "core-data";
            return (severe ? StackRiskSeverity.Critical : StackRiskSeverity.High, leads);
        }

        foreach (var kind in (string[])["secrets", "configs"])
        {
            if (!config.Root.TryGetProperty(kind, out var section) || section.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            foreach (var item in section.EnumerateObject())
            {
                if (item.Value.ValueKind != JsonValueKind.Object || ComposeConfig.Text(item.Value, "file") is not { Length: > 0 } file)
                {
                    continue;
                }

                var what = $"The {(kind == "secrets" ? "secret" : "config")} {item.Name}";
                if (HostRead(Anchored(file, project), what) is { } read)
                {
                    Add("host-file", read.Severity, null, $"{kind}.{item.Name}:{file}", $"{what} reads {file}{read.Leads} from the server.");
                }
            }
        }

        foreach (var service in config.Services)
        {
            var definition = service.Definition;
            foreach (var (key, rule, severity, message) in _hostSettings)
            {
                if (!definition.TryGetProperty(key, out var value))
                {
                    continue;
                }

                var on = key == "privileged"
                    ? value.ValueKind == JsonValueKind.True || (value.ValueKind == JsonValueKind.String && value.GetString() == "true")
                    : value.ValueKind == JsonValueKind.String && value.GetString() == "host";
                if (on)
                {
                    Add(rule, severity, service.Name, null, string.Format(System.Globalization.CultureInfo.InvariantCulture, message, service.Name));
                }
            }

            foreach (var (key, rule, what) in _containerJoins)
            {
                if (definition.TryGetProperty(key, out var value) && value.ValueKind == JsonValueKind.String
                    && value.GetString() is { } joined && joined.StartsWith("container:", StringComparison.Ordinal))
                {
                    var container = joined["container:".Length..];
                    Add(rule, StackRiskSeverity.High, service.Name, container, $"{service.Name} shares the {what} of the container {container} ({key}: container:{container}).");
                }
            }

            // A service of this app is linted on its own; a container named here brings mounts nobody checked.
            if (definition.TryGetProperty("volumes_from", out var volumesFrom) && volumesFrom.ValueKind == JsonValueKind.Array)
            {
                foreach (var entry in volumesFrom.EnumerateArray())
                {
                    if (entry.ValueKind == JsonValueKind.String && entry.GetString() is { } from && from.StartsWith("container:", StringComparison.Ordinal))
                    {
                        var container = from["container:".Length..].Split(':')[0];
                        Add("volumes-from", StackRiskSeverity.High, service.Name, container, $"{service.Name} mounts every volume of the container {container} (volumes_from).");
                    }
                }
            }

            foreach (var mount in Mounts(definition, config.Root))
            {
                // The ids keep the path as written, so they match the app's; the checks also take
                // where it leads, since that is what Docker mounts.
                var path = Clean(mount.Source);
                var real = path.StartsWith('/') ? Clean(resolveLinks(path)) : path;
                var writtenInProject = StackRules.Within(path, project);
                if (writtenInProject && StackRules.Within(real, realProject))
                {
                    continue;
                }

                var leads = real == path ? string.Empty : $" (a link to {real})";
                if (StackRules.Within(real, realCore) || StackRules.Within(real, core) || (!writtenInProject && StackRules.Within(path, core)))
                {
                    throw new ComposeConfigException(
                        $"{service.Name} mounts {mount.Source}{leads}, which is inside the core's own data. Keep bind mounts inside the app's files.");
                }

                var found = (writtenInProject ? null : Classify(path, mount.ReadOnly)) ?? (real == path ? null : Classify(real, mount.ReadOnly));
                if (found is { } risk)
                {
                    var through = mount.Volume is null ? string.Empty : $" through the volume {mount.Volume}";
                    Add(risk.Rule, risk.Severity, service.Name, path, risk.Rule switch
                    {
                        "docker-socket" => $"{service.Name} mounts {path}{leads}{through}, which reaches the Docker socket.",
                        "host-root" => $"{service.Name} mounts the server's whole filesystem (/){leads}{through}.",
                        "core-data" => $"{service.Name} mounts {path}{leads}{through}, which holds Runova's own server files.",
                        _ => $"{service.Name} mounts the server folder {path}{leads}{(mount.ReadOnly ? " read-only" : string.Empty)}{through}.",
                    });
                }
            }

            foreach (var source in BuildSources(definition, project, resolveLinks))
            {
                if (HostRead(source.Path, $"{service.Name}'s build") is { } read)
                {
                    Add("build-outside", read.Severity, service.Name, source.Written, $"{service.Name} builds from {source.Written}{read.Leads}, outside the app's files.");
                }
            }

            foreach (var capability in Strings(definition, "cap_add"))
            {
                CapabilityRisk(service.Name, capability, Add);
            }

            foreach (var device in Items(definition, "devices"))
            {
                var path = device.ValueKind switch
                {
                    JsonValueKind.String => device.GetString()!.Split(':')[0],
                    JsonValueKind.Object => ComposeConfig.Text(device, "source"),
                    _ => null,
                };
                if (!string.IsNullOrEmpty(path))
                {
                    Add("devices", StackRiskSeverity.High, service.Name, path, $"{service.Name} gets direct access to the device {path}.");
                }
            }

            foreach (var rule in Strings(definition, "device_cgroup_rules"))
            {
                Add("device-cgroup-rule", StackRiskSeverity.High, service.Name, rule, $"{service.Name} is allowed devices by the rule \"{rule}\".");
            }

            foreach (var option in Strings(definition, "security_opt"))
            {
                var separator = option.IndexOfAny([':', '=']);
                var normalized = separator < 0 ? option : $"{option[..separator]}={option[(separator + 1)..]}";
                if (_unconfined.TryGetValue(normalized, out var text))
                {
                    Add("security-opt", StackRiskSeverity.High, service.Name, normalized, $"{service.Name} {text}.");
                }
            }

            if (!proxiedServices.Contains(service.Name))
            {
                foreach (var port in service.Ports)
                {
                    if (LoopbackOverride.IsLoopback(port.HostIp))
                    {
                        continue;
                    }

                    var where = port.HostIp ?? "every interface";
                    var asPort = port.Published is null ? "a port Docker picks" : $"port {port.Published}";
                    Add(
                        "public-port",
                        StackRiskSeverity.Medium,
                        service.Name,
                        $"{port.HostIp ?? "*"}:{port.Published ?? "any"}:{port.Target}/{port.Protocol}",
                        $"{service.Name} publishes {port.Target}/{port.Protocol} on {where} as {asPort}.");
                }
            }
        }

        return risks;
    }

    private sealed record Mount(string Source, bool ReadOnly, string? Volume);

    /// <summary>A path a build reads from the server: as Compose wrote it (for the id) and in full.</summary>
    private sealed record BuildSource(string Written, string Path);

    private static string Clean(string path) =>
        StackRules.CleanPath(OperatingSystem.IsWindows() ? path.Replace('\\', '/') : path);

    /// <summary><paramref name="path"/> in full, a relative one taken from <paramref name="folder"/>.</summary>
    private static string Anchored(string path, string folder) =>
        Clean(Clean(path).StartsWith('/') ? path : $"{folder}/{path}");

    /// <summary>
    /// What a service's build reads from the server: the context, the Dockerfile and every
    /// additional context that is a folder (not an image, a service, a stage or a URL). Compose
    /// writes the folders in full; a relative Dockerfile is taken from the context, and one that
    /// stays inside it is covered by the context's own check. Build secrets name root-level
    /// secrets, which are checked with the others.
    /// </summary>
    private static IEnumerable<BuildSource> BuildSources(JsonElement definition, string project, Func<string, string> resolveLinks)
    {
        if (!definition.TryGetProperty("build", out var build))
        {
            yield break;
        }

        var context = build.ValueKind switch
        {
            JsonValueKind.String => build.GetString(),
            JsonValueKind.Object => ComposeConfig.Text(build, "context"),
            _ => null,
        };
        string? contextPath = null;
        if (context is { Length: > 0 } && !Remote().IsMatch(context))
        {
            contextPath = Anchored(context, project);
            yield return new BuildSource(context, contextPath);
        }

        if (build.ValueKind != JsonValueKind.Object)
        {
            yield break;
        }

        if (ComposeConfig.Text(build, "dockerfile") is { Length: > 0 } dockerfile && !Remote().IsMatch(dockerfile))
        {
            var absolute = Clean(dockerfile).StartsWith('/');
            if (absolute || contextPath is not null)
            {
                var path = Anchored(dockerfile, contextPath ?? project);
                var insideContext = contextPath is not null && StackRules.Within(path, contextPath)
                    && StackRules.Within(Clean(resolveLinks(path)), Clean(resolveLinks(contextPath)));
                if (!insideContext)
                {
                    yield return new BuildSource(dockerfile, path);
                }
            }
        }

        if (build.TryGetProperty("additional_contexts", out var extra) && extra.ValueKind == JsonValueKind.Object)
        {
            foreach (var entry in extra.EnumerateObject())
            {
                if (entry.Value.ValueKind == JsonValueKind.String && entry.Value.GetString() is { Length: > 0 } value
                    && !Remote().IsMatch(value) && !NotAFolder().IsMatch(value))
                {
                    yield return new BuildSource(value, Anchored(value, project));
                }
            }
        }
    }

    [GeneratedRegex("^([a-z][a-z0-9+.-]*://|git@|github\\.com/)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex Remote();

    [GeneratedRegex("^(docker-image|oci-layout|service|target):", RegexOptions.CultureInvariant)]
    private static partial Regex NotAFolder();

    /// <summary>
    /// <paramref name="path"/> with every symbolic link in it followed, one component at a time,
    /// as the kernel does when Docker mounts it. Parts that do not exist stay as they are. A chain
    /// longer than <see cref="MaxLinkHops"/> (a loop) leaves the rest of the path unresolved,
    /// which Docker would refuse to mount anyway. On Windows there is nothing to follow.
    /// </summary>
    internal static string ResolveLinks(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        if (OperatingSystem.IsWindows() || !path.StartsWith('/'))
        {
            return path;
        }

        var resolved = new List<string>();
        var pending = new LinkedList<string>(path.Split('/'));
        var hops = 0;
        while (pending.First is { } next)
        {
            pending.RemoveFirst();
            var part = next.Value;
            if (part is "" or ".")
            {
                continue;
            }

            if (part == "..")
            {
                if (resolved.Count > 0)
                {
                    resolved.RemoveAt(resolved.Count - 1);
                }

                continue;
            }

            var candidate = "/" + string.Join('/', resolved.Append(part));
            string? target;
            try
            {
                target = new FileInfo(candidate).LinkTarget;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                target = null;
            }

            if (target is null || ++hops > MaxLinkHops)
            {
                resolved.Add(part);
                continue;
            }

            if (target.StartsWith('/'))
            {
                resolved.Clear();
            }

            foreach (var linked in target.Split('/').Reverse())
            {
                pending.AddFirst(linked);
            }
        }

        return "/" + string.Join('/', resolved);
    }

    private static (string Rule, StackRiskSeverity Severity)? Classify(string path, bool readOnly)
    {
        if (!path.StartsWith('/'))
        {
            return null;
        }

        if (path == "/")
        {
            return ("host-root", StackRiskSeverity.Critical);
        }

        if (ReachesDockerSocket(path))
        {
            return ("docker-socket", StackRiskSeverity.Critical);
        }

        if (_corePaths.Any(core => StackRules.Within(path, core) || StackRules.Within(core, path)))
        {
            return ("core-data", StackRiskSeverity.Critical);
        }

        if (readOnly && _harmlessReadOnly.Any(harmless => StackRules.Within(path, harmless)))
        {
            return null;
        }

        return _sensitivePaths.Any(folder => StackRules.Within(path, folder))
            ? ("sensitive-mount", readOnly ? StackRiskSeverity.High : StackRiskSeverity.Critical)
            : null;
    }

    private static IEnumerable<Mount> Mounts(JsonElement definition, JsonElement root)
    {
        foreach (var entry in Items(definition, "volumes"))
        {
            if (entry.ValueKind == JsonValueKind.String)
            {
                // Compose writes the long syntax; a short entry is read as the app's linter reads it.
                var parts = entry.GetString()!.Split(':');
                if (parts.Length < 2 || parts[0].Length == 0)
                {
                    continue;
                }

                var readOnly = parts.Length > 2 && parts[2].Split(',').Contains("ro");
                if (parts[0][0] is '/' or '.' or '~')
                {
                    yield return new Mount(parts[0], readOnly, null);
                }
                else if (VolumeDevice(root, parts[0]) is { } device)
                {
                    yield return new Mount(device, readOnly, parts[0]);
                }

                continue;
            }

            if (entry.ValueKind != JsonValueKind.Object || ComposeConfig.Text(entry, "source") is not { } source)
            {
                continue;
            }

            var readOnlyEntry = entry.TryGetProperty("read_only", out var flag) && flag.ValueKind == JsonValueKind.True;
            var type = ComposeConfig.Text(entry, "type");
            if (type == "bind")
            {
                yield return new Mount(source, readOnlyEntry, null);
            }
            else if ((type is null or "volume") && VolumeDevice(root, source) is { } device)
            {
                yield return new Mount(device, readOnlyEntry, source);
            }
        }
    }

    /// <summary>A named volume that the local driver turns into a bind mount of a host folder.</summary>
    private static string? VolumeDevice(JsonElement root, string name)
    {
        if (!root.TryGetProperty("volumes", out var volumes) || volumes.ValueKind != JsonValueKind.Object
            || !volumes.TryGetProperty(name, out var volume) || volume.ValueKind != JsonValueKind.Object
            || !volume.TryGetProperty("driver_opts", out var options) || options.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var driver = ComposeConfig.Text(volume, "driver");
        if (driver is not null && driver != "local")
        {
            return null;
        }

        var device = ComposeConfig.Text(options, "device");
        var o = ComposeConfig.Text(options, "o") ?? string.Empty;
        var binds = o.Split(',').Any(part => part.Trim() is "bind" or "rbind");
        return device is not null && binds ? device : null;
    }

    private static void CapabilityRisk(string service, string raw, Action<string, StackRiskSeverity, string, string?, string> add)
    {
        if (raw.Length == 0)
        {
            return;
        }

        if (CapabilitySeverity(raw, out var capability) is { } severity)
        {
            var message = capability == "ALL" ? $"{service} adds every capability (cap_add: ALL)." : $"{service} adds the capability {capability}.";
            add("cap-add", severity, service, capability, message);
        }
    }

    private static List<JsonElement> Items(JsonElement definition, string key)
    {
        if (!definition.TryGetProperty(key, out var value))
        {
            return [];
        }

        return value.ValueKind == JsonValueKind.Array ? [.. value.EnumerateArray()] : [value];
    }

    private static IEnumerable<string> Strings(JsonElement definition, string key) =>
        Items(definition, key).Where(item => item.ValueKind == JsonValueKind.String).Select(item => item.GetString()!);
}
