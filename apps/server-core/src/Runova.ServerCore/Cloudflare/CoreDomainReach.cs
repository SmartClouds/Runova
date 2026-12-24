using System.Globalization;
using System.Net;
using Runova.ServerCore.CoreDomain;

namespace Runova.ServerCore.Cloudflare;

/// <summary>
/// Whether the core domain answers from outside. A connected cloudflared does not say so: the DNS
/// record or the tunnel's route may be gone while it still holds its connections.
/// </summary>
internal interface ICoreDomainReach
{
    /// <summary>Null when the domain answers, or when nothing speaks against it; otherwise what is wrong, in words.</summary>
    Task<string?> ProblemAsync(string domain, CancellationToken cancellationToken);
}

/// <summary>
/// Asks the domain as anyone on the internet would, with no proof of a device. The core refuses
/// that request and names the reason in a header only it sends, so the refusal shows that DNS,
/// Cloudflare, the tunnel, nginx and the core all pass it on. The answer's body is never read and
/// no redirect is followed.
/// </summary>
internal sealed class HttpCoreDomainReach : ICoreDomainReach, IDisposable
{
    private const string AccessLogin = ".cloudflareaccess.com";

    private readonly HttpClient _client;

    /// <summary>Connections are not kept between looks, so each one resolves the name again.</summary>
    public HttpCoreDomainReach()
        : this(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false, PooledConnectionLifetime = TimeSpan.Zero })
    {
    }

    internal HttpCoreDomainReach(HttpMessageHandler handler) =>
        _client = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(10) };

    public async Task<string?> ProblemAsync(string domain, CancellationToken cancellationToken)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, new Uri($"https://{domain}/api/v1/health"));
            using var response = await _client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            return Verdict(response);
        }
        catch (HttpRequestException failure)
        {
            return failure.HttpRequestError == HttpRequestError.NameResolutionError
                ? "The name does not resolve, so its DNS record is probably gone."
                : $"Cloudflare could not be reached at it: {failure.Message}";
        }
        catch (OperationCanceledException)
        {
            cancellationToken.ThrowIfCancellationRequested();
            return "There was no answer within 10 seconds.";
        }
    }

    public void Dispose() => _client.Dispose();

    private static string? Verdict(HttpResponseMessage response)
    {
        if (response.Headers.Contains(CoreDomainSettings.RefusalHeader))
        {
            return null;
        }

        // A login, a challenge or a rule that stops this server may well let the app through, and
        // opening SSH over it would undo what the person asked for.
        var status = response.StatusCode;
        var login = response.Headers.Location is { IsAbsoluteUri: true } location
            && location.Host.EndsWith(AccessLogin, StringComparison.OrdinalIgnoreCase);
        if (login || response.Headers.Contains("cf-mitigated")
            || (response.Headers.Contains("cf-ray") && status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden or HttpStatusCode.TooManyRequests))
        {
            return null;
        }

        return string.Create(CultureInfo.InvariantCulture, $"Something else than the server core answered ({(int)status}).");
    }
}
