using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Sending;

/// <summary>
/// Sends what is due: at once after a press of Send, and at its time for the rest. A message is never
/// in two tries at the same moment, and a slow one holds nobody else up.
/// </summary>
internal sealed partial class OutboxRunner(IServiceScopeFactory scopes, TimeProvider time, ILogger<OutboxRunner> logger) : BackgroundService
{
    private const int AtOnce = 4;

    private static readonly TimeSpan _longestNap = TimeSpan.FromMinutes(1);

    private readonly ConcurrentDictionary<Guid, Task> _running = new();
    private readonly SemaphoreSlim _places = new(AtOnce, AtOnce);
    private readonly SemaphoreSlim _woken = new(0, 1);

    /// <summary>Something new may be due.</summary>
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

    /// <summary>Starts everything that is due, and waits until that and all that was running is done.</summary>
    public async Task RunDueAsync(CancellationToken cancellationToken)
    {
        await StartDueAsync(cancellationToken);
        await Task.WhenAll(_running.Values);
    }

    /// <returns>When the next one is due.</returns>
    private async Task<DateTimeOffset?> StartDueAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MailDbContext>();
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        var due = await db.Outgoing.AsNoTracking().Where(o => o.DueAt <= now).OrderBy(o => o.DueAt).Select(o => o.Id).ToListAsync(cancellationToken);
        foreach (var id in due)
        {
            var mayBegin = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            // In the list before it runs, so it can take itself out again however fast it is.
            mayBegin.SetResult(_running.TryAdd(id, RunAsync(id, mayBegin.Task, cancellationToken)));
        }

        return await db.Outgoing.AsNoTracking().Where(o => o.DueAt > now).MinAsync(o => o.DueAt, cancellationToken) is { } next
            ? DateTimeOffset.FromUnixTimeMilliseconds(next)
            : null;
    }

    private async Task RunAsync(Guid id, Task<bool> mayBegin, CancellationToken cancellationToken)
    {
        if (!await mayBegin)
        {
            return;
        }

        try
        {
            await _places.WaitAsync(cancellationToken);
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<Outbox>().TryAsync(id, cancellationToken);
            }
            finally
            {
                _places.Release();
            }
        }
        catch (Exception error)
        {
            if (!cancellationToken.IsCancellationRequested)
            {
                LogFailed(logger, error);
            }
        }
        finally
        {
            _running.TryRemove(id, out _);
        }
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            var nap = _longestNap;
            try
            {
                if (await StartDueAsync(stoppingToken) is { } next)
                {
                    nap = TimeSpan.FromMilliseconds(Math.Clamp((next - time.GetUtcNow()).TotalMilliseconds, 10, _longestNap.TotalMilliseconds));
                }
            }
            catch (Exception error) when (!stoppingToken.IsCancellationRequested)
            {
                LogFailed(logger, error);
            }

            using var rest = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            await Task.WhenAny(_woken.WaitAsync(rest.Token), Task.Delay(nap, time, rest.Token));
            await rest.CancelAsync();
        }

        await Task.WhenAll(_running.Values);
    }

    public override void Dispose()
    {
        _places.Dispose();
        _woken.Dispose();
        base.Dispose();
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Looking for mail to send failed. It is tried again in a minute.")]
    private static partial void LogFailed(ILogger logger, Exception error);
}
