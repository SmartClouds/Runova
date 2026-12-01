using System.Net.WebSockets;
using Google.Protobuf;
using Microsoft.Extensions.Options;
using Runova.Monitoring.Contracts;
using Runova.Monitoring.Contracts.Link;

namespace Runova.Monitoring.Node;

/// <summary>
/// The node's one link to the gateway (E54): a WebSocket at <c>wss://&lt;gateway&gt;/link</c>, so it
/// passes through Cloudflare and nginx. The gateway challenges first and the node answers with its
/// certificate and a signature (<see cref="LinkProof"/>); then heartbeats and result batches go out
/// and assignments, confirms and acks come in. It reconnects with a growing, jittered wait, renews
/// the certificate over the link before it runs out, and touches <c>healthz</c> so Docker knows the
/// loop is alive.
/// </summary>
public sealed partial class GatewayConnection(
    NodeIdentityStore identity,
    CheckScheduler scheduler,
    ResultOutbox outbox,
    IOptions<NodeOptions> options,
    IHostEnvironment environment,
    TimeProvider time,
    ILogger<GatewayConnection> logger) : BackgroundService
{
    private static readonly TimeSpan _challengeTimeout = TimeSpan.FromSeconds(10);

    public static string Version { get; } = typeof(GatewayConnection).Assembly.GetName().Version?.ToString(3) ?? "0.0.0";

    /// <summary>True while a link is open; for tests.</summary>
    public bool Connected { get; private set; }

    /// <summary>
    /// The link's WebSocket address for a gateway address: https becomes wss and http becomes ws,
    /// with <c>/link</c> added to the path. Null when it is not an address, or is plain while
    /// <paramref name="allowPlain"/> is false.
    /// </summary>
    public static Uri? LinkAddress(string? address, bool allowPlain)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri) || !string.IsNullOrEmpty(uri.UserInfo))
        {
            return null;
        }

        var scheme = uri.Scheme switch
        {
            "https" or "wss" => "wss",
            "http" or "ws" when allowPlain => "ws",
            _ => null,
        };
        if (scheme is null)
        {
            return null;
        }

        var path = uri.AbsolutePath.TrimEnd('/');
        var builder = new UriBuilder(uri)
        {
            Scheme = scheme,
            Port = uri.IsDefaultPort ? -1 : uri.Port,
            Path = path.EndsWith(LinkFrames.Path, StringComparison.Ordinal) ? path : path + LinkFrames.Path,
            Query = "",
            Fragment = "",
        };
        return builder.Uri;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var failures = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            Healthz.Touch(options.Value.DataPath);
            try
            {
                var state = await identity.EnsureEnrolledAsync(stoppingToken);
                failures = await RunAsync(state, stoppingToken) ? 0 : failures + 1;
            }
            catch (EnrollmentException e)
            {
                EnrollmentFailed(logger, e.Message);
                failures++;
            }
            catch (Exception e) when (!stoppingToken.IsCancellationRequested)
            {
                LinkFailed(logger, e.GetType().Name, e.Message);
                failures++;
            }
            catch (Exception) when (stoppingToken.IsCancellationRequested)
            {
                // Stopping: a link cancelled under it is the expected end.
                break;
            }
            finally
            {
                Connected = false;
            }

            if (stoppingToken.IsCancellationRequested)
            {
                break;
            }

            // 1, 2, 4 ... seconds up to a minute, with up to half again at random.
            var wait = Math.Min(60, Math.Pow(2, Math.Min(failures, 6)) / 2);
            await Task.Delay(TimeSpan.FromSeconds(wait * (1 + (Random.Shared.NextDouble() / 2))), time, stoppingToken)
                .ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }
    }

    /// <summary>Where to connect: the override when set, else the address the API gave at enrollment.</summary>
    private Uri Address(NodeState state)
    {
        var settings = options.Value;
        if (settings.GatewayAddress is { } chosen)
        {
            return LinkAddress(chosen, allowPlain: true)
                ?? throw new InvalidOperationException("NODE_GATEWAY_ADDRESS is not an http, https, ws or wss address.");
        }

        return LinkAddress(state.GatewayAddress, allowPlain: settings.AllowInsecureApi && environment.IsDevelopment())
            ?? throw new InvalidOperationException($"The gateway address the website gave ({state.GatewayAddress}) is not an https address.");
    }

    /// <summary>One link, until it ends. True when it was up long enough to count as a success.</summary>
    private async Task<bool> RunAsync(NodeState state, CancellationToken stoppingToken)
    {
        using var socket = new ClientWebSocket();
        socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(20);
        socket.Options.KeepAliveTimeout = TimeSpan.FromSeconds(20);
        socket.Options.SetRequestHeader("User-Agent", $"runova-monitoring-node/{Version}");
        using (var connect = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken))
        {
            connect.CancelAfter(_challengeTimeout);
            await socket.ConnectAsync(Address(state), connect.Token);
        }

        await ProveAsync(socket, state, stoppingToken);
        await outbox.ResetInFlightAsync(stoppingToken);
        Connected = true;
        var opened = time.GetUtcNow();
        LinkOpened(logger, state.NodeId);

        using var link = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        var reader = ReadAsync(socket, link.Token);
        try
        {
            await WriteAsync(socket, state, reader, link.Token);
        }
        finally
        {
            await link.CancelAsync();
            await reader.ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
        }

        if (reader.IsFaulted && !stoppingToken.IsCancellationRequested)
        {
            await reader;
        }

        if (socket.CloseStatus is { } status && status != WebSocketCloseStatus.NormalClosure)
        {
            LinkClosed(logger, status.ToString(), socket.CloseStatusDescription ?? "");
        }

        await LinkFrames.CloseAsync(socket, WebSocketCloseStatus.NormalClosure, "Bye.");
        return time.GetUtcNow() - opened > TimeSpan.FromSeconds(30);
    }

    /// <summary>Waits for the gateway's challenge and answers it with the node's proof and Hello.</summary>
    private async Task ProveAsync(WebSocket socket, NodeState state, CancellationToken ct)
    {
        using var wait = CancellationTokenSource.CreateLinkedTokenSource(ct);
        wait.CancelAfter(_challengeTimeout);
        var first = await LinkFrames.ReceiveAsync(socket, ServerMessage.Parser, LinkFrames.MaxToNode, wait.Token);
        if (first?.BodyCase != ServerMessage.BodyOneofCase.Challenge || first.Challenge.Nonce.Length != LinkProof.NonceBytes)
        {
            throw new InvalidOperationException(first is null
                ? $"The gateway closed the link: {socket.CloseStatusDescription}"
                : "The gateway did not start with a challenge.");
        }

        var hello = new Hello { Version = Version, AssignmentVersion = scheduler.AssignmentVersion, Concurrency = options.Value.Concurrency };
        await LinkFrames.SendAsync(socket, new NodeMessage { Auth = identity.Prove(state, first.Challenge.Nonce.Span, hello) }, ct);
    }

    /// <summary>Heartbeats, renewals and batches; the one place that writes to the link, so sends never overlap.</summary>
    private async Task WriteAsync(WebSocket socket, NodeState state, Task reader, CancellationToken ct)
    {
        var settings = options.Value;
        var nextBeat = time.GetUtcNow();
        var nextRenewCheck = time.GetUtcNow();
        var renewAsked = false;
        while (!ct.IsCancellationRequested && !reader.IsCompleted)
        {
            var now = time.GetUtcNow();
            if (now >= nextRenewCheck)
            {
                nextRenewCheck = now.AddHours(1);
                if (!renewAsked && state.NotAfter - now < settings.RenewBefore)
                {
                    renewAsked = true;
                    await LinkFrames.SendAsync(socket, new NodeMessage
                    {
                        Renew = new RenewCertificateRequest { Csr = ByteString.CopyFrom(identity.RenewalRequest()) },
                    }, ct);
                }
            }

            if (now >= nextBeat)
            {
                Healthz.Touch(settings.DataPath);
                await LinkFrames.SendAsync(socket, new NodeMessage
                {
                    Heartbeat = new Heartbeat
                    {
                        Monitors = scheduler.Count,
                        ChecksLastMinute = scheduler.ChecksLastMinute,
                        QueuedResults = await outbox.CountAsync(ct),
                        LagMs = scheduler.LagMs,
                    },
                }, ct);
                nextBeat = now + settings.HeartbeatEvery;
            }

            while (await outbox.TakeBatchAsync(settings.BatchSize, ct) is { } batch)
            {
                await LinkFrames.SendAsync(socket, new NodeMessage { Results = batch }, ct);
                if (batch.Results.Count < settings.BatchSize)
                {
                    break;
                }
            }

            await Task.WhenAny(reader, Task.Delay(settings.BatchEvery, time, ct));
        }
    }

    private async Task ReadAsync(WebSocket socket, CancellationToken ct)
    {
        while (await LinkFrames.ReceiveAsync(socket, ServerMessage.Parser, LinkFrames.MaxToNode, ct) is { } message)
        {
            switch (message.BodyCase)
            {
                case ServerMessage.BodyOneofCase.Snapshot:
                    scheduler.Apply(message.Snapshot);
                    break;
                case ServerMessage.BodyOneofCase.Delta:
                    scheduler.Apply(message.Delta);
                    break;
                case ServerMessage.BodyOneofCase.Confirm:
                    _ = scheduler.ConfirmAsync(message.Confirm, ct);
                    break;
                case ServerMessage.BodyOneofCase.Drain:
                    scheduler.Clear();
                    break;
                case ServerMessage.BodyOneofCase.Ack:
                    await outbox.AckAsync(message.Ack.BatchId, ct);
                    break;
                case ServerMessage.BodyOneofCase.Renewed:
                    await RenewedAsync(message.Renewed, ct);
                    break;
            }
        }
    }

    private async Task RenewedAsync(CertificateRenewal renewal, CancellationToken ct)
    {
        if (!string.IsNullOrEmpty(renewal.Refused) || renewal.Certificate.IsEmpty)
        {
            RenewRefused(logger, renewal.Refused);
            return;
        }

        // The next link presents it; this one stays on the certificate it proved itself with.
        await identity.SaveRenewedAsync(
            renewal.Certificate.ToByteArray(),
            renewal.CaCertificates.Count > 0 ? renewal.CaCertificates[0].ToByteArray() : null,
            ct);
        Renewed(logger);
    }

    [LoggerMessage(Level = LogLevel.Information, Message = "Connected to the gateway as node {NodeId}.")]
    private static partial void LinkOpened(ILogger logger, long nodeId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The gateway link ended ({Kind}): {Message}")]
    private static partial void LinkFailed(ILogger logger, string kind, string message);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The gateway closed the link ({Status}): {Reason}")]
    private static partial void LinkClosed(ILogger logger, string status, string reason);

    [LoggerMessage(Level = LogLevel.Error, Message = "{Message}")]
    private static partial void EnrollmentFailed(ILogger logger, string message);

    [LoggerMessage(Level = LogLevel.Information, Message = "The node's certificate was renewed.")]
    private static partial void Renewed(ILogger logger);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The website refused to renew the node's certificate: {Reason}")]
    private static partial void RenewRefused(ILogger logger, string reason);
}

/// <summary>The file Docker's healthcheck reads: the node loop touched it in the last 90 seconds.</summary>
public static class Healthz
{
    public static readonly TimeSpan FreshFor = TimeSpan.FromSeconds(90);

    public static void Touch(string dataPath)
    {
        try
        {
            Directory.CreateDirectory(dataPath);
            File.WriteAllText(Path.Combine(dataPath, "healthz"), DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(System.Globalization.CultureInfo.InvariantCulture));
        }
        catch (IOException)
        {
            // A read-only or full disk shows up as unhealthy, which is right.
        }
    }

    public static int Check(string dataPath)
    {
        var file = Path.Combine(dataPath, "healthz");
        return File.Exists(file) && DateTime.UtcNow - File.GetLastWriteTimeUtc(file) < FreshFor ? 0 : 1;
    }
}
