using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;

namespace Runova.ServerCore.Blocklists;

/// <summary>
/// How shared blocklists are kept current (T039). <paramref name="BaseUrl"/> is only for the
/// DevHost and tests: each feed is then asked for at BaseUrl/feed-id instead of its provider.
/// </summary>
/// <param name="Refresh">How old a list may get before it is downloaded again.</param>
/// <param name="Tick">How often the core looks for lists that are due and rewrites lists.conf when the filtered lists changed.</param>
/// <param name="Retry">How soon a list that failed is tried again.</param>
/// <param name="Timeout">How long one download may take, start to end.</param>
/// <param name="MaxBytes">The largest body read from a list server.</param>
/// <param name="FirstTickAfter">How long after start the first tick runs, which also writes lists.conf from the stored copies.</param>
internal sealed record BlocklistOptions(
    TimeSpan Refresh,
    TimeSpan Tick,
    TimeSpan Retry,
    TimeSpan Timeout,
    long MaxBytes,
    string? BaseUrl = null,
    bool RunInBackground = true,
    TimeSpan? FirstTickAfter = null)
{
    public static BlocklistOptions Default { get; } = new(
        Refresh: TimeSpan.FromDays(1),
        Tick: TimeSpan.FromMinutes(15),
        Retry: TimeSpan.FromHours(1),
        Timeout: TimeSpan.FromSeconds(60),
        MaxBytes: 16L * 1024 * 1024);
}

/// <summary>The validators of the last good copy of a feed, as its server sent them.</summary>
internal sealed record BlocklistCache(string? ETag, string? LastModified)
{
    public static BlocklistCache None { get; } = new(null, null);
}

/// <summary>What one download gave.</summary>
internal abstract record BlocklistFetchResult
{
    /// <summary>A new copy, with the validators to ask with next time.</summary>
    public sealed record Fresh(string Text, BlocklistCache Cache) : BlocklistFetchResult;

    /// <summary>304: the stored copy is still current.</summary>
    public sealed record NotModified : BlocklistFetchResult;

    /// <summary>Why there is no new copy, for a person to read. Never holds a key.</summary>
    public sealed record Failed(string Problem) : BlocklistFetchResult;
}

/// <summary>
/// Downloads a feed (T039) through the "Blocklists" client of <see cref="IHttpClientFactory"/>,
/// asking with the stored ETag and Last-Modified so an unchanged list costs a 304. The body is read
/// up to <see cref="BlocklistOptions.MaxBytes"/> and no further, whatever Content-Length says, and
/// the whole download has <see cref="BlocklistOptions.Timeout"/>. A key goes in the source's header
/// and nowhere else, and no answer from the server is ever quoted back, so it cannot echo the key.
/// </summary>
internal sealed class BlocklistFetcher(IHttpClientFactory clients, BlocklistOptions options)
{
    public const string ClientName = "Blocklists";

    public async Task<BlocklistFetchResult> FetchAsync(BlocklistSource source, BlocklistFeed feed, BlocklistCache cache, string? key, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(source);
        ArgumentNullException.ThrowIfNull(feed);
        ArgumentNullException.ThrowIfNull(cache);
        if (source.KeyHeader is not null && string.IsNullOrWhiteSpace(key))
        {
            return new BlocklistFetchResult.Failed($"{source.Name} needs an API key. Add one under Security, Blocklists.");
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, UrlOf(feed));
        request.Headers.Accept.ParseAdd("text/plain");
        request.Headers.Accept.ParseAdd("application/json;q=0.9");
        request.Headers.Accept.ParseAdd("*/*;q=0.5");
        if (cache.ETag is { } etag && EntityTagHeaderValue.TryParse(etag, out var tag))
        {
            request.Headers.IfNoneMatch.Add(tag);
        }

        if (cache.LastModified is { } modified
            && DateTimeOffset.TryParseExact(modified, "r", CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var since))
        {
            request.Headers.IfModifiedSince = since;
        }

        if (source.KeyHeader is { } header)
        {
            request.Headers.TryAddWithoutValidation(header, key!.Trim());
        }

        using var budget = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        budget.CancelAfter(options.Timeout);
        try
        {
            var client = clients.CreateClient(ClientName);
            client.Timeout = Timeout.InfiniteTimeSpan;
            using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, budget.Token);
            if (response.StatusCode == HttpStatusCode.NotModified)
            {
                return new BlocklistFetchResult.NotModified();
            }

            if (!response.IsSuccessStatusCode)
            {
                return new BlocklistFetchResult.Failed(StatusProblem(source, (int)response.StatusCode));
            }

            if (response.Content.Headers.ContentLength is { } length && length > options.MaxBytes)
            {
                return new BlocklistFetchResult.Failed(TooLarge());
            }

            await using var body = await response.Content.ReadAsStreamAsync(budget.Token);
            var bytes = await ReadCappedAsync(body, budget.Token);
            if (bytes is null)
            {
                return new BlocklistFetchResult.Failed(TooLarge());
            }

            return new BlocklistFetchResult.Fresh(
                Encoding.UTF8.GetString(bytes),
                new BlocklistCache(response.Headers.ETag?.ToString(), response.Content.Headers.LastModified?.ToString("r", CultureInfo.InvariantCulture)));
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return new BlocklistFetchResult.Failed(string.Create(CultureInfo.InvariantCulture, $"The list server did not answer within {options.Timeout.TotalSeconds:0} seconds."));
        }
        catch (HttpRequestException error)
        {
            return new BlocklistFetchResult.Failed($"The list server could not be reached: {error.Message}");
        }
        catch (IOException error)
        {
            return new BlocklistFetchResult.Failed($"The download broke off: {error.Message}");
        }
    }

    /// <summary>Where the feed is asked for: its provider, or the test server's BaseUrl/feed-id.</summary>
    public string UrlOf(BlocklistFeed feed)
    {
        ArgumentNullException.ThrowIfNull(feed);
        return options.BaseUrl is { Length: > 0 } baseUrl ? $"{baseUrl.TrimEnd('/')}/{feed.Id}" : feed.Url;
    }

    private string TooLarge() =>
        string.Create(CultureInfo.InvariantCulture, $"The list is larger than {options.MaxBytes / (1024 * 1024)} MB, more than a server downloads.");

    private static string StatusProblem(BlocklistSource source, int status) => status switch
    {
        401 or 403 when source.NeedsKey => string.Create(CultureInfo.InvariantCulture, $"{source.Name} refused the API key (HTTP {status}). Check the key on its website and save it again."),
        429 => string.Create(CultureInfo.InvariantCulture, $"{source.Name} says there were too many requests (HTTP 429). It is tried again later."),
        _ => string.Create(CultureInfo.InvariantCulture, $"The list server answered HTTP {status}."),
    };

    /// <summary>The body, or null once it runs past the cap.</summary>
    private async Task<byte[]?> ReadCappedAsync(Stream body, CancellationToken cancellationToken)
    {
        using var copy = new MemoryStream();
        var buffer = new byte[81920];
        while (true)
        {
            var read = await body.ReadAsync(buffer, cancellationToken);
            if (read == 0)
            {
                return copy.ToArray();
            }

            if (copy.Length + read > options.MaxBytes)
            {
                return null;
            }

            copy.Write(buffer, 0, read);
        }
    }
}
