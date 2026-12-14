using System.Collections.Concurrent;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>
/// runovahq.com as far as a mail server uses it: one key to trade, and events from whoever holds the
/// secret. It refuses what the real one refuses (docs/website/api-contract.md, Runova Mail).
/// </summary>
internal sealed class FakeRunova : HttpMessageHandler
{
    public const string Key = "rmk1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

    private readonly ConcurrentQueue<(Guid Subscription, string Message)> _events = new();

    public Guid ServerId { get; set; } = Guid.NewGuid();

    /// <summary>The secret that works now. Null once the owner removed the server.</summary>
    public string? Secret { get; set; }

    public bool KeyIsUsed { get; set; }

    /// <summary>Answers instead of the real one while it is set.</summary>
    public Func<HttpResponseMessage>? Instead { get; set; }

    /// <summary>Runs while a request with events is being answered.</summary>
    public Func<Task>? During { get; set; }

    public HashSet<Guid> Gone { get; } = [];

    public ConcurrentQueue<string> Requests { get; } = new();

    public IReadOnlyList<(Guid Subscription, string Message)> Events => [.. _events];

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        Requests.Enqueue($"{request.Method} {request.RequestUri}");
        Assert.Equal("runova-mail", request.Headers.UserAgent.ToString());
        var sent = request.Content is null ? (JsonElement?)null : await request.Content.ReadFromJsonAsync<JsonElement>(cancellationToken);
        WebsiteContract.Takes(request.Method.Method, request.RequestUri!.AbsolutePath, sent);
        if (Instead is not null)
        {
            return Instead();
        }

        if (request.RequestUri!.AbsolutePath == "/api/v1/mail-server-registrations")
        {
            if (sent!.Value.GetProperty("key").GetString() != Key || KeyIsUsed)
            {
                return new HttpResponseMessage(HttpStatusCode.Unauthorized);
            }

            KeyIsUsed = true;
            Secret = $"rms1.{ServerId:N}.{Guid.NewGuid():N}";
            var granted = JsonSerializer.SerializeToElement(new { serverId = ServerId, secret = Secret });
            WebsiteContract.Gives("POST", "/api/v1/mail-server-registrations", 201, granted);
            return new HttpResponseMessage(HttpStatusCode.Created) { Content = JsonContent.Create(granted) };
        }

        if (Secret is null || request.Headers.Authorization?.ToString() != $"Bearer {Secret}")
        {
            return new HttpResponseMessage(HttpStatusCode.Unauthorized);
        }

        if (request.Method == HttpMethod.Delete && request.RequestUri.AbsolutePath == "/api/v1/mail-servers/current")
        {
            Secret = null;
            return new HttpResponseMessage(HttpStatusCode.NoContent);
        }

        Assert.Equal("POST /api/v1/mail-events", $"{request.Method} {request.RequestUri.AbsolutePath}");
        var events = sent!.Value.GetProperty("events").EnumerateArray().ToList();
        Assert.InRange(events.Count, 1, 100);
        var gone = new List<Guid>();
        foreach (var item in events)
        {
            // Nothing else may ever be in one.
            Assert.Equal(["message", "subscription"], item.EnumerateObject().Select(p => p.Name).Order(StringComparer.Ordinal));
            var message = item.GetProperty("message").GetString()!;
            Assert.Matches(@"\A[A-Za-z0-9_-]{1,40}\z", message);
            var subscription = item.GetProperty("subscription").GetGuid();
            if (Gone.Contains(subscription))
            {
                gone.Add(subscription);
            }
            else
            {
                _events.Enqueue((subscription, message));
            }
        }

        if (During is { } during)
        {
            During = null;
            await during();
        }

        return new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(new { gone }) };
    }
}
