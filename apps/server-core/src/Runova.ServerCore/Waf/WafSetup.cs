using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Platform;

namespace Runova.ServerCore.Waf;

/// <summary>
/// Installs the firewall for requests (T041, D026) into the nginx the core manages: libmodsecurity
/// from the distribution; the nginx module from the distribution for its own nginx, or built for
/// nginx.org's nginx from nginx.org's signed source (in a throwaway container of the same release
/// when Docker is there, on the server otherwise); the Core Rule Set pinned by sha256; the module
/// loaded from the top of nginx.conf. nginx -t checks the result, and nginx.conf is put back when
/// nginx refuses it. A built module only fits one nginx version, so nginx is held afterwards.
/// Installing again rebuilds for the nginx that is there and refreshes the rule set.
/// </summary>
internal sealed partial class WafSetup(
    NginxControl control,
    NginxSeLinux seLinux,
    INginxSigningKeySource signingKey,
    ICrsSource ruleSet,
    OsInfo os,
    CrsRelease release)
{
    public const string BuildDirectory = "/var/lib/runova/waf-build";

    private const UnixFileMode Readable = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.GroupRead | UnixFileMode.OtherRead;
    private const UnixFileMode Private = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute;
    private const UnixFileMode OpenFolder =
        UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute
        | UnixFileMode.GroupRead | UnixFileMode.GroupExecute | UnixFileMode.OtherRead | UnixFileMode.OtherExecute;

    private const string NotManaged = "Set nginx up under Websites first; the firewall for requests runs inside it.";

    private static readonly Dictionary<string, string> _aptEnvironment = new(StringComparer.Ordinal)
    {
        ["DEBIAN_FRONTEND"] = "noninteractive",
        ["NEEDRESTART_MODE"] = "a",
        ["APT_LISTCHANGES_FRONTEND"] = "none",
    };

    private static readonly string[] _apt = ["-q", "-y", "-o", "DPkg::Lock::Timeout=300", "-o", "Dpkg::Options::=--force-confdef", "-o", "Dpkg::Options::=--force-confold"];

    private INginxMachine Machine => control.Machine;

    public async Task<WafStatus> StatusAsync(NginxLayout layout, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(layout);
        var inspection = await control.InspectAsync(layout, cancellationToken);
        var version = inspection.FirewallInstalled ? (await Machine.ReadTextAsync(WafFiles.VersionFile(layout), cancellationToken))?.Trim() : null;
        return new WafStatus(
            inspection.FirewallInstalled,
            inspection.Managed,
            string.IsNullOrEmpty(version) ? null : version,
            inspection.Managed ? null : NotManaged);
    }

    public async Task InstallAsync(NginxLayout layout, JobContext job, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(layout);
        ArgumentNullException.ThrowIfNull(job);
        var inspection = await control.InspectAsync(layout, cancellationToken);
        if (!inspection.Managed || inspection.Version is null)
        {
            throw new JobFailedException(NotManaged);
        }

        if (os.Family is not (OsFamily.Debian or OsFamily.Rhel))
        {
            throw new JobFailedException("The firewall for requests is installed on the Debian and RHEL families only.");
        }

        // First what can fail without touching the server: the rule set and its pin.
        var files = await RuleSetAsync(job, cancellationToken);

        await InstallLibraryAsync(job, cancellationToken);
        string? modulePath = null;
        if (inspection.FromNginxOrg)
        {
            modulePath = await BuildModuleAsync(inspection.Version, job, cancellationToken);
        }
        else
        {
            job.Log("This is the distribution's own nginx, so its own ModSecurity module fits it.");
            await PackagesAsync(job, "module", "Install the nginx module", os.Family == OsFamily.Debian ? "libnginx-mod-http-modsecurity" : "nginx-mod-modsecurity", cancellationToken);
        }

        job.Log($"Writing the Core Rule Set {release.Version} and the engine settings to {layout.FirewallDirectory}.");
        await WriteRuleSetAsync(layout, files, cancellationToken);
        await Machine.WriteAsync(WafFiles.EngineFile(layout), Encoding.UTF8.GetBytes(WafFiles.Engine), Readable, cancellationToken);
        await Machine.WriteAsync(layout.FirewallRulesFile, Encoding.UTF8.GetBytes(WafFiles.Rules(layout)), Readable, cancellationToken);
        await Machine.WriteAsync(WafFiles.VersionFile(layout), Encoding.UTF8.GetBytes(release.Version + "\n"), Readable, cancellationToken);

        await WireAsync(layout, inspection, modulePath, job, cancellationToken);

        if (inspection.SeLinuxEnabled)
        {
            job.Log("SELinux is on: labelling the module and the firewall's files.");
            foreach (var warning in await seLinux.PrepareAsync(layout, cancellationToken))
            {
                job.Log(warning, JobLogSource.Err);
            }

            await Machine.RunAsync(new ProcessSpec { Program = "restorecon", Arguments = ["-R", layout.FirewallDirectory, .. modulePath is null ? Array.Empty<string>() : [modulePath]] }, cancellationToken);
        }

        if (modulePath is not null)
        {
            await HoldAsync(job, cancellationToken);
        }

        job.Log("Reloading nginx with the firewall's module.");
        var reload = await control.ReloadAsync(await control.InspectAsync(layout, cancellationToken), layout, cancellationToken);
        if (!reload.Confirmed)
        {
            throw new JobFailedException("nginx did not take the firewall's module: " + reload.Error.Trim());
        }

        job.Log("The firewall for requests is installed. Turn it on for a site in its Security tab; it starts in Detect only.");
    }

    private async Task<IReadOnlyList<(string Path, byte[] Content)>> RuleSetAsync(JobContext job, CancellationToken cancellationToken)
    {
        job.Log($"Downloading the OWASP Core Rule Set {release.Version} from {release.Url}.");
        byte[] archive;
        try
        {
            archive = await ruleSet.DownloadAsync(release, cancellationToken);
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            throw new JobFailedException($"Could not download the Core Rule Set: {error.Message}");
        }

        var hash = CrsArchive.Hash(archive);
        if (!string.Equals(hash, release.Sha256, StringComparison.Ordinal))
        {
            throw new JobFailedException($"The Core Rule Set {release.Version} download does not match its pinned sha256 ({hash} instead of {release.Sha256}); it was not used.");
        }

        job.Log($"It matches its pinned sha256 ({release.Sha256}).");
        try
        {
            return CrsArchive.Read(archive);
        }
        catch (Exception error) when (error is InvalidDataException or IOException)
        {
            throw new JobFailedException($"The Core Rule Set's archive could not be read: {error.Message}");
        }
    }

    private async Task InstallLibraryAsync(JobContext job, CancellationToken cancellationToken)
    {
        if (os.Family == OsFamily.Debian)
        {
            await RunAsync(job, "refresh", "Refresh the package index", "/usr/bin/apt-get", [.. _apt, "update"], TimeSpan.FromMinutes(10), cancellationToken);

            // Debian 13 and Ubuntu 24.04 renamed it for the 64-bit time change; older releases did not.
            var t64 = await Machine.RunAsync(new ProcessSpec { Program = "apt-cache", Arguments = ["show", "--no-all-versions", "libmodsecurity3t64"], MaxOutputBytes = 64 * 1024 }, cancellationToken);
            await PackagesAsync(job, "library", "Install libmodsecurity", t64.Succeeded ? "libmodsecurity3t64" : "libmodsecurity3", cancellationToken);
            return;
        }

        job.Log("libmodsecurity comes from EPEL.");
        await RunAsync(job, "epel", "Add EPEL", "/usr/bin/dnf", ["-y", "install", "epel-release"], TimeSpan.FromMinutes(10), cancellationToken);
        await PackagesAsync(job, "library", "Install libmodsecurity", "libmodsecurity", cancellationToken);
    }

    private Task PackagesAsync(JobContext job, string step, string description, string package, CancellationToken cancellationToken) =>
        os.Family == OsFamily.Debian
            ? RunAsync(job, step, description, "/usr/bin/apt-get", [.. _apt, "install", package], TimeSpan.FromMinutes(30), cancellationToken)
            : RunAsync(job, step, description, "/usr/bin/dnf", ["-y", "--setopt=install_weak_deps=False", "install", package], TimeSpan.FromMinutes(30), cancellationToken);

    /// <summary>Builds the connector for this exact nginx and puts it with nginx's modules. Returns its path.</summary>
    private async Task<string> BuildModuleAsync(Version version, JobContext job, CancellationToken cancellationToken)
    {
        var (distribution, codename, major) = await ReleaseAsync(cancellationToken);
        var image = Image(distribution, codename, major);
        var docker = image is not null && await DockerAsync(cancellationToken);
        var modules = await ModulesPathAsync(cancellationToken);
        var target = $"{modules}/{WafFiles.ModuleFileName}";

        job.Log(docker
            ? $"Building the ModSecurity module for nginx {version} in a throwaway {image} container."
            : image is null
                ? $"There is no container image for {os.Name}, so the module is built on this server; the build packages are removed again afterwards."
                : "Docker is not installed, so the module is built on this server; the build packages are removed again afterwards.");

        var armored = await signingKey.GetAsync(cancellationToken);
        if (NginxRepository.CheckSigningKey(armored, out var keyring) is { } refusal)
        {
            throw new JobFailedException(refusal);
        }

        var settings = string.Create(
            CultureInfo.InvariantCulture,
            $"FAMILY={(os.Family == OsFamily.Debian ? "debian" : "rhel")}\nDIST={distribution}\nCODENAME={codename}\nMAJOR={major}\nNGINX_VERSION={version}\nCONNECTOR_VERSION={ModSecurityConnector.Version}\nCONNECTOR_SHA256={ModSecurityConnector.Sha256}\nREMOVE_BUILD_PACKAGES={(docker ? 0 : 1)}\n");
        await Machine.RunAsync(new ProcessSpec { Program = "rm", Arguments = ["-rf", BuildDirectory] }, cancellationToken);
        await Machine.CreateDirectoryAsync(BuildDirectory, Private, cancellationToken);
        try
        {
            await Machine.WriteAsync($"{BuildDirectory}/build.sh", Encoding.UTF8.GetBytes(WafFiles.BuildScript), Private, cancellationToken);
            await Machine.WriteAsync($"{BuildDirectory}/build.env", Encoding.UTF8.GetBytes(settings), Readable, cancellationToken);
            await Machine.WriteAsync($"{BuildDirectory}/nginx-archive-keyring.gpg", keyring, Readable, cancellationToken);
            await Machine.WriteAsync($"{BuildDirectory}/nginx_signing.key", Encoding.ASCII.GetBytes(armored), Readable, cancellationToken);

            var spec = docker
                ? new ProcessSpec { Program = "docker", Arguments = ["run", "--rm", "--network", "host", "-v", $"{BuildDirectory}:/work", image!, "sh", "/work/build.sh"] }
                : new ProcessSpec { Program = "sh", Arguments = [$"{BuildDirectory}/build.sh"], Environment = os.Family == OsFamily.Debian ? _aptEnvironment : new Dictionary<string, string>() };
            var result = await Machine.RunInUnitAsync(job, "build", "Build the nginx module", spec with { Timeout = TimeSpan.FromMinutes(45), MaxOutputBytes = 256 * 1024 }, cancellationToken);
            job.ExitCode = result.ExitCode;
            if (!result.Succeeded)
            {
                throw new JobFailedException(
                    result.TimedOut ? "Building the nginx module did not finish in time and was stopped." : $"Building the nginx module failed (exit code {result.ExitCode}). The log shows why.",
                    result.ExitCode);
            }

            // Next to the module nginx may have loaded now, then over it in one step, so a running nginx never reads half a file.
            await RunAsync(job, "module", "Put the module with nginx's", "install", ["-m", "0644", $"{BuildDirectory}/{WafFiles.ModuleFileName}", target + ".new"], TimeSpan.FromMinutes(1), cancellationToken);
            await RunAsync(job, "module", "Put the module with nginx's", "mv", ["-f", target + ".new", target], TimeSpan.FromMinutes(1), cancellationToken);
            return target;
        }
        finally
        {
            await Machine.RunAsync(new ProcessSpec { Program = "rm", Arguments = ["-rf", BuildDirectory] }, CancellationToken.None);
        }
    }

    /// <summary>os-release's ID and, by family, the codename or the major version; only plain words and digits pass.</summary>
    private async Task<(string Distribution, string Codename, string Major)> ReleaseAsync(CancellationToken cancellationToken)
    {
        var fields = OsRelease.Parse(await Machine.ReadTextAsync(OsRelease.Path, cancellationToken) ?? string.Empty);
        var id = os.Id;
        if (!Plain().IsMatch(id))
        {
            throw new JobFailedException("This system's name is unknown, so the module cannot be built for it.");
        }

        if (os.Family == OsFamily.Debian)
        {
            var codename = fields.GetValueOrDefault("VERSION_CODENAME") ?? fields.GetValueOrDefault("UBUNTU_CODENAME") ?? string.Empty;
            return id is "debian" or "ubuntu" && Plain().IsMatch(codename) && codename.All(char.IsAsciiLetterLower)
                ? (id, codename, string.Empty)
                : throw new JobFailedException("This system's release codename is unknown, so nginx.org's source cannot be chosen for it.");
        }

        var major = os.VersionId.Split('.')[0];
        return major.Length is > 0 and <= 3 && major.All(char.IsAsciiDigit) && int.Parse(major, CultureInfo.InvariantCulture) >= 8
            ? (id, string.Empty, major)
            : throw new JobFailedException("This system's major version is unknown, so nginx.org's source cannot be chosen for it.");
    }

    /// <summary>The official image of the same release, or null when there is none to use.</summary>
    private static string? Image(string distribution, string codename, string major) => distribution switch
    {
        "debian" or "ubuntu" => $"{distribution}:{codename}",
        "rocky" => $"rockylinux/rockylinux:{major}",
        "almalinux" => $"almalinux:{major}",
        "centos" => $"quay.io/centos/centos:stream{major}",
        _ => null,
    };

    private async Task<bool> DockerAsync(CancellationToken cancellationToken)
    {
        try
        {
            var info = await Machine.RunAsync(new ProcessSpec { Program = "docker", Arguments = ["info", "--format", "{{.ServerVersion}}"], Timeout = TimeSpan.FromSeconds(30) }, cancellationToken);
            return info.Succeeded;
        }
        catch (ProcessStartException)
        {
            return false;
        }
    }

    /// <summary>nginx's own modules folder, from nginx -V, or its usual place on this family.</summary>
    private async Task<string> ModulesPathAsync(CancellationToken cancellationToken)
    {
        var fallback = os.Family == OsFamily.Debian ? "/usr/lib/nginx/modules" : "/usr/lib64/nginx/modules";
        var built = await Machine.RunAsync(new ProcessSpec { Program = "nginx", Arguments = ["-V"] }, cancellationToken);
        var match = ModulesPath().Match(built.StandardError + built.StandardOutput);
        return match.Success && !match.Groups[1].Value.Split('/').Any(part => part is "." or "..") ? match.Groups[1].Value.TrimEnd('/') : fallback;
    }

    private async Task WriteRuleSetAsync(NginxLayout layout, IReadOnlyList<(string Path, byte[] Content)> files, CancellationToken cancellationToken)
    {
        var root = WafFiles.RuleSetDirectory(layout);
        await Machine.CreateDirectoryAsync(layout.FirewallDirectory, OpenFolder, cancellationToken);
        await Machine.CreateDirectoryAsync(root, OpenFolder, cancellationToken);
        await Machine.CreateDirectoryAsync(root + "/rules", OpenFolder, cancellationToken);

        // Rules a newer release dropped would still load through rules/*.conf.
        var keep = files.Select(file => Path.GetFileName(file.Path)).ToHashSet(StringComparer.Ordinal);
        foreach (var old in await Machine.ListAsync(root + "/rules", cancellationToken))
        {
            if (!keep.Contains(old))
            {
                await Machine.DeleteAsync($"{root}/rules/{old}", cancellationToken);
            }
        }

        foreach (var (path, content) in files)
        {
            await Machine.WriteAsync($"{root}/{path}", content, Readable, cancellationToken);
        }
    }

    /// <summary>The module file, then its include at the top of nginx.conf, checked with nginx -t; both put back if nginx refuses.</summary>
    private async Task WireAsync(NginxLayout layout, NginxInspection inspection, string? modulePath, JobContext job, CancellationToken cancellationToken)
    {
        var conf = await Machine.ReadTextAsync(inspection.ConfPath, cancellationToken) ?? throw new JobFailedException($"{inspection.ConfPath} is missing.");
        var oldModule = await Machine.ReadTextAsync(layout.FirewallModuleFile, cancellationToken);
        await Machine.WriteAsync(layout.FirewallModuleFile, Encoding.UTF8.GetBytes(WafFiles.ModuleConf(modulePath)), Readable, cancellationToken);
        var wired = NginxConfWiring.WireFirewallModule(conf, layout);
        if (!string.Equals(wired, conf, StringComparison.Ordinal))
        {
            job.Log($"Loading the module from the top of {inspection.ConfPath}.");
            await Machine.WriteAsync(inspection.ConfPath, Encoding.UTF8.GetBytes(wired), Readable, cancellationToken);
        }

        var test = await control.TestAsync(cancellationToken);
        foreach (var line in (test.StandardError + test.StandardOutput).Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            job.Log(line, test.Succeeded ? JobLogSource.Out : JobLogSource.Err);
        }

        if (test.Succeeded)
        {
            return;
        }

        await Machine.WriteAsync(inspection.ConfPath, Encoding.UTF8.GetBytes(conf), Readable, cancellationToken);
        if (oldModule is null)
        {
            await Machine.DeleteAsync(layout.FirewallModuleFile, cancellationToken);
        }
        else
        {
            await Machine.WriteAsync(layout.FirewallModuleFile, Encoding.UTF8.GetBytes(oldModule), Readable, cancellationToken);
        }

        throw new JobFailedException("nginx refused the firewall's module, so nginx.conf was put back as it was. The log shows nginx's reason.");
    }

    /// <summary>Keeps nginx at the version the module was built for; installing the firewall again after an upgrade rebuilds it.</summary>
    private async Task HoldAsync(JobContext job, CancellationToken cancellationToken)
    {
        job.Log("Holding nginx at this version: the module only fits it. To move nginx on, upgrade it and install the firewall again.");
        try
        {
            if (os.Family == OsFamily.Debian)
            {
                await RunAsync(job, "hold", "Hold nginx", "apt-mark", ["hold", "nginx"], TimeSpan.FromMinutes(1), cancellationToken);
            }
            else
            {
                await RunAsync(job, "versionlock", "Add dnf's versionlock", "/usr/bin/dnf", ["-y", "--setopt=install_weak_deps=False", "install", "python3-dnf-plugin-versionlock"], TimeSpan.FromMinutes(10), cancellationToken);
                await RunAsync(job, "hold", "Hold nginx", "dnf", ["versionlock", "add", "nginx"], TimeSpan.FromMinutes(1), cancellationToken);
            }
        }
        catch (JobFailedException error)
        {
            // The firewall works without it; an upgrade would only break the module until it is installed again.
            job.Log("nginx could not be held: " + error.Message, JobLogSource.Err);
        }
    }

    private async Task RunAsync(JobContext job, string step, string description, string program, string[] arguments, TimeSpan timeout, CancellationToken cancellationToken)
    {
        var result = await Machine.RunInUnitAsync(
            job,
            step,
            description,
            new ProcessSpec
            {
                Program = program,
                Arguments = arguments,
                Environment = program.EndsWith("apt-get", StringComparison.Ordinal) ? _aptEnvironment : new Dictionary<string, string>(),
                Timeout = timeout,
                MaxOutputBytes = 256 * 1024,
            },
            cancellationToken);
        job.ExitCode = result.ExitCode;
        if (!result.Succeeded)
        {
            throw new JobFailedException(
                result.TimedOut ? $"{description} did not finish in time and was stopped." : $"{description} failed (exit code {result.ExitCode}). The log shows why.",
                result.ExitCode);
        }
    }

    [GeneratedRegex("^[a-z0-9][a-z0-9._-]{0,31}$", RegexOptions.CultureInvariant)]
    private static partial Regex Plain();

    [GeneratedRegex(@"--modules-path=(/[A-Za-z0-9._/-]{1,200})(?:\s|$)", RegexOptions.CultureInvariant)]
    private static partial Regex ModulesPath();
}
