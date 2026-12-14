using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Push;

/// <summary>
/// Tells runovahq.com which phones have something new. What waits is in the database, written together
/// with the message, so neither a restart nor an hour without a connection loses a phone's push.
/// </summary>
internal sealed partial class PushRunner(
    PushConnection runova, IDbContextFactory<MailDbContext> contexts, TimeProvider time, ILogger<PushRunner> logger) : BackgroundService
{
    /// <summary>How many phones go into one request. runovahq.com takes no more.</summary>
    private const int AtOnce = 100;

    /// <summary>News that is older wakes nobody: the phone has looked by itself since then.</summary>
    private static readonly TimeSpan _goodFor = TimeSpan.FromHours(1);

    /// <summary>Stays under the sixty requests a minute a server has there, and merges a burst.</summary>
    private static readonly TimeSpan _between = TimeSpan.FromMilliseconds(1100);

    private static readonly TimeSpan _firstRetry = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan _longestRetry = TimeSpan.FromMinutes(5);

    private readonly SemaphoreSlim _woken = new(0, 1);
    private volatile string? _trouble;

    /// <summary>What goes wrong right now, while it is tried again.</summary>
    public string? Trouble => _trouble;

    /// <summary>
    /// Notes new mail for the phones of a person. It runs inside the change that stores the message.
    /// Call <see cref="Wake"/> after that.
    /// </summary>
    public static Task NoteAsync(MailDbContext db, Guid userId, Guid messageId, long now, CancellationToken cancellationToken) =>
        db.PushSubscriptions
            .Where(p => db.Sessions.Any(s => s.Id == p.SessionId && s.UserId == userId))
            .ExecuteUpdateAsync(
                set => set.SetProperty(p => p.MessageId, messageId).SetProperty(p => p.WaitingSince, p => p.WaitingSince ?? now).SetProperty(p => p.Turn, p => p.Turn + 1),
                cancellationToken);

    /// <summary>There may be something to tell.</summary>
    public void Wake()
    {
        try
        {
            _woken.Release();
        }
        catch (SemaphoreFullException)
        {
            // It is about to look already.
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var failures = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            var told = Told.Nothing;
            try
            {
                told = await TellAsync(stoppingToken);
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                LogFailed(logger, error);
                told = Told.Failed;
            }

            failures = told is Told.Failed ? failures + 1 : 0;
            if (told is Told.Failed)
            {
                var pause = _firstRetry * Math.Pow(2, Math.Min(failures - 1, 10));
                await Task.Delay(pause < _longestRetry ? pause : _longestRetry, time, stoppingToken);
            }
            else if (told is Told.Something)
            {
                await Task.Delay(_between, time, stoppingToken);
            }
            else
            {
                await _woken.WaitAsync(stoppingToken);
            }
        }
    }

    private enum Told
    {
        Nothing,
        Something,
        Failed,
    }

    private async Task<Told> TellAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var now = time.GetUtcNow();
        var oldest = now.Subtract(_goodFor).ToUnixTimeMilliseconds();
        await db.PushSubscriptions.Where(p => p.WaitingSince < oldest).ExecuteUpdateAsync(
            set => set.SetProperty(p => p.MessageId, (Guid?)null).SetProperty(p => p.WaitingSince, (long?)null), cancellationToken);
        if (!await db.PushServers.AnyAsync(s => s.Problem == null, cancellationToken))
        {
            return Told.Nothing;
        }

        var at = now.ToUnixTimeMilliseconds();
        var phones = await db.PushSubscriptions.AsNoTracking()
            .Where(p => p.MessageId != null && db.Sessions.Any(s =>
                s.Id == p.SessionId && s.RevokedAt == null && s.ExpiresAt > at && db.Users.Any(u => u.Id == s.UserId && u.DisabledAt == null)))
            .OrderBy(p => p.WaitingSince)
            .Take(AtOnce)
            .ToListAsync(cancellationToken);
        if (phones.Count == 0)
        {
            _trouble = null;
            return Told.Nothing;
        }

        var (answer, gone) = await runova.TellAsync(phones, cancellationToken);
        _trouble = answer is PushAnswer.Failed ? $"{runova.Host} does not answer. It is tried again." : null;
        if (answer is PushAnswer.Failed)
        {
            return Told.Failed;
        }

        if (answer is PushAnswer.Unknown)
        {
            LogUnknown(logger, runova.Host);
            await db.PushServers.ExecuteUpdateAsync(
                set => set.SetProperty(s => s.Problem, $"{runova.Host} does not know this server any more. Connect it again with a new key."), cancellationToken);
            return Told.Nothing;
        }

        if (answer is PushAnswer.Refused)
        {
            LogRefused(logger, runova.Host);
        }

        foreach (var phone in phones)
        {
            var mine = db.PushSubscriptions.Where(p => p.SessionId == phone.SessionId);
            if (gone.Contains(phone.SubscriptionId))
            {
                await mine.Where(p => p.SubscriptionId == phone.SubscriptionId).ExecuteDeleteAsync(cancellationToken);
            }
            else
            {
                await mine.Where(p => p.Turn == phone.Turn).ExecuteUpdateAsync(
                    set => set.SetProperty(p => p.MessageId, (Guid?)null).SetProperty(p => p.WaitingSince, (long?)null), cancellationToken);
            }
        }

        if (answer is PushAnswer.Taken)
        {
            await db.PushServers.ExecuteUpdateAsync(set => set.SetProperty(s => s.SentAt, at), cancellationToken);
        }

        return Told.Something;
    }

    public override void Dispose()
    {
        _woken.Dispose();
        base.Dispose();
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Telling phones about new mail failed. It is tried again.")]
    private static partial void LogFailed(ILogger logger, Exception error);

    [LoggerMessage(Level = LogLevel.Warning, Message = "{Host} does not know this server any more, so phones hear nothing until it is connected again")]
    private static partial void LogUnknown(ILogger logger, string host);

    [LoggerMessage(Level = LogLevel.Warning, Message = "{Host} did not take what this server told it. Is the server up to date?")]
    private static partial void LogRefused(ILogger logger, string host);
}
