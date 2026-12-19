using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.WebSockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Google.Protobuf;
using Google.Protobuf.WellKnownTypes;
using Runova.Monitoring.Contracts;
using Runova.Monitoring.Contracts.Link;
using Runova.Monitoring.Gateway;

namespace Runova.Monitoring.Tests.Link;

/// <summary>
/// The gateway's WebSocket link (E54): who gets in, and what it passes on. TLS ends before the
/// gateway (at Cloudflare or nginx), so these run over plain ws and everything rests on the proof.
/// </summary>
public sealed class GatewayTests : IAsyncLifetime
{
    private readonly TestPki _pki = new();

    // What the fake API answers when the gateway asks for its trust list, which it does every
    // second here, from its own thread. A test that revokes adds the serial to this too, as the
    // real API would: a revoke made only on the gateway is gone at the next refresh, and on a slow
    // runner that refresh came before the node tried again, so the revoked node got in.
    private readonly ConcurrentQueue<string> _revoked = new();
    private GatewayHarness _gateway = null!;

    // A test here takes a second or two on a busy runner (the first one about 15). Without a
    // limit, a call the gateway never answers waits on the test session's token, which only ends
    // with the CI job: one hang in this class held Website API (3/3) until its 30 minutes ran out,
    // without a word about which test. With these, a hang fails in a minute and names itself.
    private const int Limit = 60_000;
    private static readonly TimeSpan _bound = TimeSpan.FromMilliseconds(Limit);

    public async ValueTask InitializeAsync() =>
        _gateway = await GatewayHarness.StartAsync(_pki, () => _pki.Trust(_revoked.ToList()))
            .WaitAsync(_bound, TestContext.Current.CancellationToken);

    public async ValueTask DisposeAsync()
    {
        if (_gateway is { } gateway)
        {
            await gateway.DisposeAsync().AsTask().WaitAsync(_bound);
        }

        _pki.Dispose();
    }

    private static CheckResult Result(long monitorId) => new()
    {
        Id = Guid.CreateVersion7().ToString(),
        MonitorId = monitorId,
        MonitorVersion = 1,
        CheckedAt = Timestamp.FromDateTimeOffset(DateTimeOffset.UtcNow),
        State = "pass",
        HttpStatus = 200,
        LatencyMs = 12,
    };

    /// <summary>Sends this answer to a fresh challenge and expects the link closed for it, with nothing reaching the API.</summary>
    private async Task RefusedAsync(Func<TestLink, NodeMessage> answer, CancellationToken ct)
    {
        await using var link = await _gateway.OpenAsync(ct);
        await link.SendAsync(answer(link), ct);

        Assert.Equal(WebSocketCloseStatus.PolicyViolation, await link.ClosedAsync(ct));
        Assert.Empty(_gateway.Link.Of<NodeConnected>());
        Assert.Equal(0, _gateway.Sessions.Count);
    }

    private Task RefusedAsync(X509Certificate2 certificate, CancellationToken ct) => RefusedAsync(link => new NodeMessage { Auth = link.Proof(certificate) }, ct);

    [Fact(Timeout = Limit)]
    public async Task A_node_that_does_not_answer_the_challenge_first_is_refused() =>
        await RefusedAsync(_ => new NodeMessage { Heartbeat = new Heartbeat { Monitors = 1 } }, TestContext.Current.CancellationToken);

