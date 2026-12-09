using System.Collections.Concurrent;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>What a list server was asked: the URL, the validators and every header as "Name: value".</summary>
internal sealed record ListRequest(string Url, string? IfNoneMatch, DateTimeOffset? IfModifiedSince, IReadOnlyList<string> Headers);

/// <summary>A list provider in memory: answers each request from <see cref="Answer"/> and keeps what it was asked.</summary>
internal sealed class FakeListServer(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
{
    private readonly ConcurrentQueue<ListRequest> _requests = new();

    public Func<HttpRequestMessage, HttpResponseMessage> Answer { get; set; } = answer;

    /// <summary>How long to wait before answering; infinite for a server that never does.</summary>
    public TimeSpan Delay { get; set; } = TimeSpan.Zero;

    public IReadOnlyList<ListRequest> Requests => [.. _requests];

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        _requests.Enqueue(new ListRequest(
            request.RequestUri!.ToString(),
            request.Headers.IfNoneMatch.FirstOrDefault()?.ToString(),
            request.Headers.IfModifiedSince,
            [.. request.Headers.SelectMany(header => header.Value.Select(value => $"{header.Key}: {value}"))]));
        if (Delay != TimeSpan.Zero)
        {
            await Task.Delay(Delay, cancellationToken);
        }

        var response = Answer(request);
        response.RequestMessage = request;
        return response;
    }
}

/// <summary>An <see cref="IHttpClientFactory"/> whose every client goes to one handler.</summary>
internal sealed class FakeHttpClients(HttpMessageHandler handler) : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
}

/// <summary>A list server that answers each feed id with its fixture, for the whole core in tests.</summary>
internal static class FixtureLists
{
    public const string BaseUrl = "https://lists.test/";

    private static readonly Dictionary<string, string> _files = new(StringComparer.Ordinal)
    {
        ["spamhaus-drop-v4"] = "blocklists/spamhaus-drop_v4.json",
        ["spamhaus-drop-v6"] = "blocklists/spamhaus-drop_v6.json",
        ["firehol-level1"] = "blocklists/firehol_level1.netset",
        ["abuseipdb"] = "blocklists/abuseipdb-blacklist.txt",
    };

    public static FakeListServer Server() => new(request =>
        _files.TryGetValue(request.RequestUri!.AbsolutePath.TrimStart('/'), out var file)
            ? new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(Fixtures.Read(file)) }
            : new HttpResponseMessage(System.Net.HttpStatusCode.NotFound));
}
