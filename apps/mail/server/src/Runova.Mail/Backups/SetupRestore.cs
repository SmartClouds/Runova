using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;
using Runova.Mail.Setup;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

internal sealed record FindBackupsRequest(string? Code, PlaceRequest? Place);

/// <summary><c>Key</c> is the recovery key. With <c>AllowMissing</c> it goes on without mail files that are gone.</summary>
internal sealed record RestoreRequest(string? Code, PlaceRequest? Place, string? Key, string? Name, bool AllowMissing = false);

/// <summary>
/// How far a restore is. <c>Step</c> is <c>snapshot</c>, <c>files</c> or <c>ready</c>. Once
/// <c>IsReady</c>, the server stops a few seconds later and starts again as the one in the backup.
/// </summary>
internal sealed record RestoreStateDto(string Step, int Done, int Total, int Missing, string? Problem, bool IsReady);

/// <summary>
/// Restoring a backup instead of setting up a new server. Open to whoever has the setup code, and only
/// while the server has no owner.
/// </summary>
internal sealed partial class SetupRestore(
    IDbContextFactory<MailDbContext> contexts, Restores restores, IHostApplicationLifetime lifetime, TimeProvider time, ILogger<SetupRestore> logger)
{
    /// <summary>Long enough for a page that asks every second to see the end.</summary>
    private static readonly TimeSpan _pause = TimeSpan.FromSeconds(5);

    private readonly Lock _lock = new();
    private RestoreStateDto? _state;
    private bool _runs;

    public RestoreStateDto? State
    {
        get
        {
            lock (_lock)
            {
                return _state;
            }
        }
    }

    /// <returns>False when one is running already. The place is disposed either way.</returns>
    public bool TryStart(FolderStore place, string name, byte[] key, bool allowMissing)
    {
        lock (_lock)
        {
            if (_runs)
            {
                place.Dispose();
                return false;
            }

            _runs = true;
            _state = new RestoreStateDto("snapshot", 0, 0, 0, null, IsReady: false);
        }

        _ = Task.Run(() => RunAsync(place, name, key, allowMissing, lifetime.ApplicationStopping));
        return true;
    }

    private async Task RunAsync(FolderStore place, string name, byte[] key, bool allowMissing, CancellationToken cancellationToken)
    {
        var ready = false;
        try
        {
            using (place)
            {
                await using var snapshot = await place.OpenAsync(BackupRunner.BackupsFolder + name, cancellationToken)
                    ?? throw new RestoreException("There is no backup with this name at the place.");
                var missing = await restores.StageAsync(
                    snapshot, key, place, allowMissing, at => Set(state => state with { Step = at.Step, Done = Math.Max(at.Done, state.Done), Total = at.Total == 0 ? state.Total : at.Total }), cancellationToken);
                await using var db = await contexts.CreateDbContextAsync(cancellationToken);
                if (await db.Users.AnyAsync(u => u.Role == MailRoles.Owner, cancellationToken))
                {
                    restores.Discard();
                    throw new RestoreException("Somebody set this server up in the meantime.");
                }

                ready = true;
                Set(state => state with { Missing = missing, IsReady = true });
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            return;
        }
        catch (Exception error)
        {
            LogFailed(logger, error);
            var words = error switch
            {
                RestoreException => error.Message,
                ObjectStoreUnavailableException unavailable => BackupPlaces.Explain(unavailable).Words,
                _ => "Restoring stopped because of a fault. The log of the server says more.",
            };
            Set(state => state with { Problem = words, Missing = (error as RestoreException)?.Missing ?? 0 });
        }
        finally
        {
            lock (_lock)
            {
                _runs = ready;
            }
        }

        if (ready)
        {
            LogReady(logger);
            await Task.Delay(_pause, time, cancellationToken).ContinueWith(_ => { }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default);
            lifetime.StopApplication();
        }
    }

    private void Set(Func<RestoreStateDto, RestoreStateDto> change)
    {
        lock (_lock)
        {
            _state = change(_state!);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Restoring a backup failed. Nothing was changed.")]
    private static partial void LogFailed(ILogger logger, Exception error);

    [LoggerMessage(Level = LogLevel.Information, Message = "A backup is ready. The server stops now and starts again with it.")]
    private static partial void LogReady(ILogger logger);
}

internal static class SetupRestoreEndpoints
{
    public static void MapSetupRestore(this RouteGroupBuilder api)
    {
        api.MapPost("/setup/backups", FindAsync).AllowAnonymous().RequireRateLimiting(RateLimits.Auth).WithTags("Setup");
        api.MapPost("/setup/restore", StartAsync).AllowAnonymous().RequireRateLimiting(RateLimits.Auth).WithTags("Setup");
        api.MapGet("/setup/restore", ShowAsync).AllowAnonymous().WithTags("Setup");
    }

    /// <summary>The backups at a place, newest first.</summary>
    private static async Task<Results<Ok<IReadOnlyList<BackupDto>>, ProblemHttpResult>> FindAsync(
        FindBackupsRequest request, SetupCode code, MailDbContext db, BackupPlaces places, CancellationToken cancellationToken)
    {
        if (await RefuseAsync(db, code, request.Code, cancellationToken) is { } refused)
        {
            return refused;
        }

        var (store, problem) = OpenPlace(places, request.Place);
        if (store is null)
        {
            return problem!;
        }

        using (store)
        {
            try
            {
                var found = await BackupEndpoints.ListAsync(store, cancellationToken);
                return TypedResults.Ok<IReadOnlyList<BackupDto>>(
                [
                    .. found.Select(one => new BackupDto(one.Key, BackupName.TimeOf(one.Key)!.Value.ToUnixTimeMilliseconds(), one.Value, Here: false, There: true))
                        .OrderByDescending(one => one.At),
                ]);
            }
            catch (ObjectStoreUnavailableException error)
            {
                var (field, words) = BackupPlaces.Explain(error);
                return Problems.Invalid("place." + field, words);
            }
        }
    }

    private static async Task<Results<Accepted, ProblemHttpResult>> StartAsync(
        RestoreRequest request, SetupCode code, MailDbContext db, BackupPlaces places, SetupRestore restore, CancellationToken cancellationToken)
    {
        if (await RefuseAsync(db, code, request.Code, cancellationToken) is { } refused)
        {
            return refused;
        }

        if (RecoveryKey.Parse(request.Key) is not { } key)
        {
            return Problems.Invalid("key", "That is not a recovery key. It has 54 letters and digits. Look for a slip of the pen.");
        }

        if (BackupName.TimeOf(request.Name) is null)
        {
            return Problems.Invalid("name", "Choose one of the backups.");
        }

        var (store, problem) = OpenPlace(places, request.Place);
        if (store is null)
        {
            return problem!;
        }

        return restore.TryStart(store, request.Name!, key, request.AllowMissing)
            ? TypedResults.Accepted((string?)null)
            : Problems.Of(Problems.Conflict, "A backup is being restored already.");
    }

    /// <summary>Says nothing that helps anybody, so it needs no code and can be asked every second.</summary>
    private static async Task<Results<Ok<RestoreStateDto>, ProblemHttpResult>> ShowAsync(MailDbContext db, SetupRestore restore, CancellationToken cancellationToken) =>
        restore.State is { } state && !await HasOwnerAsync(db, cancellationToken)
            ? TypedResults.Ok(state)
            : Problems.Of(Problems.NotFound, "No backup is being restored.");

    private static Task<bool> HasOwnerAsync(MailDbContext db, CancellationToken cancellationToken) =>
        db.Users.AnyAsync(u => u.Role == MailRoles.Owner, cancellationToken);

    private static async Task<ProblemHttpResult?> RefuseAsync(MailDbContext db, SetupCode code, string? offered, CancellationToken cancellationToken) =>
        await HasOwnerAsync(db, cancellationToken) ? Problems.Of(Problems.Conflict, "This server already has an owner. A backup goes to an empty one.")
        : !code.Matches(offered) ? Problems.Invalid("code", "That setup code is not right. The installer printed it.")
        : null;

    private static (FolderStore? Store, ProblemHttpResult? Problem) OpenPlace(BackupPlaces places, PlaceRequest? request)
    {
        var address = BackupPlaces.Read(request);
        return address.IsRefused ? (null, address.Problem)
            : request!.SecretKey?.Trim() is { Length: > 0 } secretKey ? (places.Open(address.Value, secretKey), null)
            : (null, Problems.Invalid("secretKey", "Enter the secret key."));
    }
}
