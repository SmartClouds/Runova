using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.Tests.Waf;

/// <summary>
/// Installing the firewall for requests (T041, D026): libmodsecurity from the distribution, the
/// nginx module from the distribution for its own nginx or built for nginx.org's (in a throwaway
/// container with Docker, on the server without), the Core Rule Set pinned by sha256, the module
/// loaded from the top of nginx.conf, and nginx held. nginx.conf is never left broken.
/// </summary>
public sealed class WafSetupTests : IDisposable
{
    private static readonly OsInfo _rocky = new("rocky", "9.5", "Rocky Linux 9.5 (Blue Onyx)", OsFamily.Rhel, Supported: true);

    private readonly NginxKit _kit;

    private readonly FakeCrsSource _crs = new();

    private readonly TestJob _job = new(JobKind.WafInstall);

    public WafSetupTests() : this(null)
    {
    }

    private WafSetupTests(OsInfo? os)
    {
        _kit = new NginxKit(os: os);
    }

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose()
    {
        _kit.Dispose();
        _job.Dispose();
    }

    /// <summary>A small archive shaped like the CRS release, with its own pin.</summary>
    internal static (byte[] Archive, CrsRelease Release) CrsArchive(Action<TarWriter>? extra = null)
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Fastest, leaveOpen: true))
        using (var tar = new TarWriter(gzip, TarEntryFormat.Pax, leaveOpen: true))
        {
            void File(string name, string text)
            {
                var entry = new PaxTarEntry(TarEntryType.RegularFile, name) { DataStream = new MemoryStream(Encoding.UTF8.GetBytes(text)) };
                tar.WriteEntry(entry);
            }

            tar.WriteEntry(new PaxTarEntry(TarEntryType.Directory, "coreruleset-4.31.0/"));
            File("coreruleset-4.31.0/crs-setup.conf.example", "SecAction \"id:900990,phase:1,pass,t:none,nolog,setvar:tx.crs_setup_version=4310\"\n");
            File("coreruleset-4.31.0/rules/REQUEST-942-APPLICATION-ATTACK-SQLI.conf", "SecRule ARGS \"@detectSQLi\" \"id:942100,phase:2,block\"\n");
            File("coreruleset-4.31.0/rules/sql-errors.data", "You have an error in your SQL syntax\n");
            File("coreruleset-4.31.0/tests/regression/942100.yaml", "ignored\n");
            File("coreruleset-4.31.0/README.md", "ignored\n");
            extra?.Invoke(tar);
        }

        var bytes = buffer.ToArray();
        return (bytes, CrsRelease.Default with { Sha256 = Convert.ToHexStringLower(SHA256.HashData(bytes)) });
    }

    private readonly (byte[] Archive, CrsRelease Release) _ruleSet = CrsArchive();

    private WafSetup Setup(OsInfo? os = null, CrsRelease? release = null)
    {
        _crs.Archive ??= _ruleSet.Archive;
        return new WafSetup(_kit.Control, _kit.SeLinux, _kit.SigningKey, _crs, os ?? NginxKit.Ubuntu, release ?? _ruleSet.Release);
    }

    private void FromNginxOrg() => _kit.Machine.WriteText(NginxRepository.DebianSourcesPath, NginxRepository.DebianSources("ubuntu", "noble"));

    private void WithoutDocker() => _kit.Machine.Intercept = spec =>
        spec.Program == "docker" ? throw new ProcessStartException("docker is not installed (looked in /usr/bin).") : null;

    private async Task<string> LogAsync() => string.Join('\n', (await _job.LinesAsync()).Select(line => line.Text));

    [Fact]
    public async Task Nginx_not_set_up_by_runova_is_refused_before_anything_changes()
    {
        var setup = Setup();

        var error = await Assert.ThrowsAsync<JobFailedException>(() => setup.InstallAsync(_kit.Layout, _job.Context, Cancel));

        Assert.Equal("Set nginx up under Websites first; the firewall for requests runs inside it.", error.Message);
        Assert.DoesNotContain(_kit.Machine.Commands, c => c.StartsWith("apt-get", StringComparison.Ordinal));
    }

    [Fact]
    public async Task With_docker_the_module_for_nginx_orgs_nginx_is_built_in_a_throwaway_container_of_the_same_release()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();

        await Setup().InstallAsync(_kit.Layout, _job.Context, Cancel);

        var commands = _kit.Machine.Commands;
        Assert.Contains(commands, c => c.StartsWith("apt-get", StringComparison.Ordinal) && c.EndsWith("install libmodsecurity3t64", StringComparison.Ordinal));
        var build = Assert.Single(commands, c => c.StartsWith("docker run", StringComparison.Ordinal));
        Assert.Equal("docker run --rm --network host -v /var/lib/runova/waf-build:/work ubuntu:noble sh /work/build.sh", build);
        Assert.Equal(
            "FAMILY=debian\nDIST=ubuntu\nCODENAME=noble\nMAJOR=\nNGINX_VERSION=1.30.0\nCONNECTOR_VERSION=1.0.4\nCONNECTOR_SHA256=6bdc7570911be884c1e43aaf85046137f9fde0cfa0dd4a55b853c81c45a13313\nREMOVE_BUILD_PACKAGES=0\n",
            _kit.Machine.Text("/var/lib/runova/waf-build/build.env"));
        Assert.Contains("install -m 0644 /var/lib/runova/waf-build/ngx_http_modsecurity_module.so /usr/lib/nginx/modules/ngx_http_modsecurity_module.so.new", commands);
        Assert.True(_kit.Machine.Exists("/var/lib/runova/waf-build/nginx-archive-keyring.gpg") || commands.Contains("rm -rf /var/lib/runova/waf-build"));
        Assert.Contains("rm -rf /var/lib/runova/waf-build", commands);
        Assert.Contains("apt-mark hold nginx", commands);
        Assert.Equal("load_module /usr/lib/nginx/modules/ngx_http_modsecurity_module.so;\n", Body(_kit.Machine.Text(_kit.Layout.FirewallModuleFile)));
        Assert.Contains("apt-get", _kit.Machine.Text("/var/lib/runova/waf-build/build.sh") ?? "missing", StringComparison.Ordinal);
    }

    [Fact]
    public async Task Without_docker_the_module_is_built_on_the_server_and_its_build_packages_removed_after()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();
        WithoutDocker();

        await Setup().InstallAsync(_kit.Layout, _job.Context, Cancel);

        Assert.DoesNotContain(_kit.Machine.Commands, c => c.StartsWith("docker run", StringComparison.Ordinal));
        Assert.Contains("sh /var/lib/runova/waf-build/build.sh", _kit.Machine.Commands);
        Assert.Contains("Docker is not installed, so the module is built on this server", await LogAsync(), StringComparison.Ordinal);
        Assert.Contains("REMOVE_BUILD_PACKAGES=1", _kit.Machine.Text("/var/lib/runova/waf-build/build.env"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_rule_set_files_and_the_engine_settings_are_written_and_the_module_loaded_first()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();

        await Setup().InstallAsync(_kit.Layout, _job.Context, Cancel);

        var waf = _kit.Layout.FirewallDirectory;
        Assert.Contains("id:942100", _kit.Machine.Text($"{waf}/crs/rules/REQUEST-942-APPLICATION-ATTACK-SQLI.conf"), StringComparison.Ordinal);
        Assert.Contains("SQL syntax", _kit.Machine.Text($"{waf}/crs/rules/sql-errors.data"), StringComparison.Ordinal);
        Assert.Contains("id:900990", _kit.Machine.Text($"{waf}/crs/crs-setup.conf"), StringComparison.Ordinal);
        Assert.False(_kit.Machine.Exists($"{waf}/crs/tests/regression/942100.yaml"));
        Assert.False(_kit.Machine.Exists($"{waf}/crs/README.md"));
        Assert.Equal("4.31.0\n", _kit.Machine.Text($"{waf}/version"));
        var rules = _kit.Machine.Text(_kit.Layout.FirewallRulesFile)!;
        Assert.Contains($"Include {waf}/engine.conf", rules, StringComparison.Ordinal);
        Assert.Contains("SecRuleEngine DetectionOnly", rules, StringComparison.Ordinal);
        Assert.Contains($"SecAuditLog {_kit.Layout.FirewallAuditLog}", rules, StringComparison.Ordinal);
        Assert.Contains($"Include {waf}/crs/crs-setup.conf", rules, StringComparison.Ordinal);
        Assert.Contains($"Include {waf}/crs/rules/*.conf", rules, StringComparison.Ordinal);
        var engine = _kit.Machine.Text($"{waf}/engine.conf")!;
        Assert.Contains("SecRequestBodyLimitAction ProcessPartial", engine, StringComparison.Ordinal);
        Assert.Contains("SecAuditLogFormat JSON", engine, StringComparison.Ordinal);
        Assert.StartsWith("# Added by Runova: the module of the firewall for requests (ModSecurity).\n" + _kit.Layout.FirewallModuleInclude + "\n", _kit.Machine.Text(SimulatedNginxMachine.NginxConf), StringComparison.Ordinal);
        Assert.True((await _kit.InspectAsync()).FirewallInstalled);
        Assert.Equal(new WafStatus(true, true, "4.31.0"), await Setup().StatusAsync(_kit.Layout, Cancel));
    }

    [Fact]
    public async Task Installing_again_rebuilds_but_wires_nginx_conf_only_once()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();
        await Setup().InstallAsync(_kit.Layout, _job.Context, Cancel);
        var conf = _kit.Machine.Text(SimulatedNginxMachine.NginxConf);

        await Setup().InstallAsync(_kit.Layout, _job.Context, Cancel);

        Assert.Equal(conf, _kit.Machine.Text(SimulatedNginxMachine.NginxConf));
        Assert.Equal(2, _kit.Machine.Commands.Count(c => c.StartsWith("docker run", StringComparison.Ordinal)));
    }

    [Fact]
    public async Task A_distributions_own_nginx_gets_the_distributions_module_and_no_build()
    {
        await _kit.SetUpAsync();

        await Setup().InstallAsync(_kit.Layout, _job.Context, Cancel);

        Assert.Contains(_kit.Machine.Commands, c => c.StartsWith("apt-get", StringComparison.Ordinal) && c.EndsWith("install libnginx-mod-http-modsecurity", StringComparison.Ordinal));
        Assert.DoesNotContain(_kit.Machine.Commands, c => c.StartsWith("docker run", StringComparison.Ordinal) || c.StartsWith("sh ", StringComparison.Ordinal));
        Assert.DoesNotContain("load_module", _kit.Machine.Text(_kit.Layout.FirewallModuleFile), StringComparison.Ordinal);
        Assert.True((await _kit.InspectAsync()).FirewallInstalled);
    }

    [Fact]
    public async Task On_rocky_libmodsecurity_comes_from_epel_the_build_runs_in_rockys_image_and_nginx_is_version_locked()
    {
        using var rocky = new RockyCase();
        await rocky.Kit.SetUpAsync();
        rocky.Kit.Machine.WriteText(NginxRepository.RhelRepoPath, NginxRepository.RhelRepo(9));

        await rocky.Setup.InstallAsync(rocky.Kit.Layout, rocky.Job.Context, Cancel);

        var commands = rocky.Kit.Machine.Commands;
        Assert.Contains("dnf -y install epel-release", commands);
        Assert.Contains("dnf -y --setopt=install_weak_deps=False install libmodsecurity", commands);
        var build = Assert.Single(commands, c => c.StartsWith("docker run", StringComparison.Ordinal));
        Assert.EndsWith(" rockylinux/rockylinux:9 sh /work/build.sh", build, StringComparison.Ordinal);
        Assert.StartsWith("FAMILY=rhel\nDIST=rocky\nCODENAME=\nMAJOR=9\n", rocky.Kit.Machine.Text("/var/lib/runova/waf-build/build.env"), StringComparison.Ordinal);
        Assert.Contains("install -m 0644 /var/lib/runova/waf-build/ngx_http_modsecurity_module.so /usr/lib64/nginx/modules/ngx_http_modsecurity_module.so.new", commands);
        Assert.Contains("dnf versionlock add nginx", commands);
        Assert.Contains("-----BEGIN PGP PUBLIC KEY BLOCK-----", rocky.Kit.Machine.Text("/var/lib/runova/waf-build/nginx_signing.key"), StringComparison.Ordinal);
    }

    [Fact]
    public void On_rhel_the_build_packages_install_beside_curl_minimal_and_from_a_lagging_mirror()
    {
        // Rocky's and Alma's images (and minimal installs) carry curl-minimal, which conflicts
        // with the curl package, so asking dnf for curl fails the whole build. And a mirror whose
        // AppStream is ahead of its BaseOS offers an openssl-devel whose openssl-libs it lacks:
        // --nobest takes the newest one that installs.
        var lines = WafFiles.BuildScript.Split('\n');
        var start = Array.FindIndex(lines, l => l.Contains("--enablerepo=crb", StringComparison.Ordinal));
        var packages = lines[start] + lines[start + 1];

        Assert.Contains("--nobest", packages, StringComparison.Ordinal);
        Assert.DoesNotContain("curl", packages, StringComparison.Ordinal);
        Assert.Contains("command -v curl >/dev/null 2>&1 || dnf -y install curl", WafFiles.BuildScript, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_rule_set_that_does_not_match_its_pin_is_refused_and_nginx_conf_left_alone()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();
        var conf = _kit.Machine.Text(SimulatedNginxMachine.NginxConf);
        var (archive, _) = CrsArchive();
        _crs.Archive = archive;

        var error = await Assert.ThrowsAsync<JobFailedException>(() => Setup(release: CrsRelease.Default).InstallAsync(_kit.Layout, _job.Context, Cancel));

        Assert.StartsWith("The Core Rule Set 4.31.0 download does not match its pinned sha256", error.Message, StringComparison.Ordinal);
        Assert.Equal(conf, _kit.Machine.Text(SimulatedNginxMachine.NginxConf));
        Assert.False(_kit.Machine.Exists(_kit.Layout.FirewallRulesFile));
    }

    [Fact]
    public async Task Archive_entries_outside_the_rules_are_ignored_and_links_never_followed()
    {
        await _kit.SetUpAsync();
        var (archive, release) = CrsArchive(tar =>
        {
            tar.WriteEntry(new PaxTarEntry(TarEntryType.SymbolicLink, "coreruleset-4.31.0/rules/evil.conf") { LinkName = "/etc/shadow" });
            tar.WriteEntry(new PaxTarEntry(TarEntryType.RegularFile, "coreruleset-4.31.0/rules/../../escape.conf") { DataStream = new MemoryStream("x"u8.ToArray()) });
            tar.WriteEntry(new PaxTarEntry(TarEntryType.RegularFile, "coreruleset-4.31.0/rules/sub/deep.conf") { DataStream = new MemoryStream("x"u8.ToArray()) });
        });
        _crs.Archive = archive;

        await Setup(release: release).InstallAsync(_kit.Layout, _job.Context, Cancel);

        var written = await _kit.Machine.ListAsync(_kit.Layout.FirewallDirectory + "/crs/rules", Cancel);
        Assert.Equal(["REQUEST-942-APPLICATION-ATTACK-SQLI.conf", "sql-errors.data"], written.Order(StringComparer.Ordinal));
        Assert.False(_kit.Machine.Exists(_kit.Layout.ConfigRoot + "/escape.conf"));
    }

    [Fact]
    public async Task A_failed_build_fails_the_job_and_leaves_nginx_conf_alone()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();
        var conf = _kit.Machine.Text(SimulatedNginxMachine.NginxConf);
        _kit.Machine.Intercept = spec => spec.Program == "docker" && spec.Arguments is ["run", ..]
            ? new ProcessResult(1, string.Empty, "make: *** [objs/Makefile] Error 1", TimedOut: false, OutputTruncated: false)
            : null;

        var error = await Assert.ThrowsAsync<JobFailedException>(() => Setup().InstallAsync(_kit.Layout, _job.Context, Cancel));

        Assert.Equal("Building the nginx module failed (exit code 1). The log shows why.", error.Message);
        Assert.Equal(conf, _kit.Machine.Text(SimulatedNginxMachine.NginxConf));
        Assert.Contains("rm -rf /var/lib/runova/waf-build", _kit.Machine.Commands);
    }

    [Fact]
    public async Task When_nginx_refuses_the_module_nginx_conf_is_put_back_and_the_job_fails_with_its_reason()
    {
        await _kit.SetUpAsync();
        FromNginxOrg();
        var conf = _kit.Machine.Text(SimulatedNginxMachine.NginxConf);
        _kit.Machine.TestFailure = machine => NginxConfWiring.IsFirewallModuleWired(machine.Text(SimulatedNginxMachine.NginxConf)!, NginxLayout.Debian)
            ? "nginx: [emerg] module \"/usr/lib/nginx/modules/ngx_http_modsecurity_module.so\" version 1030000 instead of 1030009"
            : null;

        var error = await Assert.ThrowsAsync<JobFailedException>(() => Setup().InstallAsync(_kit.Layout, _job.Context, Cancel));

        Assert.StartsWith("nginx refused the firewall's module, so nginx.conf was put back as it was.", error.Message, StringComparison.Ordinal);
        Assert.Equal(conf, _kit.Machine.Text(SimulatedNginxMachine.NginxConf));
        Assert.Contains("version 1030000 instead of 1030009", await LogAsync(), StringComparison.Ordinal);
        Assert.False((await _kit.InspectAsync()).FirewallInstalled);
    }

    [Fact]
    public async Task Status_says_whether_it_can_be_installed()
    {
        using var bare = new NginxKit();

        Assert.Equal(new WafStatus(false, false), await Setup().StatusAsync(bare.Layout, Cancel) with { Problem = null });
        await _kit.SetUpAsync();
        Assert.Equal(new WafStatus(false, true), await Setup().StatusAsync(_kit.Layout, Cancel));
    }

    /// <summary>The first line of a file Runova wrote is its comment; the rest is what nginx reads.</summary>
    private static string Body(string? text) => string.Join('\n', (text ?? string.Empty).Split('\n').Where(line => !line.StartsWith('#')));

    private sealed class RockyCase : IDisposable
    {
        private readonly FakeCrsSource _crs = new();

        public RockyCase()
        {
            Kit = new NginxKit(os: _rocky);
            Kit.Machine.WriteText("/etc/os-release", "ID=\"rocky\"\nVERSION_ID=\"9.5\"\n");
            var (archive, release) = CrsArchive();
            _crs.Archive = archive;
            Setup = new WafSetup(Kit.Control, Kit.SeLinux, Kit.SigningKey, _crs, _rocky, release);
        }

        public NginxKit Kit { get; }

        public TestJob Job { get; } = new(JobKind.WafInstall);

        public WafSetup Setup { get; }

        public void Dispose()
        {
            Kit.Dispose();
            Job.Dispose();
        }
    }
}

/// <summary>Hands out the archive it holds instead of downloading the rule set.</summary>
internal sealed class FakeCrsSource : ICrsSource
{
    public byte[]? Archive { get; set; }

    public Task<byte[]> DownloadAsync(CrsRelease release, CancellationToken cancellationToken) =>
        Task.FromResult(Archive ?? throw new HttpRequestException("offline"));
}
