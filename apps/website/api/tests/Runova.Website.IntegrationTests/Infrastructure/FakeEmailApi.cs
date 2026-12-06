using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;

namespace Runova.Website.IntegrationTests.Infrastructure;

/// <summary>
/// Stands in for an email provider's HTTP API behind its transport's client. It answers with the
/// provider's success status, or whatever a test set, and keeps each request it saw with its body
/// read out.
/// </summary>
internal abstract class FakeEmailApi
{
    private readonly ConcurrentQueue<Seen> _requests = new();
    private Func<HttpResponseMessage> _reply;

    protected FakeEmailApi(HttpStatusCode success) => _reply = () => new HttpResponseMessage(success);

    public IReadOnlyList<Seen> Requests => [.. _requests];

    /// <summary>One request as it reached the provider. The body is read while the request is alive.</summary>
    internal sealed record Seen(
        HttpMethod Method,
        Uri? Uri,
        AuthenticationHeaderValue? Authorization,
        IReadOnlyDictionary<string, string> Headers,
        string? ContentType,
        string Body)
    {
        public JsonElement Json => JsonElement.Parse(Body);
    }

    /// <summary>A reply with this status and the provider's error shape around <paramref name="message"/>.</summary>
    public void Answers(HttpStatusCode status, string message = "something went wrong") => _reply = () => new HttpResponseMessage(status)
    {
        Content = new StringContent(JsonSerializer.Serialize(ErrorBody(message)), MediaTypeHeaderValue.Parse("application/json")),
    };

    /// <summary>An <see cref="HttpMessageHandler"/> that answers for this fake, for a hand-made client.</summary>
    public HttpMessageHandler Handler() => new FakeHandler(this);

    /// <summary>Puts this fake under the transport's HTTP client, in place of the network.</summary>
    public abstract void Register(IServiceCollection services);

    /// <summary>What the provider sends back when it refuses a request.</summary>
    protected abstract object ErrorBody(string message);

    // The client factory disposes its handlers when it rotates them, so each gets a new one.
    private sealed class FakeHandler(FakeEmailApi api) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            api._requests.Enqueue(new Seen(
                request.Method,
                request.RequestUri,
                request.Headers.Authorization,
                request.Headers.ToDictionary(h => h.Key, h => string.Join(",", h.Value), StringComparer.OrdinalIgnoreCase),
                request.Content?.Headers.ContentType?.MediaType,
                body));
            return api._reply();
        }
    }
}
