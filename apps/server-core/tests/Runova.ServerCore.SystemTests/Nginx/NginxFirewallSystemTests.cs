using System.Text;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.SystemTests.Nginx;

public sealed class DebianNginxFirewallTests(DebianNginxFixture fixture) : NginxFirewallSystemTests(fixture, _debian), IClassFixture<DebianNginxFixture>
{
    private static readonly OsInfo _debian = new("debian", "13", "Debian GNU/Linux 13 (trixie)", OsFamily.Debian, Supported: true);
}

public sealed class RockyNginxFirewallTests(RockyNginxFixture fixture) : NginxFirewallSystemTests(fixture, _rocky), IClassFixture<RockyNginxFixture>
{
    private static readonly OsInfo _rocky = new("rocky", "9.6", "Rocky Linux 9.6 (Blue Onyx)", OsFamily.Rhel, Supported: true);
}

/// <summary>
/// T041 against real nginx.org nginx: the core installs the firewall for requests the way it does
/// on a server without Docker (libmodsecurity from the distribution, the module built on the server
/// for that nginx, the Core Rule Set from its pinned release), then a site in Block answers an SQL
/// injection with 403, in Detect only lets it through with an entry in the audit log the core can
/// read, and lets it through on an excluded path while still refusing it elsewhere.
/// </summary>
public abstract class NginxFirewallSystemTests(NginxHarnessFixture fixture, OsInfo os)
{
    private const string Domain = "waf.test";
    private const string SiteId = "waf-app";
    private const string Injection = "?id=1%27%20OR%20%271%27=%271";

    private static readonly SemaphoreSlim _installing = new(1, 1);
    private static readonly HashSet<string> _installed = [];

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static string[] Http(string path) => ["-o", "/dev/null", "-w", "%{http_code}", "--resolve", $"{Domain}:80:127.0.0.1", $"http://{Domain}{path}"];

    [Fact]
    public async Task In_Block_an_SQL_injection_gets_403_and_a_plain_request_is_served()
    {
        var core = await InstallAsync();

        await ApplyAsync(core, new NginxSiteFirewall(NginxFirewallMode.Block));

        Assert.Equal("403", await StatusAsync(core, "/search" + Injection));
        Assert.Equal("200", await StatusAsync(core, "/search?q=shoes"));
        var finding = await FindingAsync(core, "/search" + Injection);
        Assert.Equal(SiteId, finding.SiteId);
        Assert.True(finding.Blocked);
    }

    [Fact]
    public async Task In_Detect_only_an_SQL_injection_goes_through_and_is_logged_for_the_core()
    {
        var core = await InstallAsync();

        await ApplyAsync(core, new NginxSiteFirewall(NginxFirewallMode.DetectOnly));

        Assert.Equal("200", await StatusAsync(core, "/detect" + Injection));
        var finding = await FindingAsync(core, "/detect" + Injection);
        Assert.Equal(SiteId, finding.SiteId);
        Assert.True(finding.WouldBlock);
        Assert.False(finding.Blocked);
        Assert.Equal(200, finding.Status);
        Assert.Contains(finding.Rules, rule => rule.RuleId is >= 942_000 and < 943_000);
    }

    [Fact]
    public async Task In_Block_an_excluded_path_lets_the_injection_through_and_other_paths_still_refuse_it()
    {
        var core = await InstallAsync();

        await ApplyAsync(core, new NginxSiteFirewall(NginxFirewallMode.Block, Exclusions: [new NginxFirewallExclusion(null, "/hooks")]));

        // Its own path: the tests share the container's audit log, and the Block test looks up /search.
        Assert.Equal("200", await StatusAsync(core, "/hooks/stripe" + Injection));
        Assert.Equal("403", await StatusAsync(core, "/account" + Injection));
    }

