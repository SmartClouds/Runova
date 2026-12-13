using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

/// <summary>Where backups go. The secret key is never given back.</summary>
internal sealed record PlaceDto(string Endpoint, string Region, string Bucket, string Folder, string AccessKey);

/// <summary><c>Here</c> is the server's own disk, <c>There</c> the place somewhere else.</summary>
internal sealed record BackupDto(string Name, long At, long Size, bool Here, bool There);

/// <summary>
/// The backups and how the last one went. <c>LastRunAt</c> is the last snapshot made here,
/// <c>LastCompleteAt</c> when all the mail was last at the place too. <c>KeyShownAt</c> is null until an
/// owner has seen the recovery key, without which no backup can be opened.
/// </summary>
internal sealed record BackupsDto(
    PlaceDto? Place,
    string? PlaceProblem,
    RunningDto? Running,
    long? KeyShownAt,
    long? LastRunAt,
    long? LastCompleteAt,
    string? LastProblem,
    IReadOnlyList<BackupDto> Items);

/// <summary>Write it down somewhere that is not this server.</summary>
internal sealed record RecoveryKeyDto(string Key);

[Mapper]
internal static partial class BackupMapper
{
    public static partial PlaceDto ToDto(BackupSetup setup);

    [MapProperty(nameof(BackupSetup.Endpoint), nameof(GarageOptions.Endpoint), Use = nameof(ToUri))]
    [MapValue(nameof(GarageOptions.Timeout), Use = nameof(PlaceTimeout))]
    public static partial GarageOptions ToOptions(BackupSetup setup, string secretKey);

    [MapValue(nameof(GarageOptions.Timeout), Use = nameof(PlaceTimeout))]
    public static partial GarageOptions ToOptions(PlaceAddress address, string secretKey);

    [MapProperty(nameof(PlaceAddress.Endpoint), nameof(BackupSetup.Endpoint), Use = nameof(ToText))]
    [MapperIgnoreTarget(nameof(BackupSetup.Id))]
    [MapperIgnoreTarget(nameof(BackupSetup.ServerId))]
    [MapperIgnoreTarget(nameof(BackupSetup.KeyShownAt))]
    [MapperIgnoreTarget(nameof(BackupSetup.LastTriedAt))]
    [MapperIgnoreTarget(nameof(BackupSetup.LastRunAt))]
    [MapperIgnoreTarget(nameof(BackupSetup.LastCompleteAt))]
    [MapperIgnoreTarget(nameof(BackupSetup.LastProblem))]
    public static partial void Apply(PlaceAddress address, BackupSetup setup);

    private static Uri ToUri(string? endpoint) => new(endpoint!);

    private static string ToText(Uri endpoint) => endpoint.ToString();

    /// <summary>It is far away, and a big message over a slow line takes its time.</summary>
    private static TimeSpan PlaceTimeout() => TimeSpan.FromMinutes(10);
}

internal static class BackupEndpoints
{
    /// <summary>How long the list waits for a place that does not answer.</summary>
    private static readonly TimeSpan _patience = TimeSpan.FromSeconds(10);

    public static IServiceCollection AddBackups(this IServiceCollection services)
    {
        services.AddSingleton<Snapshots>();
        services.AddSingleton<Restores>();
        services.AddSingleton<OpenPlace>(options => new GarageObjectStore(options));
        services.AddScoped<BackupPlaces>();
        return services;
    }

    /// <summary>What only the running server does.</summary>
    public static IServiceCollection AddBackupRuns(this IServiceCollection services)
    {
        services.AddSingleton<BackupRunner>();
        services.AddSingleton<SetupRestore>();
        services.AddHostedService(provider => new NightlyBackups(
            provider.GetRequiredService<BackupRunner>(),
            provider.GetRequiredService<Snapshots>(),
            provider.GetRequiredService<TimeProvider>(),
            provider.GetRequiredService<IConfiguration>()[NightlyBackups.Setting] != "false"));
        return services;
    }

    public static void MapBackups(this RouteGroupBuilder api)
    {
        var backups = api.MapGroup("/admin/backups").RequireAuthorization(MailPolicies.Owner).WithTags("Backups");
        backups.MapGet(string.Empty, ShowAsync);
        backups.MapPost(string.Empty, StartAsync);
        backups.MapGet("/{name}", DownloadAsync).RequireAuthorization(MailPolicies.StepUp);
        backups.MapPut("/place", SetPlaceAsync).RequireAuthorization(MailPolicies.StepUp);
        backups.MapDelete("/place", ForgetPlaceAsync).RequireAuthorization(MailPolicies.StepUp);
        backups.MapPost("/key", ShowKeyAsync).RequireAuthorization(MailPolicies.StepUp);
    }

