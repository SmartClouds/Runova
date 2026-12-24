using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Assistant;
using Runova.ServerCore.Backups;
using Runova.ServerCore.Cloudflare;
using Runova.ServerCore.CoreDomain;
using Runova.ServerCore.Data;
using Runova.ServerCore.DevHost.Fakes;
using Runova.ServerCore.DirectTls;
using Runova.ServerCore.Docker;
using Runova.ServerCore.ErrorReporting;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Notifications;
using Runova.ServerCore.Platform;
using Runova.ServerCore.Stacks;
using Runova.ServerCore.Tests.Cloudflare;
using Runova.ServerCore.Tests.Docker;
using Runova.ServerCore.Tests.ErrorReporting;
using Runova.ServerCore.Tests.Hardening;
using Runova.ServerCore.Tests.Notifications;
using Runova.ServerCore.Tests.Traffic;
using Runova.ServerCore.Traffic;
using Runova.ServerCore.Updates;

namespace Runova.ServerCore.Tests;

/// <summary>
/// Boots the real web host through its entry point, with an in-memory server in place of Kestrel,
/// so every test exercises the same pipeline production runs. The machine underneath is fake: no
/// test reads the real /proc or starts apt, and every call that would change the server is logged
/// (<see cref="MutationLog"/>).
/// </summary>
public sealed class CoreFactory : WebApplicationFactory<Program>
{
    /// <summary>PBKDF2 rounds for the passwords tests set (production uses CoreIdentity.Pbkdf2Iterations).</summary>
    private const int TestPasswordIterations = 1_000;

