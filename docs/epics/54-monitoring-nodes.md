# E54 Monitoring nodes, gateway and the node link

Milestone: standalone (Website). Depends on: E41 (the website API), E22 (the Runova Health
Protocol the nodes speak).

## Goal

Online monitors (E55) are checked by **monitoring nodes**: small .NET 10 services run as Docker
containers in several regions. An Admin adds a node on `/admin/monitoring-nodes`, gets a one-time
token and a ready compose file, starts it, and watches it come online. The server spreads the
checks across the nodes and moves them when a node goes away.

The rule that shapes everything: nothing inside the website is reachable from the internet, and no
port is opened for the nodes. Nodes only open an outbound WebSocket to one service, the **Monitoring
Gateway**, at `wss://nodes.runovahq.com/link`: a site like any other, behind the server's nginx and
the Cloudflare Tunnel. RabbitMQ, Postgres and the API's internal endpoints have no published ports.

## Design

- **Shape.**

  ```
  API (EF Core, Hangfire, Wolverine, Node CA)
     ▲ │ Wolverine over AMQP, internal network only
  RabbitMQ (no published port)
     ▲ │
  Gateway (WebSocket on 127.0.0.1:8043, no database)
     ▲   nginx site for nodes.runovahq.com, WebSockets on
     ▲   Cloudflare (Tunnel) or Let's Encrypt: TLS ends here
     ▲   wss://nodes.runovahq.com/link, the node proves itself on the link
  Nodes (worker, SQLite outbox)
  ```

- **The nodes own the timing.** The API sends a node its monitors (with a version) as a snapshot
  and then as changes. The node runs each check on its own timer wheel and sends results back in
  batches (200 results or 2 seconds). Hangfire can not run thousands of 30 second schedules
  cleanly, so the node uses a `BackgroundService`; Hangfire stays the job system of the API.
- **The link** (`node.proto`). One WebSocket per node, one protobuf message per binary frame (1 MB
  from a node, 4 MB to it). The gateway starts with `LinkChallenge`; the node answers with
  `LinkAuth` (its certificate, its seal key, a signature and `Hello`), then sends `Heartbeat` (every
  10 seconds), `ResultBatch` and, once a week, `RenewCertificateRequest`. The gateway sends
  `AssignmentSnapshot`, `AssignmentDelta`, `ConfirmCheck`, `Drain`, `BatchAck` and
  `CertificateRenewal`. Pings both ways every 20 seconds keep Cloudflare and nginx from closing a
  quiet link.
- **At least once.** A batch stays in the node's SQLite outbox until `BatchAck`. The gateway asks
  the API with the batch (a Wolverine request) and acks only once the API answers `BatchStored`.
  Every result has a UUIDv7 id, so the API stores it once.
- **Identity is the certificate.** The API keeps a private ECDSA P-256 Node CA, sealed with Data
  Protection. Enrolling: the Admin makes a one-time token (24 hours, kept hashed); the node makes
  its own key, sends a CSR and the token to `POST /monitoring-node-enrollments` over HTTPS, and gets
  a 7 day certificate with `urn:runova:node:{id}` as its URI, the CA bundle and the gateway
  address. The key never leaves the node. It renews every day.
- **The node proves itself on the link, not in TLS.** TLS ends at Cloudflare or nginx, so a client
  certificate would never reach the gateway. Instead the gateway sends 32 random bytes on every new
  link, and the node signs them, together with its seal key, with the key its certificate is for
  (`LinkProof`, ECDSA P-256). The gateway checks that the certificate chains to the Node CA, is in
  its dates and is not revoked, and that the signature matches it. A signature is good for one link
  only, and nothing in between can put its own seal key in. The gateway takes the node id from that
  certificate, never from a message, and stamps it on what it forwards.
- **Monitor secrets are sealed to the node.** Cloudflare and nginx see the link in the clear, so the
  API never puts an access key on it as it is. Each node keeps a second key, its **seal key** (ECDH
  P-256), and proves it on every link; the API stores the public half on the node's row and seals
  every access key to it (`MonitorSecretSeal`: ECIES with HKDF-SHA256 and AES-256-GCM, the monitor
  id bound in), so only that node can open it. The node opens it into memory right before a check.
- **Revoke.** The API marks the node revoked and its certificate serials denied and tells every
  gateway, which closes the stream at once. Gateways ask the API for the trust list (the CA and what
  is revoked) when they start and every 5 minutes, and refuse every node until they have it.
- **Distribution.** A monitor weighs 1 / interval. A new one goes to the online node with the
  least weight per capacity. A node joining or leaving moves monitors only when the spread is over
  20 percent. A node silent for 45 seconds is offline and its monitors move.