    /// <summary>The backups at a place, by name.</summary>
    internal static async Task<Dictionary<string, long>> ListAsync(IObjectStore place, CancellationToken cancellationToken)
    {
        var found = new Dictionary<string, long>(StringComparer.Ordinal);
        await foreach (var item in place.ListAsync(BackupRunner.BackupsFolder, cancellationToken))
        {
            var name = item.Name[BackupRunner.BackupsFolder.Length..];
            if (BackupName.TimeOf(name) is not null)
            {
                found[name] = item.Size;
            }
        }

        return found;
    }

    private static async Task<Ok<BackupsDto>> ShowAsync(
        MailDbContext db, BackupPlaces places, BackupRunner runner, Snapshots snapshots, CancellationToken cancellationToken)
    {
        // Before the rest, so that "nothing is running" comes with what the last one did.
        var running = runner.Running;
        var setup = await db.BackupSetupAsync(cancellationToken);
        var here = snapshots.List().ToDictionary(file => file.Name, file => file.Size, StringComparer.Ordinal);
        Dictionary<string, long> there = [];
        string? problem = null;
        try
        {
            using var place = await places.OpenAsync(cancellationToken);
            using var patience = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            patience.CancelAfter(_patience);
            there = place is null ? there : await ListAsync(place, patience.Token);
        }
        catch (ObjectStoreUnavailableException error)
        {
            problem = BackupPlaces.Explain(error).Words;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            problem = "The store for backups does not answer.";
        }

        return TypedResults.Ok(new BackupsDto(
            setup.Endpoint is null ? null : BackupMapper.ToDto(setup),
            problem,
            running,
            setup.KeyShownAt,
            setup.LastRunAt,
            setup.LastCompleteAt,
            setup.LastProblem,
            [
                .. here.Keys.Union(there.Keys)
                    .Select(name => new BackupDto(
                        name, BackupName.TimeOf(name)!.Value.ToUnixTimeMilliseconds(), here.TryGetValue(name, out var size) ? size : there[name], here.ContainsKey(name), there.ContainsKey(name)))
                    .OrderByDescending(backup => backup.At),
            ]));
    }

    private static async Task<Results<Accepted, ProblemHttpResult>> StartAsync(BackupRunner runner, ClaimsPrincipal user, AuditLog audit, CancellationToken cancellationToken)
    {
        if (!runner.TryStart())
        {
            return Problems.Of(Problems.Conflict, "A backup is running already.");
        }

        await audit.AppendAsync(new AuditEntry("backup.start", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.Accepted((string?)null);
    }

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> DownloadAsync(
        string name, HttpContext http, Snapshots snapshots, BackupPlaces places, AuditLog audit, CancellationToken cancellationToken)
    {
        Stream? content = null;
        if (snapshots.Find(name) is { } path)
        {
            content = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete);
        }
        else if (BackupName.TimeOf(name) is not null && await places.OpenAsync(cancellationToken) is { } place)
        {
            http.Response.RegisterForDispose(place);
            content = await place.OpenAsync(BackupRunner.BackupsFolder + name, cancellationToken);
        }

        if (content is null)
        {
            return Problems.Of(Problems.NotFound, "There is no backup with this name.");
        }

        await audit.AppendAsync(new AuditEntry("backup.download", AuditResults.Success, http.User.UserId(), name), cancellationToken);
        return TypedResults.Stream(content, "application/octet-stream", name);
    }

    private static async Task<Results<Ok<PlaceDto>, ProblemHttpResult>> SetPlaceAsync(
        PlaceRequest request, BackupPlaces places, ClaimsPrincipal user, AuditLog audit, CancellationToken cancellationToken)
    {
        var set = await places.SetAsync(request, cancellationToken);
        if (set.IsRefused)
        {
            return set.Problem;
        }

        await audit.AppendAsync(new AuditEntry("backup.setPlace", AuditResults.Success, user.UserId(), set.Value.Bucket), cancellationToken);
        return TypedResults.Ok(BackupMapper.ToDto(set.Value));
    }

    private static async Task<NoContent> ForgetPlaceAsync(BackupPlaces places, ClaimsPrincipal user, AuditLog audit, CancellationToken cancellationToken)
    {
        await places.ForgetAsync(cancellationToken);
        await audit.AppendAsync(new AuditEntry("backup.forgetPlace", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<Ok<RecoveryKeyDto>> ShowKeyAsync(
        Snapshots snapshots, MailDbContext db, ClaimsPrincipal user, AuditLog audit, TimeProvider time, CancellationToken cancellationToken)
    {
        var key = RecoveryKey.Format(await snapshots.KeyAsync(cancellationToken));
        (await db.BackupSetupAsync(cancellationToken)).KeyShownAt = time.GetUtcNow().ToUnixTimeMilliseconds();
        await db.SaveChangesAsync(cancellationToken);
        await audit.AppendAsync(new AuditEntry("backup.showKey", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.Ok(new RecoveryKeyDto(key));
    }
}