    /// <summary>Each factory gets its own data folder, so no test touches /var/lib or a real key ring.</summary>
    private readonly string _dataDirectory = Path.Combine(Path.GetTempPath(), $"core-tests-{Guid.NewGuid():N}");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        PrepareDataDirectory();
        builder.UseEnvironment("Testing");
        builder.UseSetting("Core:DataDirectory", _dataDirectory);
        // Registry sign-ins (E08) go to a plain folder here: test machines have no tmpfs to spare.
        builder.UseSetting("Core:RuntimeDirectory", Path.Combine(_dataDirectory, "run"));
        builder.UseSetting("Core:RegistryAuthOnDisk", "allow");
        builder.UseSetting("Core:DirectTls:LoopbackOnly", "true");
        builder.ConfigureServices(services =>
        {
            // Production hashes with 210,000 PBKDF2 rounds, which is the point there and only CPU here:
            // a test signs in and steps up at least once, and thousands run side by side. A stored hash
            // with other rounds still verifies (Identity reads the count from the hash), so nothing a
            // test checks depends on it.
            services.Configure<PasswordHasherOptions>(options => options.IterationCount = TestPasswordIterations);

            services.AddSingleton<MutationLog>();
            services.AddSingleton<FakeSystemProbe>();
            services.AddSingleton<ISystemProbe>(provider => provider.GetRequiredService<FakeSystemProbe>());
            services.AddSingleton<FakePackageManager>();
            services.AddSingleton<IPackageManager>(provider => provider.GetRequiredService<FakePackageManager>());
            services.AddSingleton<FakeServiceManager>();
            services.AddSingleton<IServiceManager>(provider => provider.GetRequiredService<FakeServiceManager>());
            services.AddSingleton<IPowerControl, FakePowerControl>();
            services.AddSingleton<ISystemInfoSource, FakeSystemInfoSource>();
            services.AddSingleton<FakeFirewallBackend>();
            services.AddSingleton<IFirewallBackendSource>(provider => provider.GetRequiredService<FakeFirewallBackend>());
            services.AddSingleton<IFirewallTimer, FakeFirewallTimer>();
            services.AddSingleton<ISshdSettings, FakeSshd>();
            services.AddSingleton<FakeCallerConnections>();
            services.AddSingleton<ICallerConnections>(provider => provider.GetRequiredService<FakeCallerConnections>());
            services.AddSingleton<IExposureSource, FakeExposure>();

            // The Server changes check (T037): a pretend server's files in memory, checked only when a test asks.
            services.AddSingleton(provider => new FakeServerFiles(provider.GetRequiredService<TimeProvider>()));
            services.AddSingleton<Runova.ServerCore.ServerChanges.IServerFiles>(provider => provider.GetRequiredService<FakeServerFiles>());
            services.AddSingleton(new Runova.ServerCore.ServerChanges.ServerChangesOptions(RunInBackground: false, WalkPause: TimeSpan.Zero));

            // The process watch (T038): the pretend server's process table, checked only when a test asks.
            services.AddSingleton(provider => new FakeProcesses(provider.GetRequiredService<InMemoryDockerEngine>(), provider.GetRequiredService<TimeProvider>()));
            services.AddSingleton<Runova.ServerCore.ProcessWatch.IProcReader>(provider => provider.GetRequiredService<FakeProcesses>());
            services.AddSingleton<Runova.ServerCore.ProcessWatch.IProcessSignals>(provider => provider.GetRequiredService<FakeProcesses>());
            services.AddSingleton(new Runova.ServerCore.ProcessWatch.ProcessWatchOptions(RunInBackground: false, CorePid: FakeProcesses.CorePid));

            // sshd for the Security center: passwords on, connections signed in with a key unless a test says otherwise.
            services.AddSingleton<FakeSshMachine>();
            services.AddSingleton<ISshMachine>(provider => provider.GetRequiredService<FakeSshMachine>());
            services.AddSingleton<FakeSshLoginLog>();
            services.AddSingleton<ISshLoginLog>(provider => provider.GetRequiredService<FakeSshLoginLog>());
            services.AddSingleton<FakeSshHardeningTimer>();
            services.AddSingleton<ISshHardeningTimer>(provider => provider.GetRequiredService<FakeSshHardeningTimer>());
            // Direct TLS: the in-memory server binds no ports, so the listener counts as open
            // whenever the mode asks for it.
            services.AddSingleton<IDirectTlsBinding, FakeDirectTlsBinding>();
            // The core domain's loopback port for nginx (E44), the same way.
            services.AddSingleton<ICoreDomainBinding, FakeCoreDomainBinding>();

            // Docker: the pretend engine (shared with the DevHost) and an installer that only records.
            services.AddSingleton(provider => new InMemoryDockerEngine(provider.GetRequiredService<TimeProvider>()) { Tick = TimeSpan.FromMilliseconds(50) });
            services.AddSingleton<IDockerEngine>(provider => provider.GetRequiredService<InMemoryDockerEngine>());
            services.AddSingleton<FakeDockerSetup>();
            services.AddSingleton<IDockerSetup>(provider => provider.GetRequiredService<FakeDockerSetup>());

            // docker compose, simulated on the pretend engine without delays.
            services.AddSingleton(provider => new SimulatedCompose(
                provider.GetRequiredService<InMemoryDockerEngine>(),
                provider.GetRequiredService<TimeProvider>())
            { LineDelay = TimeSpan.Zero });
            services.AddSingleton<IComposeRunner>(provider => provider.GetRequiredService<SimulatedCompose>());

            // nginx on a simulated server, installed and running but not set up for Runova.
            services.AddSingleton(_ => new SimulatedNginxMachine(installed: true));
            services.AddSingleton<INginxMachine>(provider => provider.GetRequiredService<SimulatedNginxMachine>());
            // The firewall for requests (T041): a small stand-in rule set with its own pin, never GitHub.
            var (crsArchive, crsRelease) = Waf.WafSetupTests.CrsArchive();
            services.AddSingleton<Runova.ServerCore.Waf.ICrsSource>(new Waf.FakeCrsSource { Archive = crsArchive });
            services.AddSingleton(crsRelease);

            // Cloudflare (E14): never the real API, and no refresh unless a test asks for one.
            services.AddSingleton<FakeCloudflareApi>();
            services.AddSingleton<ICloudflareRangeSource>(provider => provider.GetRequiredService<FakeCloudflareApi>());
            services.AddSingleton<ICloudflareDnsApi>(provider => provider.GetRequiredService<FakeCloudflareApi>());
            services.AddSingleton(OriginLockOptions.Default with { RunInBackground = false });
            // The Cloudflare Tunnel (E95): cloudflared only records, and nothing watches it unless a test ticks.
            services.AddSingleton<FakeCloudflared>();
            services.AddSingleton<ICloudflared>(provider => provider.GetRequiredService<FakeCloudflared>());
            services.AddSingleton<ICloudflaredHealth>(provider => provider.GetRequiredService<FakeCloudflared>());
            services.AddSingleton<ICloudflareMesh>(provider => provider.GetRequiredService<FakeCloudflared>());
            services.AddSingleton<FakeCoreDomainReach>();
            services.AddSingleton<ICoreDomainReach>(provider => provider.GetRequiredService<FakeCoreDomainReach>());
            services.AddSingleton(CloudflareTunnelOptions.Default with { RunInBackground = false });
            services.AddSingleton(new CloudflareDns01Options(TimeSpan.Zero));
            // StreamExec and the journal (E09): recorded and answered, nothing runs.
            services.AddSingleton(provider => new FakeExecRunner(
                provider.GetRequiredService<InMemoryDockerEngine>(),
                provider.GetRequiredService<TimeProvider>())
            { LineDelay = TimeSpan.Zero });
            services.AddSingleton<IExecRunner>(provider => provider.GetRequiredService<FakeExecRunner>());
            services.AddSingleton<IJournalSource, FakeJournal>();

            // Error reporting (E29): a fake Sentry, so nothing a test logs ever leaves the machine.
            services.AddSingleton<FakeIngest>();
            services.AddSingleton<IErrorReportingTransport>(provider => new FakeIngestTransport(provider.GetRequiredService<FakeIngest>()));

            // Crash loops (E30): tests stop and kill containers all the time, so nothing watches for them.
            services.AddSingleton(new ContainerWatchOptions(RunInBackground: false));

            // Hangfire's workers (E28): only the tests that run a backup start them (HubServerBackupTests).
            services.AddSingleton(new BackupJobServerOptions(RunInBackground: false));

            // Website traffic (E109, E110): nothing tails the logs unless a test ticks the tailer, and
            // DB-IP's country file never comes from the internet.
            services.AddSingleton(new TrafficOptions(RunInBackground: false));

            // Shared blocklists (T039): no tick, and every list comes from a fake list server that
            // serves the fixtures at https://lists.test/<feed id>.
            services.AddSingleton(Runova.ServerCore.Blocklists.BlocklistOptions.Default with { RunInBackground = false, BaseUrl = Blocklists.FixtureLists.BaseUrl });
            services.AddSingleton(new Runova.ServerCore.Blocklists.BlocklistDownload(Blocklists.FixtureLists.Server()));

            // The SSH guard (T031): sshd's log in memory, read only when a test ticks the guard.
            services.AddSingleton(new SshGuardOptions(RunInBackground: false));

            // The file check (T032): no hourly round, and a web shell alert starts nothing unless a test asks.
            services.AddSingleton(new Runova.ServerCore.FileIntegrity.FileIntegrityOptions(RunInBackground: false, WatchShellAlerts: false));

            // The malware scan (T036): no nightly round, no alert trigger, no pacing and no ClamAV
            // unless a test asks, and owners on restore are recorded rather than set.
            services.AddSingleton(new Runova.ServerCore.MalwareScan.MalwareScanOptions(RunNightly: false, WatchAlerts: false)
            {
                Limits = new Runova.ServerCore.MalwareScan.ScanLimits(BytesPerSecond: null, Slice: null),
            });
            services.AddSingleton<MalwareScan.FakeFileOwners>();
            services.AddSingleton<MalwareScan.FakeClamAv>();
            services.AddSingleton<Runova.ServerCore.MalwareScan.IClamAv>(provider => provider.GetRequiredService<MalwareScan.FakeClamAv>());
            services.AddSingleton<Runova.ServerCore.MalwareScan.IFileOwners>(provider => provider.GetRequiredService<MalwareScan.FakeFileOwners>());
            services.AddSingleton<FakeSshLog>();
            services.AddSingleton<ISshLog>(provider => provider.GetRequiredService<FakeSshLog>());
            services.AddSingleton(new GeoDownload(new FakeGeoHttp()));

            // Telegram notifications (E30): a fake Bot API, so no alert a test raises reaches a chat.
            services.AddSingleton<FakeTelegramApi>();
            services.AddSingleton<ITelegramTransport>(provider => new FakeTelegramTransport(provider.GetRequiredService<FakeTelegramApi>().Handler));
        });
    }

    /// <summary>
    /// The data folder as the core's first start would leave it: private, with a migrated database.
    /// The core still prepares it as it starts. A host built twice from one factory (WithWebHostBuilder
    /// builds its own) finds the database already there.
    /// </summary>
    private void PrepareDataDirectory()
    {
        var database = CoreDatabase.PathIn(_dataDirectory);
        if (File.Exists(database))
        {
            return;
        }

        if (OperatingSystem.IsWindows())
        {
            Directory.CreateDirectory(_dataDirectory);
        }
        else
        {
            Directory.CreateDirectory(_dataDirectory, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }

        MigratedDatabase.CopyTo(database);
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing)
        {
            TestFolders.Delete(_dataDirectory);
        }
    }
}
