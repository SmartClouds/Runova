using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// When the file check runs by itself (T032). RunInBackground: the hourly round over every site
/// (Every, first FirstAfter after start). WatchShellAlerts: a check of a site as soon as a web
/// shell answered on it (T030). The tests turn both off.
/// </summary>
internal sealed record FileIntegrityOptions(bool RunInBackground = true, bool WatchShellAlerts = true, TimeSpan? Every = null, TimeSpan? FirstAfter = null)
{
    public static readonly TimeSpan DefaultEvery = TimeSpan.FromHours(1);

    public static readonly TimeSpan DefaultFirstAfter = TimeSpan.FromMinutes(5);
}

/// <summary>Runs the hourly round, and a site's check when a web shell answered on it.</summary>
internal sealed partial class FileIntegrityScheduler(
    FileIntegrityOptions options,
    FileCheckJobs jobs,
    AlertCenter alerts,
    TimeProvider time,
    ILogger<FileIntegrityScheduler> logger) : BackgroundService
{
    /// <summary>
    /// A web shell answered on the site: check its files now. Each change of the open alert counts
    /// (raised, raised again for a new path, acknowledged); resolving it does not.
    /// </summary>
    public async Task<JobInfo?> OnAlertAsync(AlertInfo alert, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(alert);
        if (alert is not { Kind: AlertKind.WebShellAnswered, ResolvedAtUnixMs: null }
            || !alert.Resource.StartsWith(AttackMonitor.ResourcePrefix, StringComparison.Ordinal))
        {
            return null;
        }

        return await jobs.StartAsync(alert.Resource[AttackMonitor.ResourcePrefix.Length..], null, null, cancellationToken);
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var watching = options.WatchShellAlerts ? WatchAsync(stoppingToken) : Task.CompletedTask;
        if (options.RunInBackground)
        {
            await Task.Delay(options.FirstAfter ?? FileIntegrityOptions.DefaultFirstAfter, time, stoppingToken);
            using var timer = new PeriodicTimer(options.Every ?? FileIntegrityOptions.DefaultEvery, time);
            do
            {
                try
                {
                    await jobs.StartRoundAsync(stoppingToken);
                }
                catch (Exception error) when (error is not OperationCanceledException)
                {
                    LogRoundFailed(logger, error);
                }
            }
            while (await timer.WaitForNextTickAsync(stoppingToken));
        }

        await watching;
    }

    private async Task WatchAsync(CancellationToken stoppingToken)
    {
        // A subscriber that falls behind is let go; it subscribes again and carries on.
        while (!stoppingToken.IsCancellationRequested)
        {
            using var subscription = alerts.Subscribe();
            try
            {
                await foreach (var alert in subscription.Reader.ReadAllAsync(stoppingToken))
                {
                    try
                    {
                        await OnAlertAsync(alert, stoppingToken);
                    }
                    catch (Exception error) when (error is not OperationCanceledException)
                    {
                        LogTriggerFailed(logger, alert.Resource, error);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                return;
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "The hourly file check could not start")]
    private static partial void LogRoundFailed(ILogger logger, Exception error);

    [LoggerMessage(Level = LogLevel.Error, Message = "A file check for {Resource} could not start")]
    private static partial void LogTriggerFailed(ILogger logger, string resource, Exception error);
}
