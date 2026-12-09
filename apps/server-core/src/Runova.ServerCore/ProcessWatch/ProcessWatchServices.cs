using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Runova.ServerCore.ProcessWatch;

internal static class ProcessWatchRegistration
{
    /// <summary>The process watch (T038): the real /proc, kills through a pidfd, the check and its rounds.</summary>
    public static IServiceCollection AddCoreProcessWatch(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddSingleton(new ProcessWatchOptions());
        services.TryAddSingleton<IProcReader>(provider => new LinuxProcReader(provider.GetRequiredService<ProcessWatchOptions>()));
        services.TryAddSingleton<IProcessSignals, LinuxProcessSignals>();
        services.AddSingleton<ProcessWatchService>();
        services.AddSingleton<ProcessWatchMonitor>();
        services.AddHostedService(provider => provider.GetRequiredService<ProcessWatchMonitor>());
        return services;
    }
}

/// <summary>Runs the check by itself once a minute (T038), the first one shortly after start.</summary>
internal sealed partial class ProcessWatchMonitor(
    ProcessWatchOptions options,
    ProcessWatchService watch,
    TimeProvider time,
    ILogger<ProcessWatchMonitor> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.RunInBackground)
        {
            return;
        }

        await Task.Delay(options.FirstDelay, time, stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await watch.CheckAsync(stoppingToken);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                LogCheckFailed(logger, error);
            }

            // A delay loop, not PeriodicTimer: a clock that jumps ahead must not run every missed round.
            await Task.Delay(options.CheckEvery, time, stoppingToken);
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "The process watch check failed.")]
    private static partial void LogCheckFailed(ILogger logger, Exception error);
}