    /// <summary>Installs the firewall once per container, through the core's own setup code.</summary>
    private async Task<NginxApplySystemTests.Core> InstallAsync()
    {
        DockerCli.RequireAvailable();
        var harness = await fixture.GetAsync();
        var core = NginxApplySystemTests.Connect(harness);
        await _installing.WaitAsync(Cancel);
        try
        {
            if (_installed.Add(harness.Nginx))
            {
                // A site has to be live first: the firewall only installs into nginx the core manages.
                var plain = await core.ApplyAsync(new NginxConfiguration([Site(null)], []));
                Assert.True(plain.Applied, string.Join("\n", plain.Problems) + plain.Error);
                var folder = Directory.CreateTempSubdirectory("runova-waf-job-").FullName;
                var logPath = Path.Combine(folder, "job.log");
                var setup = new WafSetup(core.Control, new NginxSeLinux(core.Machine), new HttpNginxSigningKeySource(), new HttpCrsSource(), os, CrsRelease.Default);
                try
                {
                    using var log = JobLogWriter.Create(logPath, JobEngine.DefaultMaxLogBytes, TimeProvider.System, () => { });
                    var job = new JobContext(Guid.NewGuid(), JobKind.WafInstall, log, new Redactor());
                    await setup.InstallAsync(core.Layout, job, Cancel);
                }
                catch (Exception error)
                {
                    using var reader = new JobLogReader(logPath);
                    var lines = string.Join('\n', (await reader.ReadNewAsync(Cancel)).Select(line => line.Text).TakeLast(80));
                    throw new InvalidOperationException($"Installing the firewall failed: {error.Message}\n{lines}", error);
                }
                finally
                {
                    Directory.Delete(folder, recursive: true);
                }

                var status = await setup.StatusAsync(core.Layout, Cancel);
                Assert.True(status.Installed, status.Problem);
                Assert.Equal(CrsRelease.Default.Version, status.RuleSet);
            }
        }
        catch
        {
            _installed.Remove(harness.Nginx);
            throw;
        }
        finally
        {
            _installing.Release();
        }

        return core;
    }

    private static NginxSite Site(NginxSiteFirewall? firewall) =>
        NginxApplySystemTests.Site(SiteId, Domain) with { BasicAuth = null, Firewall = firewall };

    private static async Task ApplyAsync(NginxApplySystemTests.Core core, NginxSiteFirewall firewall)
    {
        var inspection = await core.Control.InspectAsync(core.Layout, Cancel);
        Assert.True(inspection.FirewallInstalled);
        var applied = await core.ApplyAsync(new NginxConfiguration([Site(firewall)], []) { FirewallInstalled = true });
        Assert.True(applied.Applied, string.Join("\n", applied.Problems) + applied.Error);
        Assert.Equal(0, (await core.Harness.ShellAsync("nginx -t 2>&1", Cancel)).ExitCode);
    }

    private static async Task<string> StatusAsync(NginxApplySystemTests.Core core, string path) =>
        (await core.Harness.CurlRawAsync(Cancel, Http(path))).Output.Trim();

    /// <summary>
    /// The one entry for a request in the audit log, read as the core reads it. ModSecurity writes
    /// it once the response is sent, so it may take a moment to show.
    /// </summary>
    private static async Task<FirewallFinding> FindingAsync(NginxApplySystemTests.Core core, string uri)
    {
        var text = string.Empty;
        for (var attempt = 0; attempt < 40; attempt++)
        {
            text = await core.Machine.ReadTextAsync(core.Layout.FirewallAuditLog, Cancel) ?? string.Empty;
            var findings = text.Split('\n', StringSplitOptions.RemoveEmptyEntries)
                .Select(line => FirewallAuditParser.Parse(Encoding.UTF8.GetBytes(line)))
                .OfType<FirewallFinding>()
                .Where(finding => finding.Uri == uri)
                .ToList();
            if (findings.Count > 0)
            {
                return Assert.Single(findings);
            }

            await Task.Delay(250, Cancel);
        }

        throw new InvalidOperationException($"No audit log entry for {uri}. The log holds:\n{text}");
    }
}
