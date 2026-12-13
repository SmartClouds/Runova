using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

/// <summary>
/// How far a backup is. <c>Step</c> is <c>snapshot</c>, <c>files</c> or <c>upload</c>, and <c>Done</c> and
/// <c>Total</c> count mail files.
/// </summary>
internal sealed record RunningDto(string Step, int Done, int Total);

/// <summary>
/// Makes backups, one at a time. A snapshot is always made here first. Then, with a place somewhere
/// else, the mail files go there that are not there yet, and the snapshot that names them last.
/// </summary>
internal sealed partial class BackupRunner(
    IServiceScopeFactory scopes, Snapshots snapshots, IHostApplicationLifetime lifetime, TimeProvider time, ILogger<BackupRunner> logger) : IDisposable
{
    public const string BackupsFolder = "backups/";

    /// <summary>One file is in memory while it goes, and one can be 26 MB.</summary>
    private const int AtOnce = 4;

    /// <summary>Two at night by UTC. There is no good hour for everybody.</summary>
    private static readonly TimeSpan _hour = TimeSpan.FromHours(2);
    private static readonly TimeSpan _pauseAfterFailure = TimeSpan.FromHours(1);

    private readonly SemaphoreSlim _one = new(1, 1);
    private volatile RunningDto? _running;
    private Task _last = Task.CompletedTask;

    public RunningDto? Running => _running;

    public void Dispose() => _one.Dispose();

    /// <summary>Starts one and does not wait for it.</summary>
    /// <returns>False when one is running already.</returns>
    public bool TryStart()
    {
        if (!_one.Wait(0))
        {
            return false;
        }

        _running = new RunningDto("snapshot", 0, 0);
        _last = Task.Run(() => RunAsync(lifetime.ApplicationStopping));
        return true;
    }

    /// <summary>Runs one when the last night has none yet, and waits for it.</summary>
    public async Task RunIfDueAsync(CancellationToken cancellationToken)
    {
        if (await IsDueAsync(cancellationToken) && TryStart())
        {
            await _last.WaitAsync(cancellationToken);
        }
    }

    private async Task<bool> IsDueAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MailDbContext>();
        if (!await db.Users.AnyAsync(cancellationToken))
        {
            return false;
        }

        var setup = await db.BackupSetupAsync(cancellationToken);
        var now = time.GetUtcNow();
        var lastNight = now.UtcDateTime.TimeOfDay >= _hour ? now.UtcDateTime.Date + _hour : now.UtcDateTime.Date.AddDays(-1) + _hour;
        var done = setup.Endpoint is null ? setup.LastRunAt : setup.LastCompleteAt;
        return !(done >= new DateTimeOffset(lastNight, TimeSpan.Zero).ToUnixTimeMilliseconds())
            && !(now.ToUnixTimeMilliseconds() - setup.LastTriedAt < (long)_pauseAfterFailure.TotalMilliseconds);
    }

    private async Task RunAsync(CancellationToken cancellationToken)
    {
        try
        {
            await SetAsync(setup => setup.LastTriedAt = Now, cancellationToken);
            var lost = await MakeAsync(cancellationToken);
            await SetAsync(
                setup => setup.LastProblem = lost == 0
                    ? null
                    : $"{lost} mail {(lost == 1 ? "file is" : "files are")} missing from the server's own store, so {(lost == 1 ? "it is" : "they are")} in no new backup either.",
                cancellationToken);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            // The server is stopping. The next night goes on from what is there.
        }
        catch (Exception error)
        {
            LogFailed(logger, error);
            var words = error switch
            {
                BackupException => error.Message,
                ObjectStoreUnavailableException unavailable => BackupPlaces.Explain(unavailable).Words,
                _ => "The backup stopped because of a fault. The warnings of the server say more.",
            };
            await SetAsync(setup => setup.LastProblem = words, CancellationToken.None);
        }
        finally
        {
            _running = null;
            _one.Release();
        }
    }

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    /// <returns>How many mail files the server itself has lost.</returns>
    private async Task<int> MakeAsync(CancellationToken cancellationToken)
    {
        using var copy = await snapshots.CopyAsync(cancellationToken);
        var snapshot = await snapshots.SealAsync(copy, cancellationToken);
        snapshots.DropOld();
        await SetAsync(setup => setup.LastRunAt = snapshot.At.ToUnixTimeMilliseconds(), cancellationToken);

        await using var scope = scopes.CreateAsyncScope();
        using var place = await scope.ServiceProvider.GetRequiredService<BackupPlaces>().OpenAsync(cancellationToken);
        if (place is null)
        {
            return 0;
        }

        var leftovers = await Leftovers.ReadAsync(scope.ServiceProvider.GetRequiredService<MailDbContext>(), Now, cancellationToken);
        var lost = await CopyFilesAsync(copy, place, leftovers, cancellationToken);

        _running = _running! with { Step = "upload" };
        await using (var content = new FileStream(snapshots.Find(snapshot.Name)!, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            await place.PutAsync(BackupsFolder + snapshot.Name, content, content.Length, cancellationToken);
        }

        await DropOldAsync(place, cancellationToken);
        await leftovers.SettleAsync(place, cancellationToken);
        await SetAsync(setup => setup.LastCompleteAt = snapshot.At.ToUnixTimeMilliseconds(), cancellationToken);
        return lost;
    }

    private async Task<int> CopyFilesAsync(DatabaseCopy copy, FolderStore place, Leftovers leftovers, CancellationToken cancellationToken)
    {
        // Not before now: a server that has no store yet still has to start, and to say so.
        await using var scope = scopes.CreateAsyncScope();
        var store = scope.ServiceProvider.GetRequiredService<IObjectStore>();
        await using var names = copy.Open();
        var total = await MailFileNames.CountAsync(names, cancellationToken);
        var (done, lost) = (0, 0);
        _running = new RunningDto("files", 0, total);
        void Count() => _running = new RunningDto("files", Interlocked.Increment(ref done), total);
        var missing = MailFileNames.MissingAsync(
            names,
            place,
            name =>
            {
                leftovers.IsUsed(name);
                Count();
            },
            leftovers.IsUnused,
            cancellationToken);
        await Parallel.ForEachAsync(missing, new ParallelOptions { MaxDegreeOfParallelism = AtOnce, CancellationToken = cancellationToken }, async (name, token) =>
        {
            if (!await MailFileNames.CopyAsync(name, store, place, token) && await IsStillNamedAsync(name, token))
            {
                Interlocked.Increment(ref lost);
            }

            Count();
        });
        return lost;
    }

    /// <summary>Somebody may have deleted the message since the copy was made, and then its file is rightly gone.</summary>
    private async Task<bool> IsStillNamedAsync(string name, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MailDbContext>();
        return await db.Messages.AnyAsync(m => m.RawObject == name || m.BodyObject == name, cancellationToken)
            || (await db.Drafts.AsNoTracking().Select(d => d.Files).ToListAsync(cancellationToken)).Any(files => files.Any(file => file.Object == name));
    }

    private async Task DropOldAsync(FolderStore place, CancellationToken cancellationToken)
    {
        var there = new List<string>();
        await foreach (var item in place.ListAsync(BackupsFolder, cancellationToken))
        {
            there.Add(item.Name[BackupsFolder.Length..]);
        }

        var all = there.Where(name => BackupName.TimeOf(name) is not null).ToDictionary(name => name, name => BackupName.TimeOf(name)!.Value);
        var kept = Retention.Kept([.. all.Values], time.GetUtcNow(), Retention.Days, Retention.Weeks, Retention.Months);
        var old = all.Where(one => !kept.Contains(one.Value)).Select(one => BackupsFolder + one.Key).ToList();
        if (old.Count > 0)
        {
            await place.DeleteAsync(old, cancellationToken);
        }
    }

    private async Task SetAsync(Action<BackupSetup> change, CancellationToken cancellationToken)
    {
        await using var scope = scopes.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<MailDbContext>();
        change(await db.BackupSetupAsync(cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The backup failed.")]
    private static partial void LogFailed(ILogger logger, Exception error);

    /// <summary>The files at the place that nothing uses any more, and since when. They go once no backup can name them.</summary>
    private sealed class Leftovers(MailDbContext db, Dictionary<string, long> known, long now)
    {
        private readonly ConcurrentBag<string> _again = [];
        private readonly ConcurrentBag<string> _new = [];
        private readonly ConcurrentBag<string> _over = [];

        public static async Task<Leftovers> ReadAsync(MailDbContext db, long now, CancellationToken cancellationToken) =>
            new(db, await db.BackupLeftovers.AsNoTracking().ToDictionaryAsync(l => l.Name, l => l.Since, StringComparer.Ordinal, cancellationToken), now);

        public void IsUsed(string name)
        {
            if (known.ContainsKey(name))
            {
                _again.Add(name);
            }
        }

        public void IsUnused(string name)
        {
            if (!known.TryGetValue(name, out var since))
            {
                _new.Add(name);
            }
            else if (now - since > (long)TimeSpan.FromDays(Retention.LongestDays).TotalMilliseconds)
            {
                _over.Add(name);
            }
        }

        public async Task SettleAsync(FolderStore place, CancellationToken cancellationToken)
        {
            if (!_over.IsEmpty)
            {
                await place.DeleteAsync(_over, cancellationToken);
            }

            foreach (var batch in _over.Concat(_again).Chunk(500))
            {
                await db.BackupLeftovers.Where(l => batch.Contains(l.Name)).ExecuteDeleteAsync(cancellationToken);
            }

            foreach (var batch in _new.Chunk(500))
            {
                db.BackupLeftovers.AddRange(batch.Select(name => new BackupLeftover { Name = name, Since = now }));
                await db.SaveChangesAsync(cancellationToken);
                db.ChangeTracker.Clear();
            }
        }
    }
}

/// <summary>Looks every ten minutes whether last night has its backup.</summary>
internal sealed class NightlyBackups(BackupRunner runner, Snapshots snapshots, TimeProvider time, bool isOn) : BackgroundService
{
    /// <summary>Off only where something else makes the backups.</summary>
    public const string Setting = "Mail:NightlyBackups";

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        snapshots.CleanUp();
        if (!isOn)
        {
            return;
        }

        // Not while everything else is starting too.
        await Task.Delay(TimeSpan.FromMinutes(1), time, stoppingToken);
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(10), time);
        do
        {
            await runner.RunIfDueAsync(stoppingToken);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
