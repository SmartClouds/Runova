using Runova.ServerCore.Contracts;
using Runova.ServerCore.Jobs;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// File checks as jobs (T032), so each has a log and shows with the server's other jobs: one site
/// at a time (asked for from the Files card, or started by a web shell that answered), or the
/// hourly round over every site. Asking for a site whose check already runs gives that job.
/// </summary>
internal sealed partial class FileCheckJobs(
    JobEngine jobs,
    FileChecker checker,
    SiteReleases sites,
    SiteFiles files,
    ReleaseManifests manifests,
    ILogger<FileCheckJobs> logger)
{
    public const string RoundLock = "files:all";

    public static string LockOf(string siteId) => "files:" + siteId;

    public async Task<JobInfo> StartAsync(string siteId, Guid? userId, string? userName, CancellationToken cancellationToken)
    {
        try
        {
            return await jobs.StartAsync(
                new JobRequest(JobKind.FileCheck, $"Check the files of {siteId}", [LockOf(siteId)], AttackMonitor.ResourcePrefix + siteId, userId, userName),
                (job, token) => RunAsync(siteId, job, token),
                cancellationToken);
        }
        catch (JobConflictException conflict)
        {
            return conflict.Holder;
        }
    }

    /// <summary>Every site, one after the other; null when a round is already running.</summary>
    public async Task<JobInfo?> StartRoundAsync(CancellationToken cancellationToken)
    {
        try
        {
            return await jobs.StartAsync(
                new JobRequest(JobKind.FileCheck, "Check the websites' files", [RoundLock], Cancellable: true),
                RunRoundAsync,
                cancellationToken);
        }
        catch (JobConflictException)
        {
            return null;
        }
    }

    private async Task RunAsync(string siteId, JobContext job, CancellationToken token)
    {
        try
        {
            var outcome = await checker.CheckAsync(siteId, line => job.Log(line), token);
            if (outcome.Problem is { } problem)
            {
                job.Log(problem, JobLogSource.Err);
            }
        }
        catch (FileCheckException error)
        {
            throw new JobFailedException(error.Message);
        }
    }

    private async Task RunRoundAsync(JobContext job, CancellationToken token)
    {
        await files.SweepAsync(token);
        var swept = await manifests.SweepAsync(token);
        if (swept > 0)
        {
            job.Log($"Removed {swept} manifests of releases that are gone.");
        }

        foreach (var siteId in await sites.SiteIdsAsync(token))
        {
            try
            {
                var outcome = await checker.CheckAsync(siteId, line => job.Log(line), token);
                if (outcome.Problem is { } problem)
                {
                    job.Log($"{siteId}: {problem}", JobLogSource.Err);
                }
            }
            catch (FileCheckException error)
            {
                // A site deleted while the round ran.
                job.Log($"{siteId}: {error.Message}", JobLogSource.Err);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                job.Log($"{siteId}: the check stopped on an unexpected error.", JobLogSource.Err);
                LogSiteFailed(logger, siteId, error);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "The file check of {SiteId} failed")]
    private static partial void LogSiteFailed(ILogger logger, string siteId, Exception error);
}
