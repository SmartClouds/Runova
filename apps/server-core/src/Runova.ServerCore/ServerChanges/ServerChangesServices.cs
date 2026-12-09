using Microsoft.Extensions.DependencyInjection.Extensions;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Hosting;
using Runova.ServerCore.MalwareScan;

namespace Runova.ServerCore.ServerChanges;

/// <summary>What the hub's Server changes methods use (T037): the check, and sshd's log to tell which key the caller signed in with.</summary>
internal sealed record ServerChangesServices(ServerChangesService Changes, ISshLoginLog Logins);

internal static class ServerChangesRegistration
{
    /// <summary>The Server changes check: the real server's files, the markers, the check and its rounds.</summary>
    public static IServiceCollection AddCoreServerChanges(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddSingleton(new ServerChangesOptions());
        services.TryAddSingleton<IFileOwners, UnixFileOwners>();
        services.TryAddSingleton<IServerFiles>(provider => new LinuxServerFiles(provider.GetRequiredService<IFileOwners>()));
        services.TryAddSingleton(provider => new ExpectedServerChanges(
            provider.GetRequiredService<CoreDirectories>().Data,
            provider.GetRequiredService<TimeProvider>()));
        services.AddSingleton<ServerChangesService>();
        services.AddSingleton<ServerChangesServices>();
        services.AddSingleton<ServerChangesMonitor>();
        services.AddHostedService(provider => provider.GetRequiredService<ServerChangesMonitor>());
        return services;
    }
}

/// <summary>
/// Runs the check by itself: the files every few minutes (stamps first, everything every few
/// hours) and the SUID walk every half hour. The first round takes the baseline.
/// </summary>
internal sealed partial class ServerChangesMonitor(
    ServerChangesOptions options,
    ServerChangesService changes,
    TimeProvider time,
    ILogger<ServerChangesMonitor> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.RunInBackground)
        {
            return;
        }

        await Task.Delay(options.FirstDelay, time, stoppingToken);
        var lastFull = DateTimeOffset.MinValue;
        var lastWalk = DateTimeOffset.MinValue;
        while (!stoppingToken.IsCancellationRequested)
        {
            var now = time.GetUtcNow();
            var scope = CheckScope.Quick;
            if (now - lastFull >= options.FullReadEvery)
            {
                scope |= CheckScope.Full;
                lastFull = now;
            }

            if (now - lastWalk >= options.SetIdEvery)
            {
                scope |= CheckScope.Walk;
                lastWalk = now;
            }

            try
            {
                await changes.CheckAsync(scope, stoppingToken);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                LogCheckFailed(logger, error);
            }

            // A delay loop, not PeriodicTimer: a clock that jumps ahead must not run every missed round.
            await Task.Delay(options.CheckEvery, time, stoppingToken);
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "The Server changes check failed.")]
    private static partial void LogCheckFailed(ILogger logger, Exception error);
}