- **Checks.** The node only checks public addresses: it resolves the host once, refuses loopback,
  private, link-local, CGNAT, multicast and metadata addresses (IPv4 and IPv6), and connects to
  that address. No redirects, 512 KB at most, HTTPS unless the monitor allows plain HTTP.

## Tasks

- [x] T1 `Runova.Monitoring.Core`: the health protocol parser, the two-sample transitions and
  the interval rules ported from `@runova/core`, with shared JSON fixtures both test suites read.
- [x] T2 The safe address check and HTTP handler (`PublicAddressGuard`, `SafeHttpHandler`).
- [x] T3 `Runova.Monitoring.Contracts`: `node.proto` and the gateway and API message records.
- [x] T4 API: Node CA, `MonitoringNodes` and `NodeCertificates` tables, enrollment and renewal.
- [x] T5 API: admin `/monitoring-nodes` (list, create, rename, drain, revoke, enrollment tokens),
  audited; the internal deny list endpoint.
- [x] T6 API: Wolverine with the Postgres outbox and the internal RabbitMQ; handlers for
  `NodeConnected`, `NodeHeartbeat` and `NodeDisconnected`; `NodeLivenessJob`.
- [x] T7 Gateway: mTLS, the deny list, one stream per node, forwarding with publisher confirms.
- [x] T8 Node: enrollment, the gateway connection, the scheduler, the prober, the batcher and the
  SQLite outbox.
- [x] T9 Docker: gateway and node Dockerfiles, RabbitMQ and the gateway in the website compose
  files without published ports, `apps/website/monitoring-node/compose.yaml`, CD images.
- [x] T10 Contract: `docs/website/api-contract.md` and the OpenAPI snapshot.
- [x] T11 Web: `/admin/monitoring-nodes` with live status, the create dialog with the token and
  compose file, drain and revoke.
- [ ] T12 Run a real node on another server against runovahq.com.
- [x] T13 The link behind Cloudflare: a WebSocket instead of gRPC over mutual TLS (Cloudflare Tunnel
  carries no gRPC on a public hostname and ends TLS), the challenge proof on the link, monitor
  secrets sealed to each node's seal key (the `SealKey` column), and no certificate on the gateway.

## Acceptance criteria

- AC1 The gateway refuses a link with no proof, a certificate from another CA, an expired or
  revoked one, one without a node id, a signature not made with the certificate's key, a proof
  recorded on another link, or a seal key swapped in or not on P-256.
- AC2 Revoking a node closes its link within a second and it can not connect again.
- AC3 An enrollment token works once and not after 24 hours.
- AC4 A node never checks a private, loopback or metadata address, even when DNS changes between
  the check and the connection.
- AC5 Results made while the gateway is away arrive once it is back, each stored once.
- AC6 A node silent for 45 seconds is shown offline and its monitors move to the others.
- AC7 No compose file publishes a RabbitMQ or Postgres port, and the gateway only on loopback.
- AC8 A monitor's access key never travels in the clear: only the node it is sealed to can open
  it, and a node that has not proved a seal key gets none.

## Setting it up

No port is opened and no certificate is made by hand.

- In the app's environment: `COMPOSE_PROFILES=monitoring`, a long random `RABBITMQ_PASSWORD`,
  `RABBITMQ_URI=amqp://runova:<the same password>@rabbitmq:5672` and
  `MONITORING_GATEWAY_ADDRESS=https://nodes.runovahq.com`. Without the profile the stack runs as
  before, and enrollment answers 503. Deploy the app.
- In Runova, on the app's route map, add the domain `nodes.runovahq.com` on the monitoring
  gateway's port (8043) with **WebSockets** on. Behind the Cloudflare Tunnel, Cloudflare serves its
  HTTPS; without the tunnel, turn on the Let's Encrypt certificate there.
- A node: on `/admin/monitoring-nodes` press **Add node**, copy the compose file and the `.env`,
  run `docker compose up -d` on the node's server (or deploy it as an app in Runova).
- A node on the website's own server can skip Cloudflare: join it to the website's Docker network
  and set `NODE_GATEWAY_ADDRESS=ws://monitoring-gateway:8043`. Plain `ws` is only taken from that
  setting, never from the address the website hands out.

## Implementation notes

