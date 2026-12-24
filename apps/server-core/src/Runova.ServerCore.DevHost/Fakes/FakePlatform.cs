using System.Net;
using Runova.ServerCore.Assistant;
using Runova.ServerCore.Certificates;
using Runova.ServerCore.Cloudflare;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Platform;
using Runova.ServerCore.Stacks;
using Runova.ServerCore.Updates;

namespace Runova.ServerCore.DevHost.Fakes;

/// <summary>
/// Puts the pretend machine in place of the Linux platform layer. Only the DevHost calls this,
/// and the DevHost is never published, so none of it can reach a real server.
/// </summary>
internal static class FakePlatform
{
    public static void Add(IServiceCollection services)
    {
        services.AddSingleton<FakeServer>();
        services.AddSingleton<FakeProbe>();
        services.AddSingleton<ISystemProbe>(provider => provider.GetRequiredService<FakeProbe>());
        services.AddSingleton<IPackageManager, FakePackages>();
        services.AddSingleton<IServiceManager, FakeServices>();
        services.AddSingleton<ISystemInfoSource, FakeSystemInfo>();
        services.AddSingleton<IPowerControl, FakePower>();
        services.AddSingleton<IStartupFilter, RebootingFilter>();

        services.AddSingleton<FakeFirewall>();
        services.AddSingleton<IFirewallBackendSource>(provider => provider.GetRequiredService<FakeFirewall>());
        services.AddSingleton<IFirewallTimer, FakeFirewallTimer>();
        services.AddSingleton<ISshdSettings, FakeSshd>();
        services.AddSingleton<ICallerConnections, FakeCallerConnections>();
        services.AddSingleton<IExposureSource, FakeExposure>();

        // sshd for the Security center (E15): passwords on, every connection a key login.
        // The Server changes check (T037): the pretend server's files, where /dev/server/changes plants a key.
        services.AddSingleton(provider => new FakeServerFiles(provider.GetRequiredService<TimeProvider>()));
        services.AddSingleton<Runova.ServerCore.ServerChanges.IServerFiles>(provider => provider.GetRequiredService<FakeServerFiles>());
        services.AddSingleton(new Runova.ServerCore.ServerChanges.ServerChangesOptions(FirstAfter: TimeSpan.FromSeconds(2), Every: TimeSpan.FromSeconds(10), WalkEvery: TimeSpan.FromSeconds(10)));
        services.AddSingleton<FakeSshMachine>();
        services.AddSingleton<ISshMachine>(provider => provider.GetRequiredService<FakeSshMachine>());
        services.AddSingleton<FakeSshLoginLog>();
        services.AddSingleton<ISshLoginLog>(provider => provider.GetRequiredService<FakeSshLoginLog>());
        services.AddSingleton<ISshHardeningTimer, FakeSshHardeningTimer>();

        // sshd's log for the SSH guard (T031): wrong passwords only when /dev/ssh/failures adds them.
        services.AddSingleton<DevSshLog>();
        services.AddSingleton<ISshLog>(provider => provider.GetRequiredService<DevSshLog>());
        // Sign-ins (T033) from /dev/ssh/sign-ins, with the country it gives, and a short grace for
        // the app's own connection so a notice arrives within a guard tick or two.
        services.AddSingleton<DevCountries>();
        services.AddSingleton(new SshSignInOptions(AppGrace: TimeSpan.FromSeconds(2)));

        // Docker: two compose projects with moving stats, growing logs and consoles (E06).
        services.AddSingleton(provider =>
        {
            var engine = new InMemoryDockerEngine(provider.GetRequiredService<TimeProvider>());
            // A private registry (E08) whose images only pull with this sign-in.
            engine.PrivateRegistries[DevHost.DevRegistry] = (DevHost.DevRegistryUser, DevHost.DevRegistryToken);
            // E09 adds a crash-looping "newsletter" sender for the problems feed and the Deploy AI,
            // T040 an "ops" agent holding the Docker socket for the Security checklist.
            return engine.WithCrashLoop().WithRiskyContainer();
        });
        services.AddSingleton<IDockerEngine>(provider => provider.GetRequiredService<InMemoryDockerEngine>());
        services.AddSingleton<IDockerSetup, FakeDockerSetup>();

        // The process watch (T038): normal trees for the pretend containers; /dev/processes/suspicious plants a web shell.
        services.AddSingleton(provider => new FakeProcesses(provider.GetRequiredService<InMemoryDockerEngine>(), provider.GetRequiredService<TimeProvider>()));
        services.AddSingleton<Runova.ServerCore.ProcessWatch.IProcReader>(provider => provider.GetRequiredService<FakeProcesses>());
        services.AddSingleton<Runova.ServerCore.ProcessWatch.IProcessSignals>(provider => provider.GetRequiredService<FakeProcesses>());
        services.AddSingleton(new Runova.ServerCore.ProcessWatch.ProcessWatchOptions(FirstAfter: TimeSpan.FromSeconds(3), Every: TimeSpan.FromSeconds(15), CorePid: FakeProcesses.CorePid));

        // Server backups (E28): Docker as the pretend engine shows it, destinations in memory.
        FakeBackups.Add(services);

        // Compose stacks (E07): docker compose on the pretend engine, a few lines a second.
        services.AddSingleton(provider => new SimulatedCompose(
            provider.GetRequiredService<InMemoryDockerEngine>(),
            provider.GetRequiredService<TimeProvider>()));
        services.AddSingleton<IComposeRunner>(provider => provider.GetRequiredService<SimulatedCompose>());

        // Websites and certificates: nginx.org's nginx installed and running but not set up yet,
        // a pretend CA, and upstream names that all resolve to a documentation address.
        services.AddSingleton(_ => new SimulatedNginxMachine(installed: true));
        // Website traffic (E109): no download of DB-IP's country file from a developer's machine.
        services.AddSingleton(new Traffic.GeoDownload(new OfflineGeoDownloads()));
        // Shared blocklists (T039): never the real providers from a developer's machine. The e2e
        // tests pass --DevHost:BlocklistBaseUrl=http://127.0.0.1:<port>/ for a list server of their
        // own; without it every download fails at once on the discard port.
        services.AddSingleton(provider => Blocklists.BlocklistOptions.Default with
        {
            BaseUrl = provider.GetRequiredService<IConfiguration>()["DevHost:BlocklistBaseUrl"] is { Length: > 0 } url ? url : "http://127.0.0.1:9/",
            FirstTickAfter = TimeSpan.FromSeconds(5),
            Timeout = TimeSpan.FromSeconds(10),
        });
        services.AddSingleton<INginxMachine>(provider => provider.GetRequiredService<SimulatedNginxMachine>());
        services.AddSingleton<ICertificateAuthorities, FakeCertificateAuthorities>();
        services.AddSingleton<IUpstreamResolver, FakeResolver>();

        // Cloudflare (E14): its ranges and a DNS API in memory, and DNS-01 records without the wait.
        services.AddSingleton<FakeCloudflare>();
        services.AddSingleton<ICloudflareRangeSource>(provider => provider.GetRequiredService<FakeCloudflare>());
        services.AddSingleton<ICloudflareDnsApi>(provider => provider.GetRequiredService<FakeCloudflare>());
        services.AddSingleton(new CloudflareDns01Options(TimeSpan.Zero));
        // The Cloudflare Tunnel (E95): cloudflared and Mesh pretend, connected as soon as started.
        services.AddSingleton<FakeCloudflaredMachine>();
        services.AddSingleton<ICloudflared>(provider => provider.GetRequiredService<FakeCloudflaredMachine>());
        services.AddSingleton<ICloudflaredHealth>(provider => provider.GetRequiredService<FakeCloudflaredMachine>());
        services.AddSingleton<ICloudflareMesh>(provider => provider.GetRequiredService<FakeCloudflaredMachine>());
        services.AddSingleton<ICoreDomainReach, FakeCoreDomainReach>();
        // The Deploy AI's exec stream and the journal (E09): recorded and answered, never run.
        services.AddSingleton<FakeExecRunner>();
        services.AddSingleton<IExecRunner>(provider => provider.GetRequiredService<FakeExecRunner>());
        services.AddSingleton<IJournalSource, FakeJournal>();
    }

    private sealed class FakeResolver : IUpstreamResolver
    {
        public Task<IPAddress[]> ResolveAsync(string host, CancellationToken cancellationToken) =>
            Task.FromResult(new[] { IPAddress.Parse("192.0.2.10") });
    }

    /// <summary>While the pretend server reboots, nothing answers but 503, as nothing would answer at all.</summary>
    private sealed class RebootingFilter(FakeServer server) : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (context, following) =>
            {
                if (server.Rebooting)
                {
                    context.Response.StatusCode = StatusCodes.Status503ServiceUnavailable;
                    return;
                }

                await following(context);
            });
            next(app);
        };
    }
}
