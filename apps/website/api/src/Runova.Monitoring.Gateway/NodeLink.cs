using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Threading.RateLimiting;
using Microsoft.Extensions.Options;
using Runova.Monitoring.Contracts;
using Runova.Monitoring.Contracts.Link;

namespace Runova.Monitoring.Gateway;

/// <summary>The gateway refuses the node; the socket is closed with this status and reason.</summary>
internal sealed class LinkRefusedException(WebSocketCloseStatus status, string message) : Exception(message)
{
    public WebSocketCloseStatus Status { get; } = status;
}

/// <summary>
/// The WebSocket nodes talk to (E54). TLS may end at Cloudflare or nginx, so the connection says
/// nothing about who is on the other end. The gateway sends a fresh challenge first; the node
/// answers with its Node CA certificate and a signature over the challenge and its seal key
/// (<see cref="LinkProof"/>). Only then is the node named, from the certificate alone, and that id
/// is stamped on everything passed on to the API.
/// </summary>
internal sealed partial class NodeLink(
    GatewayTrust trust,
    NodeSessions sessions,
    IApiLink api,
    GatewayIdentity identity,
    IOptions<GatewayOptions> options,
    TimeProvider time,
    ILogger<NodeLink> logger)
{
    private const int MaxText = 2_000;
    private const int MaxKey = 200;
    private const int MaxServices = 50;
    private const int MaxCertificate = 8 * 1024;
    private const int MaxAuth = 16 * 1024;

    /// <summary>How long the API has to answer before the gateway takes it as not done.</summary>
    private static readonly TimeSpan _answerTimeout = TimeSpan.FromSeconds(10);

    public async Task HandleAsync(HttpContext http)
    {
        if (!http.WebSockets.IsWebSocketRequest)
        {
            http.Response.StatusCode = StatusCodes.Status426UpgradeRequired;
            return;
        }

        // Pings both ways keep Cloudflare and nginx from closing a quiet link, and find a dead one.
        using var socket = await http.WebSockets.AcceptWebSocketAsync(new WebSocketAcceptContext
        {
            KeepAliveInterval = TimeSpan.FromSeconds(20),
            KeepAliveTimeout = TimeSpan.FromSeconds(20),
        });
        try
        {
            await RunAsync(http, socket);
            await LinkFrames.CloseAsync(socket, WebSocketCloseStatus.NormalClosure, "Bye.");
        }
        catch (LinkRefusedException e)
        {
            await LinkFrames.CloseAsync(socket, e.Status, e.Message);
        }
        catch (LinkProtocolException e)
        {
            await LinkFrames.CloseAsync(socket, e.Status, e.Message);
        }
        catch (Exception e) when (e is WebSocketException or OperationCanceledException)
        {
            // The node went away, or the gateway is stopping.
        }
        catch (Exception e)
        {
            // Such as no answer from the API while the broker is down: the node tries again later.
            LinkFailed(logger, e);
            await LinkFrames.CloseAsync(socket, WebSocketCloseStatus.InternalServerError, "The gateway could not take the link now.");
        }
        finally
        {
            socket.Abort();
        }
    }

    private async Task RunAsync(HttpContext http, WebSocket socket)
    {
        var ct = http.RequestAborted;
        var (certificate, nodeId, auth) = await AuthenticateAsync(socket, ct);
        using var _ = certificate;
        var first = auth.Hello ?? new Hello();

        using var session = sessions.Open(nodeId, certificate.SerialNumber);
        using var link = CancellationTokenSource.CreateLinkedTokenSource(ct, session.Closed);
        using var limiter = new TokenBucketRateLimiter(new TokenBucketRateLimiterOptions
        {
            TokenLimit = 40,
            TokensPerPeriod = 10,
            ReplenishmentPeriod = TimeSpan.FromSeconds(1),
            QueueLimit = 0,
            AutoReplenishment = true,
        });
        var remote = http.Connection.RemoteIpAddress?.ToString();
        Connected(logger, nodeId, remote);

        var writer = WriteAsync(session, socket, link.Token);
        try
        {
            var accepted = await api.InvokeAsync<NodeAccepted>(new NodeConnected(
                nodeId, identity.Id, Clip(first.Version, 40), first.AssignmentVersion, first.Concurrency,
                remote, certificate.SerialNumber, auth.SealKey.ToByteArray(), time.GetUtcNow()), _answerTimeout, link.Token);
            if (!accepted.Accepted)
            {
                session.Close(accepted.Reason ?? "The API refused this node.");
                throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, accepted.Reason ?? "Refused.");
            }

            var renewed = false;
            while (await LinkFrames.ReceiveAsync(socket, NodeMessage.Parser, LinkFrames.MaxFromNode, link.Token) is { } message)
            {
                using var lease = limiter.AttemptAcquire();
                if (!lease.IsAcquired)
                {
                    session.Close("The node sent too many messages.");
                    throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "Too many messages.");
                }

                switch (message.BodyCase)
                {
                    case NodeMessage.BodyOneofCase.Heartbeat:
                        var beat = message.Heartbeat;
                        await api.PublishAsync(new NodeHeartbeat(nodeId, beat.Monitors, beat.ChecksLastMinute, beat.QueuedResults, beat.LagMs, time.GetUtcNow()), link.Token);
                        break;
                    case NodeMessage.BodyOneofCase.Results:
                        await ForwardAsync(nodeId, session, message.Results, link.Token);
                        break;
                    case NodeMessage.BodyOneofCase.Renew when !renewed:
                        // Once per link: a node renews once a week, so more is a node misbehaving.
                        renewed = true;
                        await RenewAsync(nodeId, certificate.SerialNumber, session, message.Renew, link.Token);
                        break;
                    case NodeMessage.BodyOneofCase.Renew:
                        throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "One renewal per connection.");
                    default:
                        throw new LinkRefusedException(WebSocketCloseStatus.ProtocolError, "The node proves itself once, first.");
                }
            }
        }
        catch (OperationCanceledException) when (session.Closed.IsCancellationRequested)
        {
            Closed(logger, nodeId, session.CloseReason ?? "closed");
            throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, session.CloseReason ?? "Closed.");
        }
        finally
        {
            session.Outbound.Writer.TryComplete();
            await writer.ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
            if (sessions.Remove(session))
            {
                try
                {
                    await api.PublishAsync(new NodeDisconnected(nodeId, identity.Id, time.GetUtcNow()), CancellationToken.None);
                }
                catch (Exception e)
                {
                    DisconnectNotSent(logger, nodeId, e);
                }
            }
        }
    }

    /// <summary>
    /// The challenge and its answer. Refuses, before anything reaches the API, a node whose first
    /// message is not a proof, whose certificate the Node CA did not sign (or that is expired,
    /// revoked or names no node), whose seal key is not a P-256 key, or whose signature does not
    /// match the certificate.
    /// </summary>
    private async Task<(X509Certificate2 Certificate, long NodeId, LinkAuth Auth)> AuthenticateAsync(WebSocket socket, CancellationToken ct)
    {
        var nonce = LinkProof.NewNonce();
        await LinkFrames.SendAsync(socket, new ServerMessage { Challenge = new LinkChallenge { Nonce = Google.Protobuf.ByteString.CopyFrom(nonce) } }, ct);

        // Raced rather than cancelled: cancelling a receive aborts the socket, and the node would
        // not hear why.
        var receive = LinkFrames.ReceiveAsync(socket, NodeMessage.Parser, MaxAuth, ct);
        if (await Task.WhenAny(receive, Task.Delay(options.Value.HelloTimeout, time, ct)) != receive)
        {
            using var wait = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            try
            {
                await socket.CloseOutputAsync(WebSocketCloseStatus.PolicyViolation, "No answer to the challenge in time.", wait.Token);
                // The node's own close comes in on the receive still waiting; give it a moment.
                await Task.WhenAny(receive, Task.Delay(TimeSpan.FromSeconds(2), time, CancellationToken.None));
            }
            catch (Exception e) when (e is WebSocketException or OperationCanceledException)
            {
                // Gone already.
            }

            _ = receive.ContinueWith(static t => _ = t.Exception, CancellationToken.None, TaskContinuationOptions.OnlyOnFaulted, TaskScheduler.Default);
            throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "No answer to the challenge in time.");
        }

        var first = await receive;

        if (first?.BodyCase != NodeMessage.BodyOneofCase.Auth)
        {
            throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "The first message must answer the challenge.");
        }

        var auth = first.Auth;
        if (auth.Certificate.Length is 0 or > MaxCertificate)
        {
            throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "No certificate.");
        }

        X509Certificate2 certificate;
        try
        {
            certificate = X509CertificateLoader.LoadCertificate(auth.Certificate.Span);
        }
        catch (CryptographicException)
        {
            throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "The certificate could not be read.");
        }

        try
        {
            if (!trust.Accepts(certificate, out var nodeId, out var reason))
            {
                Refused(logger, reason);
                throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, reason);
            }

            if (!MonitorSecretSeal.IsSealKey(auth.SealKey.Span))
            {
                throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "The seal key is not a P-256 public key.");
            }

            if (!LinkProof.Verify(certificate, nonce, auth.SealKey.Span, auth.Signature.Span))
            {
                Refused(logger, "the signature does not match the certificate");
                throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "The proof does not match the certificate.");
            }

            return (certificate, nodeId, auth);
        }
        catch
        {
            certificate.Dispose();
            throw;
        }
    }

    private async Task RenewAsync(long nodeId, string serial, NodeSession session, RenewCertificateRequest request, CancellationToken ct)
    {
        if (request.Csr.Length is 0 or > 8 * 1024)
        {
            throw new LinkRefusedException(WebSocketCloseStatus.PolicyViolation, "The certificate request must be 8 KB at most.");
        }

        var renewed = await api.InvokeAsync<CertificateRenewed>(
            new RenewNodeCertificate(nodeId, serial, request.Csr.ToByteArray()), TimeSpan.FromSeconds(20), ct);
        var answer = new CertificateRenewal { Refused = renewed.Refused ?? "" };
        if (renewed.Refused is null)
        {
            answer.Certificate = Google.Protobuf.ByteString.CopyFrom(renewed.Certificate);
            answer.CaCertificates.AddRange(renewed.CaCertificates.Select(Google.Protobuf.ByteString.CopyFrom));
        }

        await session.Outbound.Writer.WriteAsync(new ServerMessage { Renewed = answer }, ct);
    }

    /// <summary>Passes a batch on and acks it only once the API answers that it took it.</summary>
    private async Task ForwardAsync(long nodeId, NodeSession session, ResultBatch batch, CancellationToken ct)
    {
        if (batch.Results.Count > options.Value.MaxBatchResults || !Guid.TryParse(batch.BatchId, out _))
        {
            throw new LinkRefusedException(WebSocketCloseStatus.InvalidPayloadData, $"A batch has a UUID id and {options.Value.MaxBatchResults} results at most.");
        }

        var results = new List<CheckResultRecord>(batch.Results.Count);
        foreach (var result in batch.Results)
        {
            if (!Guid.TryParse(result.Id, out var id) || result.MonitorId <= 0 || result.CheckedAt is null)
            {
                continue;
            }

            results.Add(new CheckResultRecord(
                id,
                result.MonitorId,
                result.MonitorVersion,
                result.CheckedAt.ToDateTimeOffset(),
                Clip(result.State, 16),
                result.HttpStatus is > 0 and < 1000 ? result.HttpStatus : null,
                result.LatencyMs >= 0 ? result.LatencyMs : null,
                string.IsNullOrEmpty(result.Problem) ? null : Clip(result.Problem, MaxText),
                [.. result.Services.Take(MaxServices).Select(s => new ServiceProblemRecord(Clip(s.Key, MaxKey), Clip(s.Status, 8), Clip(s.Message, MaxText)))],
                string.IsNullOrEmpty(result.ConfirmId) ? null : Clip(result.ConfirmId, 64),
                [.. result.Readings.Take(MaxServices).Select(ReadingMapper.ToRecord)]));
        }

        try
        {
            await api.InvokeAsync<BatchStored>(new CheckResultBatch(nodeId, batch.BatchId, results), _answerTimeout, ct);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            // No ack: the node keeps the batch and sends it again.
            BatchNotForwarded(logger, nodeId, e);
            return;
        }

        await session.Outbound.Writer.WriteAsync(new ServerMessage { Ack = new BatchAck { BatchId = batch.BatchId } }, ct);
    }

    /// <summary>The one writer to the socket, so sends never overlap.</summary>
    private static async Task WriteAsync(NodeSession session, WebSocket socket, CancellationToken ct)
    {
        await foreach (var message in session.Outbound.Reader.ReadAllAsync(ct))
        {
            await LinkFrames.SendAsync(socket, message, ct);
        }
    }

    private static string Clip(string? value, int max) => value is null ? "" : value.Length <= max ? value : value[..max];

    [LoggerMessage(Level = LogLevel.Information, Message = "Node {NodeId} connected from {Address}.")]
    private static partial void Connected(ILogger logger, long nodeId, string? address);

    [LoggerMessage(Level = LogLevel.Information, Message = "Node {NodeId}'s link was closed: {Reason}")]
    private static partial void Closed(ILogger logger, long nodeId, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A node's link failed in the gateway.")]
    private static partial void LinkFailed(ILogger logger, Exception exception);

    [LoggerMessage(Level = LogLevel.Information, Message = "A node was refused: {Reason}")]
    private static partial void Refused(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A batch from node {NodeId} could not be passed on; it was not acked.")]
    private static partial void BatchNotForwarded(ILogger logger, long nodeId, Exception exception);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The API was not told node {NodeId} went away.")]
    private static partial void DisconnectNotSent(ILogger logger, long nodeId, Exception exception);
}
