using Microsoft.Extensions.DependencyInjection.Extensions;
using Runova.ServerCore.Backups;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Execution;
using Runova.ServerCore.Hosting;

namespace Runova.ServerCore.Hardening;

/// <summary>What the hub's Security center methods use, in one place so the hub takes one parameter for them.</summary>
/// <param name="Containers">The checklist's container facts (T040).</param>
/// <param name="Upstreams">The ports nginx must leave alone, which the checklist's port fix leaves alone too.</param>
internal sealed record SecurityCenterServices(
    SshHardeningManager Ssh,
    BackupService Backups,
    SshGuardServices Guard,
    ContainerChecks Containers,
    Nginx.UpstreamPolicy Upstreams);

/// <summary>The SSH guard (T031): its reader and alert, its blocks at the firewall, and the sign-ins it reads (T033).</summary>
internal sealed record SshGuardServices(SshGuard Guard, SshBlocks Blocks, SshSignInRecorder SignIns);

internal static class SecurityCenterRegistration
{
    /// <summary>
    /// sshd on Linux (its settings, its sign-in log and the rollback timer in systemd). The DevHost
    /// and the tests register fakes after this, which take its place.
    /// </summary>
    public static IServiceCollection AddCoreSecurityCenter(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.AddSingleton(new SshHardeningOptions());
        services.AddSingleton<ISshMachine>(provider => new LinuxSshMachine(
            provider.GetRequiredService<IProcessRunner>(),
            provider.GetRequiredService<OsInfo>().Family));
        services.AddSingleton<ISshLoginLog>(provider => new JournalSshLoginLog(provider.GetRequiredService<IProcessRunner>()));
        services.AddSingleton<ISshHardeningTimer>(provider => new SystemdSshHardeningTimer(
            provider.GetRequiredService<SystemdRunner>(),
            provider.GetRequiredService<SshHardeningOptions>(),
            provider.GetRequiredService<CoreDirectories>()));
        services.AddSingleton<SshHardeningManager>();
        services.AddSingleton<BackupService>();
        services.AddSingleton<ContainerChecks>();
        services.AddSshGuard();
        services.AddSingleton<SecurityCenterServices>();
        services.AddHostedService(provider => provider.GetRequiredService<SshHardeningManager>());
        return services;
    }

    /// <summary>
    /// The SSH guard: sshd's log through journalctl (or auth.log / secure), the firewall manager for
    /// blocks, the traffic allowlist and the apps' addresses for what is never blocked, and the
    /// sign-in recorder as the reader's one sink (T033). The DevHost registers a fake log after this.
    /// </summary>
    private static IServiceCollection AddSshGuard(this IServiceCollection services)
    {
        services.TryAddSingleton(new SshGuardOptions());
        services.TryAddSingleton(new SshLogReaderOptions());
        services.AddSingleton<ISshLog>(provider => new SshLogReader(
            provider.GetRequiredService<IProcessRunner>(),
            new LogFiles(),
            provider.GetRequiredService<TimeProvider>(),
            provider.GetRequiredService<SshLogReaderOptions>()));
        services.AddSingleton<ISshPasswordPolicy, SshdPasswordPolicy>();
        services.AddSingleton<IFirewallGuard>(provider => provider.GetRequiredService<Firewall.FirewallManager>());
        services.AddSingleton<ISshNeverBlockSource>(provider => new SshNeverBlockSource(
            provider.GetRequiredService<Traffic.IAppAddresses>(),
            provider.GetRequiredService<Traffic.TrafficManager>(),
            provider.GetRequiredService<Microsoft.EntityFrameworkCore.IDbContextFactory<Data.CoreDbContext>>(),
            provider.GetRequiredService<TimeProvider>()));
        services.AddSingleton<SshBlocks>();
        services.TryAddSingleton(new SshSignInOptions());
        services.AddSingleton<SshSignInRecorder>();
        services.AddSingleton<ISshEventSink>(provider => provider.GetRequiredService<SshSignInRecorder>());
        services.AddSingleton<SshGuard>();
        services.AddSingleton<SshGuardServices>();
        services.AddHostedService(provider => provider.GetRequiredService<SshGuard>());
        return services;
    }
}