- **Acks come from the API, not the broker.** The plan had the gateway ack a batch after RabbitMQ's
  publisher confirm. A test with the broker stopped showed a Wolverine publish returns as if sent:
  it keeps the message in memory and retries, so a gateway restart would lose an acked batch. The
  gateway now asks the API with the batch (`InvokeAsync<BatchStored>`, 10 second wait) and acks only
  on its answer; `NodeConnected` is asked the same way, so a refused node is closed at once. A
  request that times out also expires in RabbitMQ, so it never lands late.
- **No internal HTTP endpoint for the deny list.** The gateway asks for `NodeTrust` over the same
  internal queue, so the API has no extra surface for it. Revocations are also pushed at once on the
  fanout exchange.
- **Why the link left gRPC and mutual TLS** (T13). The website runs behind a Cloudflare Tunnel with
  no open port. Cloudflare Tunnel carries gRPC only over private networks, not on a public hostname,
  and Runova's tunnel hands every request to nginx's plain HTTP listener; and wherever TLS ends
  before the gateway, a client certificate can not reach it. So the link became a WebSocket (which
  the tunnel and nginx pass as they are) and the node proves its key on the link itself, the way the
  desktop's core domain already works behind Cloudflare. The Node CA, enrollment and revocation did
  not change. The gateway no longer has a certificate; its port is plain HTTP on loopback.
- **The seal key is its own key.** The node key signs and the seal key only agrees keys, so no key
  is used for two things. A node that loses `seal.key` (but not `node.key`) makes a new one and
  proves it on the next link; the API takes the new one and seals to it from then on.
- **A timed-out receive aborts a .NET WebSocket**, so a node that never answers the challenge
  would not hear why. The gateway races the receive against the timeout instead and sends its close
  frame first. Windows refuses a point off the curve with `PlatformNotSupportedException`, OpenSSL
  with `CryptographicException`; the seal key check takes both.
- **RabbitMQ 4** has no transient shared queues. Each gateway's queue is durable, expires 10 minutes
  after its gateway goes (`x-expires`), and drops a message for a node after a minute
  (`x-message-ttl`). The gateway declares the API's queue too: RabbitMQ confirms a message it can not
  route, so a batch sent before the API ever started would otherwise vanish.
- **Wolverine 6** no longer ships the runtime compiler: `WolverineFx.RuntimeCompilation` compiles
  the handlers at start. The API's handlers take scoped services registered with factories, so the
  API sets `ServiceLocationPolicy.AlwaysAllowed`. A gateway that asks before Wolverine has started
  is left with a route it keeps, so the trust loader waits for the host to start.
- **Grpc.Tools 2.80** only compiles `node.proto` now (no services). The 2.85 packages would not
  download here (the connection kept breaking), so it stays pinned to 2.80.0.
- **Without RabbitMQ** (`RabbitMq__Uri` empty) the API runs without Wolverine: the admin pages and
  enrollment work and no gateway is told anything. The existing 830 API tests run that way; the
  messaging tests start a RabbitMQ container.
- **Monitors come with E55.** `IAssignmentSource`, `IResultIngestor` and `INodeRebalancer` do nothing
  yet: every node gets an empty snapshot and results are dropped. The distribution rule
  (`MonitorDistribution`: weight 1 / interval, 20 percent tolerance, lightest moves first, confirms
  go to another region) is built and tested here for E55 to use.
- **The health core port** (T1) found two problems the TypeScript has too: a body like `a=a=a=...`
  made redaction recurse once per pair (a stack overflow that would kill a node), and one like
  `a.a.a.` took seconds of regex time. The C# masks values nested past 32 levels whole and cuts text
  long past its limit before redacting. Both parsers run the same JSON fixtures
  (`packages/core/src/health/fixtures`).
- **Draining** is a flag next to the status, so a draining node stays online or offline as it is.

## Known limits

- T12 is open: no node ran on another server against runovahq.com yet, and the stack has not run
  with the monitoring profile end to end in Docker (the images build; the link ran in process,
  over plain ws, so Cloudflare's own handling of a long-lived WebSocket is not tested here).
- Cloudflare and nginx see the link's messages (results, heartbeats, monitor URLs) in the clear,
  like any site behind them; only the access keys are sealed. Something in between could also hold
  a node's link after it proved itself and change what passes; that is the trust the website
  already puts in Cloudflare for everything else.
- RabbitMQ has one user (`runova`, no guest) shared by the API and the gateway, not one each with
  narrower rights: RabbitMQ's definitions file takes password hashes only, so that waits for a
  small setup step.
- AC6 is met for "shown offline" and the liveness job; "its monitors move" is the distribution rule
  and its tests until E55 brings monitors to move.
- Wolverine compiles its handlers at start (a few seconds and some memory); pre-generated code
  (`TypeLoadMode.Static`) would avoid it.
