using System.Collections.Concurrent;
using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Google.Protobuf;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Runova.Monitoring.Contracts;
using Runova.Monitoring.Contracts.Link;
using Runova.Monitoring.Gateway;

namespace Runova.Monitoring.Tests.Link;

/// <summary>Stands in for the API: records what the gateway publishes, and can be made to fail like a broker that is down.</summary>
public sealed class FakeApiLink(Func<NodeTrust> trust) : IApiLink
{
    public ConcurrentQueue<object> Published { get; } = new();

    /// <summary>While true, every publish throws, as a RabbitMQ that is down would.</summary>
    public bool Down { get; set; }

    public IEnumerable<T> Of<T>() => Published.OfType<T>();

    public Task PublishAsync<T>(T message, CancellationToken ct = default)
        where T : class
    {
        if (Down)
        {
            throw new InvalidOperationException("The broker is down.");
        }

        Published.Enqueue(message);
        return Task.CompletedTask;
    }

    /// <summary>What the fake API answers a NodeConnected with.</summary>
    public NodeAccepted Acceptance { get; set; } = new(true, null);

    /// <summary>What the fake API answers a renewal with.</summary>
    public CertificateRenewed Renewal { get; set; } = new([1, 2, 3], [[4, 5]], null);

    public Task<TReply> InvokeAsync<TReply>(object request, TimeSpan timeout, CancellationToken ct = default)
        where TReply : class
    {
        if (request is GetNodeTrust)
        {
            return Task.FromResult((TReply)(object)trust());
        }

        if (Down)
        {
            throw new TimeoutException("No answer: the broker is down.");
        }

        Published.Enqueue(request);
        object reply = request switch
        {
            NodeConnected => Acceptance,
            CheckResultBatch batch => new BatchStored(batch.BatchId),
            RenewNodeCertificate => Renewal,
            _ => throw new InvalidOperationException($"No reply for {request.GetType().Name}."),
        };
        return Task.FromResult((TReply)reply);
    }
}

/// <summary>The real gateway app on free ports, with a fake API link.</summary>
public sealed class GatewayHarness : IAsyncDisposable
{
    private GatewayHarness(WebApplication app, FakeApiLink link, Uri nodeAddress, Uri healthAddress)
    {
        App = app;
        Link = link;
        NodeAddress = nodeAddress;
        HealthAddress = healthAddress;
    }

    public WebApplication App { get; }

    public FakeApiLink Link { get; }

    /// <summary>The node port as the API would hand it out (plain http, as behind nginx).</summary>
    public Uri NodeAddress { get; }

    public Uri HealthAddress { get; }

    /// <summary>The link's WebSocket address.</summary>
    public Uri LinkAddress => new($"ws://localhost:{NodeAddress.Port}{LinkFrames.Path}");

    public NodeSessions Sessions => App.Services.GetRequiredService<NodeSessions>();

    public GatewayTrust Trust => App.Services.GetRequiredService<GatewayTrust>();

    /// <param name="rabbitMq">The broker to use through Wolverine instead of the fake link.</param>
    public static async Task<GatewayHarness> StartAsync(
        TestPki pki, Func<NodeTrust>? trust = null, int nodePort = 0, bool waitForTrust = true, string? rabbitMq = null,
        TimeSpan? helloTimeout = null)
    {
        var link = new FakeApiLink(trust ?? (() => pki.Trust()));
        string[] args =
        [
            "--environment", "Development", "--Gateway:Id", "gw-test", "--Gateway:NodePort", nodePort.ToString(System.Globalization.CultureInfo.InvariantCulture),
            "--Gateway:HealthPort", "0", "--Gateway:TrustRefresh", "00:00:01", "--Logging:LogLevel:Default", "Warning",
            "--Gateway:HelloTimeout", (helloTimeout ?? TimeSpan.FromSeconds(10)).ToString("c", System.Globalization.CultureInfo.InvariantCulture),
        ];
        var app = GatewayApp.Build(
            rabbitMq is null ? args : [.. args, "--RabbitMq:Uri", rabbitMq],
            builder =>
            {
                if (rabbitMq is null)
                {
                    builder.Services.AddSingleton<IApiLink>(link);
                }
            });
        await app.StartAsync(TestContext.Current.CancellationToken);
        var addresses = app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Select(a => new Uri(a)).ToList();
        // Both ports are plain HTTP: the health port is the one that answers /healthz.
        var ports = addresses.Select(a => a.Port).Distinct().ToList();
        var healthPort = -1;
        using (var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) })
        {
            foreach (var candidate in ports)
            {
                using var answer = await http.GetAsync(new Uri($"http://localhost:{candidate}/healthz"), TestContext.Current.CancellationToken);
                if (answer.StatusCode != HttpStatusCode.NotFound)
                {
                    healthPort = candidate;
                }
            }
        }

        var port = ports.Single(p => p != healthPort);
        var harness = new GatewayHarness(app, link, new Uri($"http://localhost:{port}"), new Uri($"http://localhost:{healthPort}"));
        if (waitForTrust)
        {
            // On a real broker the first ask can go unanswered while the routes settle. The loader
            // gives that ask its whole timeout and then asks again, so wait for the second ask too.
            var within = rabbitMq is null
                ? (TimeSpan?)null
                : TrustLoader.AskTimeout + (TrustLoader.FirstRetry * 2) + TimeSpan.FromSeconds(10);
            await Eventually.TrueAsync(() => harness.Trust.Ready, within);
        }

        return harness;
    }

    /// <summary>Opens a link and reads the gateway's challenge, as a node would before it proves itself.</summary>
    public Task<TestLink> OpenAsync(CancellationToken ct, Action<ClientWebSocketOptions>? configure = null) =>
        TestLink.OpenAsync(LinkAddress, ct, configure);

    /// <summary>Opens a link and proves itself as the node the certificate is for.</summary>
    public async Task<TestLink> ConnectAsync(X509Certificate2 certificate, CancellationToken ct, Action<ClientWebSocketOptions>? configure = null)
    {
        var link = await OpenAsync(ct, configure);
        await link.ProveAsync(certificate, ct);
        return link;
    }

    public async ValueTask DisposeAsync()
    {
        await App.StopAsync(CancellationToken.None);
        await App.DisposeAsync();
    }
}