    [Fact(Timeout = Limit)]
    public async Task A_node_with_no_certificate_is_refused()
    {
        using var certificate = _pki.Node(7);

        await RefusedAsync(link =>
        {
            var proof = link.Proof(certificate);
            proof.Certificate = ByteString.Empty;
            return new NodeMessage { Auth = proof };
        }, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task Bytes_that_are_not_a_certificate_are_refused() =>
        await RefusedAsync(link =>
        {
            using var certificate = _pki.Node(7);
            var proof = link.Proof(certificate);
            proof.Certificate = ByteString.CopyFromUtf8("'; DROP TABLE \"MonitoringNodes\"; --");
            return new NodeMessage { Auth = proof };
        }, TestContext.Current.CancellationToken);

    [Fact(Timeout = Limit)]
    public async Task A_certificate_from_another_ca_is_refused_even_with_a_good_signature()
    {
        using var stranger = TestPki.Stranger(7);

        await RefusedAsync(stranger, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task An_expired_certificate_is_refused()
    {
        using var expired = _pki.Node(7, DateTimeOffset.UtcNow.AddDays(-8), DateTimeOffset.UtcNow.AddMinutes(-1));

        await RefusedAsync(expired, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task A_certificate_that_names_no_node_is_refused()
    {
        using var nameless = _pki.Node(7, withSan: false);

        await RefusedAsync(nameless, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task A_revoked_certificate_is_refused()
    {
        using var certificate = _pki.Node(7);
        _revoked.Enqueue(certificate.SerialNumber);
        _gateway.Trust.Revoke([certificate.SerialNumber]);

        await RefusedAsync(certificate, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task A_real_certificate_without_its_key_is_refused()
    {
        // What Cloudflare, nginx or anyone who saw a link can do: present the node's certificate
        // (it is not secret) and sign with a key of their own.
        using var certificate = _pki.Node(7);
        using var otherKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        await RefusedAsync(link =>
        {
            var proof = link.Proof(certificate);
            proof.Signature = ByteString.CopyFrom(LinkProof.Sign(otherKey, link.Nonce, proof.SealKey.Span));
            return new NodeMessage { Auth = proof };
        }, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task A_proof_recorded_on_one_link_is_refused_on_the_next()
    {
        using var certificate = _pki.Node(7);
        LinkAuth recorded;
        await using (var first = await _gateway.OpenAsync(TestContext.Current.CancellationToken))
        {
            recorded = first.Proof(certificate);
        }

        await RefusedAsync(_ => new NodeMessage { Auth = recorded }, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task A_seal_key_swapped_in_after_the_node_signed_is_refused()
    {
        // Someone in between keeps the node's signature but puts in a seal key of their own, to
        // be sent the monitor secrets.
        using var certificate = _pki.Node(7);
        using var theirs = MonitorSecretSeal.NewKey();

        await RefusedAsync(link =>
        {
            var proof = link.Proof(certificate);
            proof.SealKey = ByteString.CopyFrom(MonitorSecretSeal.PublicKey(theirs));
            return new NodeMessage { Auth = proof };
        }, TestContext.Current.CancellationToken);
    }

    [Fact(Timeout = Limit)]
    public async Task A_seal_key_that_is_not_a_p256_key_is_refused_even_when_signed()
    {
        using var certificate = _pki.Node(7);
        using var p384 = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP384);
        byte[][] notSealKeys = [MonitorSecretSeal.PublicKey(p384), [0x30, 0x03, 0x01, 0x01, 0xFF], "' OR '1'='1"u8.ToArray()];

        foreach (var notSealKey in notSealKeys)
        {
            await RefusedAsync(link =>
            {
                using var key = certificate.GetECDsaPrivateKey()!;
                var proof = link.Proof(certificate);
                proof.SealKey = ByteString.CopyFrom(notSealKey);
                proof.Signature = ByteString.CopyFrom(LinkProof.Sign(key, link.Nonce, notSealKey));
                return new NodeMessage { Auth = proof };
            }, TestContext.Current.CancellationToken);
        }
    }

    [Fact(Timeout = Limit)]
    public async Task A_text_frame_ends_the_link()
    {
        await using var link = await _gateway.OpenAsync(TestContext.Current.CancellationToken);
        await link.Socket.SendAsync("hello"u8.ToArray(), WebSocketMessageType.Text, true, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.InvalidMessageType, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Empty(_gateway.Link.Of<NodeConnected>());
    }

    [Fact(Timeout = Limit)]
    public async Task An_answer_too_big_for_a_proof_ends_the_link()
    {
        await using var link = await _gateway.OpenAsync(TestContext.Current.CancellationToken);
        await link.Socket.SendAsync(new byte[64 * 1024], WebSocketMessageType.Binary, true, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.MessageTooBig, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Empty(_gateway.Link.Of<NodeConnected>());
    }

    [Fact(Timeout = Limit)]
    public async Task A_node_that_never_answers_the_challenge_is_closed()
    {
        await using var quick = await GatewayHarness.StartAsync(_pki, helloTimeout: TimeSpan.FromMilliseconds(300));
        await using var link = await quick.OpenAsync(TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.PolicyViolation, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Empty(quick.Link.Of<NodeConnected>());
    }

    [Fact(Timeout = Limit)]
    public async Task A_gateway_that_has_no_trust_list_yet_refuses_everyone()
    {
        await using var cold = await GatewayHarness.StartAsync(_pki, () => throw new InvalidOperationException("The API is away."), waitForTrust: false);
        using var certificate = _pki.Node(7);

        await using var link = await cold.ConnectAsync(certificate, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.PolicyViolation, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Empty(cold.Link.Of<NodeConnected>());
        Assert.False(cold.Trust.Ready);
    }

    [Fact(Timeout = Limit)]
    public async Task Every_link_gets_its_own_challenge()
    {
        await using var first = await _gateway.OpenAsync(TestContext.Current.CancellationToken);
        await using var second = await _gateway.OpenAsync(TestContext.Current.CancellationToken);

        Assert.NotEqual(first.Nonce, second.Nonce);
    }

    [Fact(Timeout = Limit)]
    public async Task A_good_node_is_named_by_its_certificate_and_its_seal_key_goes_to_the_api()
    {
        using var certificate = _pki.Node(42);

        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeConnected>().Any());

        var connected = Assert.Single(_gateway.Link.Of<NodeConnected>());
        Assert.Equal(42, connected.NodeId);
        Assert.Equal("gw-test", connected.GatewayId);
        Assert.Equal("1.2.3", connected.Version);
        Assert.Equal(certificate.SerialNumber, connected.CertificateSerial);
        Assert.Equal(MonitorSecretSeal.PublicKey(link.SealKey), connected.SealKey);
    }

    [Fact(Timeout = Limit)]
    public async Task The_node_address_comes_from_the_proxy_in_front()
    {
        // nginx on the same machine says where the node really connects from; the allowlist checks that.
        using var certificate = _pki.Node(42);

        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken, o => o.SetRequestHeader("X-Forwarded-For", "203.0.113.9"));
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeConnected>().Any());

        Assert.Equal("203.0.113.9", Assert.Single(_gateway.Link.Of<NodeConnected>()).RemoteAddress);
    }

    [Fact(Timeout = Limit)]
    public async Task A_batch_is_acked_once_it_is_passed_on_stamped_with_the_certificate_node()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        var batch = new ResultBatch { BatchId = Guid.NewGuid().ToString() };
        batch.Results.Add(Result(5));

        await link.SendAsync(new NodeMessage { Results = batch }, TestContext.Current.CancellationToken);
        var answer = await link.ReceiveAsync(TestContext.Current.CancellationToken);

        Assert.Equal(batch.BatchId, answer!.Ack.BatchId);
        var forwarded = Assert.Single(_gateway.Link.Of<CheckResultBatch>());
        Assert.Equal(42, forwarded.NodeId);
        Assert.Equal(5, Assert.Single(forwarded.Results).MonitorId);
    }

    [Fact(Timeout = Limit)]
    public async Task Readings_are_passed_on_clipped_with_empty_strings_as_null()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        var result = Result(5);
        result.Readings.Add(new ServiceReading { Key = "disk:free", Status = "pass", ComponentType = "system", ObservedValue = "26.4", ObservedUnit = "percent" });
        result.Readings.Add(new ServiceReading { Key = new string('k', 500), Status = "failing-long", Message = new string('m', 5_000), Code = "E1", Hint = "Restart it" });
        for (var i = 0; i < 60; i++)
        {
            result.Readings.Add(new ServiceReading { Key = $"extra:{i}", Status = "pass" });
        }

        var batch = new ResultBatch { BatchId = Guid.NewGuid().ToString() };
        batch.Results.Add(result);
        await link.SendAsync(new NodeMessage { Results = batch }, TestContext.Current.CancellationToken);
        await link.ReceiveAsync(TestContext.Current.CancellationToken);

        var readings = Assert.Single(Assert.Single(_gateway.Link.Of<CheckResultBatch>()).Results).Readings!;
        Assert.Equal(50, readings.Count);
        Assert.Equal(new ServiceReadingRecord("disk:free", "pass", "system", "26.4", "percent", null, null, null), readings[0]);
        Assert.Equal(200, readings[1].Key.Length);
        Assert.Equal("failing-", readings[1].Status);
        Assert.Equal(2_000, readings[1].Message!.Length);
        Assert.Equal(("E1", "Restart it", null), (readings[1].Code, readings[1].Hint, readings[1].ComponentType));
    }

    [Fact(Timeout = Limit)]
    public async Task No_ack_while_the_broker_is_down()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeConnected>().Any());
        _gateway.Link.Down = true;
        var batch = new ResultBatch { BatchId = Guid.NewGuid().ToString() };
        batch.Results.Add(Result(5));

        await link.SendAsync(new NodeMessage { Results = batch }, TestContext.Current.CancellationToken);
        using var wait = CancellationTokenSource.CreateLinkedTokenSource(TestContext.Current.CancellationToken);
        wait.CancelAfter(TimeSpan.FromSeconds(1));
        var answered = await Record.ExceptionAsync(() => link.ReceiveAsync(wait.Token));

        Assert.IsAssignableFrom<OperationCanceledException>(answered);
        Assert.Empty(_gateway.Link.Of<CheckResultBatch>());
    }

    [Fact(Timeout = Limit)]
    public async Task A_node_that_connects_while_the_broker_is_down_is_told_to_come_back()
    {
        using var certificate = _pki.Node(42);
        _gateway.Link.Down = true;

        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.InternalServerError, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Equal(0, _gateway.Sessions.Count);
    }

    [Fact(Timeout = Limit)]
    public async Task The_api_reaches_the_node_through_its_link()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Sessions.TryGet(42, out _));
        var snapshot = new AssignmentSnapshot { AssignmentVersion = 3 };
        snapshot.Monitors.Add(new MonitorDefinition { Id = 9, Version = 1, Url = "https://example.com/health", IntervalSec = 60, TimeoutSec = 10 });

        await GatewayInboundHandler.Handle(new NodeOutbound(42, new ServerMessage { Snapshot = snapshot }.ToByteArray()), _gateway.Sessions, CancellationToken.None);
        await GatewayInboundHandler.Handle(new NodeOutbound(43, new ServerMessage { Drain = new Drain() }.ToByteArray()), _gateway.Sessions, CancellationToken.None);
        var answer = await link.ReceiveAsync(TestContext.Current.CancellationToken);

        Assert.Equal(3, answer!.Snapshot.AssignmentVersion);
        Assert.Equal(9, Assert.Single(answer.Snapshot.Monitors).Id);
    }

    [Fact(Timeout = Limit)]
    public async Task Revoking_closes_the_link_within_a_second_and_it_can_not_connect_again()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Sessions.TryGet(42, out _));

        var watch = Stopwatch.StartNew();
        _revoked.Enqueue(certificate.SerialNumber);
        GatewayInboundHandler.Handle(new NodeRevoked(42, [certificate.SerialNumber]), _gateway.Sessions, _gateway.Trust);
        await link.ClosedAsync(TestContext.Current.CancellationToken);
        watch.Stop();

        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(1), $"The link took {watch.Elapsed} to close.");
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeDisconnected>().Any());
        var connectedBefore = _gateway.Link.Of<NodeConnected>().Count();
        await using var again = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        Assert.Equal(WebSocketCloseStatus.PolicyViolation, await again.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Equal(connectedBefore, _gateway.Link.Of<NodeConnected>().Count());
    }

    [Fact(Timeout = Limit)]
    public async Task A_second_link_from_the_same_node_replaces_the_first()
    {
        using var certificate = _pki.Node(42);
        await using var first = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeConnected>().Count() == 1);

        await using var second = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeConnected>().Count() == 2);
        await first.ClosedAsync(TestContext.Current.CancellationToken);

        Assert.True(_gateway.Sessions.TryGet(42, out _));
        Assert.Equal(1, _gateway.Sessions.Count);
    }

    [Fact(Timeout = Limit)]
    public async Task A_batch_that_is_too_big_ends_the_link()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        var batch = new ResultBatch { BatchId = Guid.NewGuid().ToString() };
        for (var i = 0; i < 501; i++)
        {
            batch.Results.Add(Result(i + 1));
        }

        await link.SendAsync(new NodeMessage { Results = batch }, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.InvalidPayloadData, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Empty(_gateway.Link.Of<CheckResultBatch>());
    }

    [Fact(Timeout = Limit)]
    public async Task A_message_past_a_megabyte_ends_the_link()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);

        await link.Socket.SendAsync(new byte[LinkFrames.MaxFromNode + 1], WebSocketMessageType.Binary, true, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.MessageTooBig, await link.ClosedAsync(TestContext.Current.CancellationToken));
    }

    [Fact(Timeout = Limit)]
    public async Task A_second_proof_on_a_link_ends_it()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        await Eventually.TrueAsync(() => _gateway.Link.Of<NodeConnected>().Any());

        await link.ProveAsync(certificate, TestContext.Current.CancellationToken);

        Assert.Equal(WebSocketCloseStatus.ProtocolError, await link.ClosedAsync(TestContext.Current.CancellationToken));
    }

