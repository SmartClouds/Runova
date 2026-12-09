using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Runova.ServerCore.Blocklists;

/// <summary>Where the lists are downloaded through. The tests put a fake list server in its place.</summary>
internal sealed record BlocklistDownload(HttpMessageHandler Handler);

internal static class BlocklistRegistration
{
    /// <summary>Shared blocklists (T039): the download client, lists.conf, the service and its tick.</summary>
    public static IServiceCollection AddBlocklists(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddSingleton(BlocklistOptions.Default);
        services.TryAddSingleton(_ => new BlocklistDownload(new SocketsHttpHandler
        {
            // HttpClient never follows https to http, so a list asked for over https stays on it.
            AllowAutoRedirect = true,
            MaxAutomaticRedirections = 3,
            AutomaticDecompression = System.Net.DecompressionMethods.All,
            ConnectTimeout = TimeSpan.FromSeconds(15),
            PooledConnectionLifetime = TimeSpan.FromMinutes(5),
        }));
        services.AddHttpClient(BlocklistFetcher.ClientName, client =>
            {
                client.Timeout = Timeout.InfiniteTimeSpan;
                client.DefaultRequestHeaders.UserAgent.ParseAdd($"Runova-Core/{CoreVersion.Current}");
            })
            .ConfigurePrimaryHttpMessageHandler(provider => new SharedHandler(provider.GetRequiredService<BlocklistDownload>().Handler));
        services.AddSingleton(provider => new BlocklistFetcher(
            provider.GetRequiredService<IHttpClientFactory>(),
            provider.GetRequiredService<BlocklistOptions>()));
        services.AddSingleton<ListsFile>();
        services.AddSingleton<BlocklistService>();
        services.AddHostedService<BlocklistMonitor>();
        return services;
    }

    /// <summary>
    /// The one handler, lent to each client the factory builds. The factory disposes the handlers
    /// it makes when they age out; this wrapper is what it disposes, never the shared one.
    /// </summary>
    private sealed class SharedHandler(HttpMessageHandler inner) : HttpMessageHandler
    {
        private readonly HttpMessageInvoker _invoker = new(inner, disposeHandler: false);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken) =>
            _invoker.SendAsync(request, cancellationToken);

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _invoker.Dispose();
            }

            base.Dispose(disposing);
        }
    }
}

/// <summary>Ticks the lists (T039): shortly after start, then every <see cref="BlocklistOptions.Tick"/>.</summary>
internal sealed partial class BlocklistMonitor(BlocklistOptions options, BlocklistService service, TimeProvider time, ILogger<BlocklistMonitor> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!options.RunInBackground)
        {
            return;
        }

        await Task.Delay(options.FirstTickAfter ?? TimeSpan.FromMinutes(1), time, stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await service.TickAsync(stoppingToken);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                LogTickFailed(logger, error);
            }

            // A delay loop, not PeriodicTimer: a clock that jumps ahead must not run every missed round.
            await Task.Delay(options.Tick, time, stoppingToken);
        }
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "Updating the shared blocklists failed.")]
    private static partial void LogTickFailed(ILogger logger, Exception error);
}