/// <summary>A node's end of the link, for tests: it can answer the challenge honestly or not.</summary>
public sealed class TestLink : IAsyncDisposable
{
    private TestLink(ClientWebSocket socket, byte[] nonce)
    {
        Socket = socket;
        Nonce = nonce;
    }

    public ClientWebSocket Socket { get; }

    /// <summary>The challenge this link got.</summary>
    public byte[] Nonce { get; }

    /// <summary>The seal key this link proves itself with.</summary>
    public ECDiffieHellman SealKey { get; } = MonitorSecretSeal.NewKey();

    public static async Task<TestLink> OpenAsync(Uri address, CancellationToken ct, Action<ClientWebSocketOptions>? configure = null)
    {
        var socket = new ClientWebSocket();
        configure?.Invoke(socket.Options);
        await socket.ConnectAsync(address, ct);
        var challenge = await LinkFrames.ReceiveAsync(socket, ServerMessage.Parser, LinkFrames.MaxToNode, ct);
        Assert.Equal(ServerMessage.BodyOneofCase.Challenge, challenge?.BodyCase);
        Assert.Equal(LinkProof.NonceBytes, challenge!.Challenge.Nonce.Length);
        return new TestLink(socket, challenge.Challenge.Nonce.ToByteArray());
    }

    /// <summary>An honest answer: this certificate, a signature with its key over this link's nonce and seal key.</summary>
    public LinkAuth Proof(X509Certificate2 certificate)
    {
        using var key = certificate.GetECDsaPrivateKey()!;
        var sealKey = MonitorSecretSeal.PublicKey(SealKey);
        return new LinkAuth
        {
            Certificate = ByteString.CopyFrom(certificate.RawData),
            SealKey = ByteString.CopyFrom(sealKey),
            Signature = ByteString.CopyFrom(LinkProof.Sign(key, Nonce, sealKey)),
            Hello = new Hello { Version = "1.2.3", Concurrency = 8 },
        };
    }

    public Task ProveAsync(X509Certificate2 certificate, CancellationToken ct) => SendAsync(new NodeMessage { Auth = Proof(certificate) }, ct);

    public Task SendAsync(NodeMessage message, CancellationToken ct) => LinkFrames.SendAsync(Socket, message, ct);

    /// <summary>The next message, or null once the gateway closed the link.</summary>
    public Task<ServerMessage?> ReceiveAsync(CancellationToken ct) =>
        LinkFrames.ReceiveAsync(Socket, ServerMessage.Parser, LinkFrames.MaxToNode, ct);

    /// <summary>Reads until the gateway closes the link, and says how. A link that drops without a close frame counts too.</summary>
    public async Task<WebSocketCloseStatus?> ClosedAsync(CancellationToken ct)
    {
        try
        {
            while (await ReceiveAsync(ct) is not null)
            {
            }
        }
        catch (WebSocketException)
        {
            // Dropped without a close frame.
        }

        return Socket.CloseStatus;
    }

    public async ValueTask DisposeAsync()
    {
        await LinkFrames.CloseAsync(Socket, WebSocketCloseStatus.NormalClosure, "Done.");
        Socket.Dispose();
        SealKey.Dispose();
    }
}

/// <summary>Waits for something that happens on another thread.</summary>
public static class Eventually
{
    public static Task TrueAsync(Func<bool> condition, TimeSpan? within = null) =>
        TrueAsync(() => Task.FromResult(condition()), within);

    public static async Task TrueAsync(Func<Task<bool>> condition, TimeSpan? within = null)
    {
        var deadline = DateTime.UtcNow + (within ?? TimeSpan.FromSeconds(10));
        while (!await condition())
        {
            if (DateTime.UtcNow > deadline)
            {
                Assert.Fail("The condition did not become true in time.");
            }

            await Task.Delay(20, TestContext.Current.CancellationToken);
        }
    }
}