    [Fact(Timeout = Limit)]
    public async Task A_node_renews_over_its_link_once_per_link()
    {
        using var certificate = _pki.Node(42);
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);
        var csr = ByteString.CopyFrom(9, 9, 9);

        await link.SendAsync(new NodeMessage { Renew = new RenewCertificateRequest { Csr = csr } }, TestContext.Current.CancellationToken);
        var answer = await link.ReceiveAsync(TestContext.Current.CancellationToken);

        Assert.Equal([1, 2, 3], answer!.Renewed.Certificate.ToByteArray());
        Assert.Equal("", answer.Renewed.Refused);
        var asked = Assert.Single(_gateway.Link.Of<RenewNodeCertificate>());
        Assert.Equal((42L, certificate.SerialNumber), (asked.NodeId, asked.PresentedSerial));
        Assert.Equal([9, 9, 9], asked.Csr);

        await link.SendAsync(new NodeMessage { Renew = new RenewCertificateRequest { Csr = csr } }, TestContext.Current.CancellationToken);
        Assert.Equal(WebSocketCloseStatus.PolicyViolation, await link.ClosedAsync(TestContext.Current.CancellationToken));
        Assert.Single(_gateway.Link.Of<RenewNodeCertificate>());
    }

    [Fact(Timeout = Limit)]
    public async Task A_refused_renewal_says_why()
    {
        using var certificate = _pki.Node(42);
        _gateway.Link.Renewal = new CertificateRenewed([], [], "The node is revoked.");
        await using var link = await _gateway.ConnectAsync(certificate, TestContext.Current.CancellationToken);

        await link.SendAsync(new NodeMessage { Renew = new RenewCertificateRequest { Csr = ByteString.CopyFrom(1) } }, TestContext.Current.CancellationToken);
        var answer = await link.ReceiveAsync(TestContext.Current.CancellationToken);

        Assert.Equal("The node is revoked.", answer!.Renewed.Refused);
        Assert.True(answer.Renewed.Certificate.IsEmpty);
    }

    [Fact(Timeout = Limit)]
    public async Task The_link_is_only_on_the_node_port_and_healthz_only_on_the_health_port()
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };

        var health = await http.GetAsync(new Uri(_gateway.HealthAddress, "/healthz"), TestContext.Current.CancellationToken);
        var linkOnHealth = await http.GetAsync(new Uri(_gateway.HealthAddress, LinkFrames.Path), TestContext.Current.CancellationToken);
        var healthOnNode = await http.GetAsync(new Uri(_gateway.NodeAddress, "/healthz"), TestContext.Current.CancellationToken);
        var plainLink = await http.GetAsync(new Uri(_gateway.NodeAddress, LinkFrames.Path), TestContext.Current.CancellationToken);

        Assert.Equal(HttpStatusCode.OK, health.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, linkOnHealth.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, healthOnNode.StatusCode);
        Assert.Equal(HttpStatusCode.UpgradeRequired, plainLink.StatusCode);
    }
}
