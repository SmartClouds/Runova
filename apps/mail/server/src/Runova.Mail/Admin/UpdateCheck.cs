using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.HttpResults;
using Runova.Mail.Http;
using Runova.Mail.Security;

namespace Runova.Mail.Admin;

/// <summary>
/// The version that runs and the newest there is, null until somebody has looked. <c>InstalledBy</c> is
/// <c>runova</c> or <c>script</c>, whoever can do the update, or null when the server was not told.
/// </summary>
internal sealed record UpdateDto(string Current, string? Latest, string? Notes, bool IsNewer, long? CheckedAt, string? Problem, string? InstalledBy);

/// <summary>
/// Looks for a newer version once a day. The server can not replace itself, as it has no right over
/// Docker, so this is only a notice. The request says nothing about the server.
/// </summary>
internal sealed partial class UpdateCheck(IHttpClientFactory clients, IConfiguration configuration, TimeProvider time, ILogger<UpdateCheck> logger) : BackgroundService
{
    public const string HttpName = "updates";

    /// <summary>Where the newest version is written down. Empty turns it off.</summary>
    public const string FeedSetting = "Mail:UpdateFeed";

    public const string InstalledBySetting = "Mail:InstalledBy";

    private const string DefaultFeed = "https://runovahq.com/mail/latest.json";
    private const int MaxBytes = 64 * 1024;
    private const int MaxNotes = 4000;

    private readonly Uri? _feed = Uri.TryCreate(configuration[FeedSetting] ?? DefaultFeed, UriKind.Absolute, out var feed) && feed.Scheme == Uri.UriSchemeHttps ? feed : null;
    private volatile UpdateDto _state = new(MailApplication.Version, null, null, IsNewer: false, null, null, configuration[InstalledBySetting]);

    public UpdateDto State => _state;

    public bool IsOn => _feed is not null;

    public static void Add(IServiceCollection services)
    {
        services.AddHttpClient(HttpName, client =>
            {
                client.Timeout = TimeSpan.FromSeconds(15);
                client.MaxResponseContentBufferSize = MaxBytes;
                client.DefaultRequestHeaders.UserAgent.ParseAdd("runova-mail");
            })
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddSingleton<UpdateCheck>();
        services.AddHostedService(provider => provider.GetRequiredService<UpdateCheck>());
    }

    /// <summary>A version that is not finished, such as 1.0.0-beta.2, is older than the finished one.</summary>
    public static bool IsNewer(string latest, string current)
    {
        var parts = current.Split('-', 2);
        var order = Version.Parse(latest).CompareTo(Version.Parse(parts[0]));
        return order > 0 || (order == 0 && parts.Length > 1);
    }

    public async Task<UpdateDto> LookAsync(CancellationToken cancellationToken)
    {
        string? problem = null;
        var (latest, notes) = (_state.Latest, _state.Notes);
        try
        {
            using var client = clients.CreateClient(HttpName);
            using var response = await client.GetAsync(_feed, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                throw new HttpRequestException($"It answered {(int)response.StatusCode}.");
            }

            using var answer = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cancellationToken));
            if (answer.RootElement is not { ValueKind: JsonValueKind.Object } root
                || !root.TryGetProperty("version", out var version) || version.ValueKind != JsonValueKind.String
                || version.GetString() is not { } found || !Numbers().IsMatch(found))
            {
                throw new JsonException("There is no version in the answer.");
            }

            latest = found;
            notes = root.TryGetProperty("notes", out var words) && words.ValueKind == JsonValueKind.String && words.GetString()!.Trim() is { Length: > 0 } text
                ? text[..Math.Min(text.Length, MaxNotes)]
                : null;
        }
        catch (Exception error) when (error is HttpRequestException or JsonException || (error is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            LogFailed(logger, _feed!.Host, error.Message);
            problem = $"Could not ask {_feed.Host} for the newest version.";
        }

        return _state = _state with
        {
            Latest = latest,
            Notes = notes,
            IsNewer = latest is not null && IsNewer(latest, _state.Current),
            CheckedAt = time.GetUtcNow().ToUnixTimeMilliseconds(),
            Problem = problem,
        };
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!IsOn)
        {
            return;
        }

        // Servers that start together, after a power cut for one, do not ask together.
        await Task.Delay(TimeSpan.FromMinutes(Random.Shared.Next(5, 60)), time, stoppingToken);
        using var timer = new PeriodicTimer(TimeSpan.FromDays(1), time);
        do
        {
            await LookAsync(stoppingToken);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    [GeneratedRegex(@"^\d{1,6}\.\d{1,6}\.\d{1,6}\z", RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex Numbers();

    [LoggerMessage(Level = LogLevel.Information, Message = "Could not ask {Host} for the newest version. {Problem}")]
    private static partial void LogFailed(ILogger logger, string host, string problem);
}

internal static class UpdateEndpoints
{
    public static void MapUpdates(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin/update").RequireAuthorization(MailPolicies.Admin).WithTags("Updates");
        admin.MapGet("", (UpdateCheck updates) => TypedResults.Ok(updates.State));
        admin.MapPost("/check", CheckAsync);
    }

    private static async Task<Results<Ok<UpdateDto>, ProblemHttpResult>> CheckAsync(UpdateCheck updates, CancellationToken cancellationToken) =>
        updates.IsOn
            ? TypedResults.Ok(await updates.LookAsync(cancellationToken))
            : Problems.Of(Problems.NotFound, "Looking for a newer version is turned off on this server.");
}
