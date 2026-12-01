using System.Net;
using Microsoft.AspNetCore.Connections.Features;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.Server.Kestrel.Core;
using Microsoft.Extensions.Options;
using OpenTelemetry;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Runova.Monitoring.Contracts;
using Wolverine;
using Wolverine.RabbitMQ;

namespace Runova.Monitoring.Gateway;

/// <summary>Builds the gateway, so the tests start the same app on their own ports.</summary>
public static class GatewayApp
{
    public const string RabbitMqUriKey = "RabbitMq:Uri";

    /// <summary>Marks a connection that came in on the node port, so <c>/link</c> answers there only.</summary>
    private const string NodePortItem = "runova-node-port";

    public static WebApplication Build(string[] args, Action<WebApplicationBuilder>? configure = null)
    {
        var builder = WebApplication.CreateSlimBuilder(args);
        var services = builder.Services;
        services.AddOptions<GatewayOptions>().BindConfiguration("Gateway");
        var gatewayId = builder.Configuration["Gateway:Id"] is { Length: > 0 } id
            ? id
            : $"{Environment.MachineName.ToLowerInvariant()}-{Guid.NewGuid().ToString("N")[..6]}";
        services.AddSingleton(new GatewayIdentity(gatewayId));
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<GatewayTrust>();
        services.AddSingleton<NodeSessions>();
        services.AddSingleton<NodeLink>();
        services.AddHostedService<TrustLoader>();
        services.AddOptions<ForwardedHeadersOptions>().Configure<IOptions<GatewayOptions>>((forwarded, gateway) =>
            KnownProxies(forwarded, gateway.Value.KnownProxies));

        AddTelemetry(builder);
        AddWolverine(builder, gatewayId);
        configure?.Invoke(builder);

        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            var options = kestrel.ApplicationServices.GetRequiredService<IOptions<GatewayOptions>>().Value;
            kestrel.AddServerHeader = false;
            kestrel.Limits.MaxRequestBodySize = 1024 * 1024;
            kestrel.Limits.MaxRequestHeadersTotalSize = 16 * 1024;

            // WebSockets ride on HTTP/1.1, which is what nginx and Cloudflare pass on.
            kestrel.Listen(IPAddress.IPv6Any, options.NodePort, listen =>
            {
                listen.Protocols = HttpProtocols.Http1;
                listen.Use(next => connection =>
                {
                    connection.Items[NodePortItem] = true;
                    return next(connection);
                });
            });
            kestrel.Listen(IPAddress.IPv6Any, options.HealthPort, listen => listen.Protocols = HttpProtocols.Http1);
        });

        var app = builder.Build();
        app.UseForwardedHeaders();
        app.UseWebSockets();
        // The link only on the node port, /healthz only on the internal health port.
        app.Map(LinkFrames.Path, (HttpContext http, NodeLink link) =>
            OnNodePort(http) ? link.HandleAsync(http) : NotFound(http));
        app.MapGet("/healthz", (HttpContext http, GatewayTrust trust, NodeSessions sessions) =>
            OnNodePort(http)
                ? Results.NotFound()
                : trust.Ready
                    ? Results.Ok(new { status = "ready", nodes = sessions.Count })
                    : Results.Json(new { status = "loading" }, statusCode: StatusCodes.Status503ServiceUnavailable));
        return app;
    }

    private static bool OnNodePort(HttpContext http) =>
        http.Features.Get<IConnectionItemsFeature>()?.Items.ContainsKey(NodePortItem) == true;

    private static Task NotFound(HttpContext http)
    {
        http.Response.StatusCode = StatusCodes.Status404NotFound;
        return Task.CompletedTask;
    }

    /// <summary>The proxies trusted for X-Forwarded-For, besides loopback (CIDR ranges or addresses).</summary>
    private static void KnownProxies(ForwardedHeadersOptions options, string? configured)
    {
        options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
        foreach (var entry in (configured ?? "").Split([',', ';', ' '], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (entry.Contains('/', StringComparison.Ordinal) && System.Net.IPNetwork.TryParse(entry, out var network))
            {
                options.KnownIPNetworks.Add(network);
            }
            else if (IPAddress.TryParse(entry, out var address))
            {
                options.KnownProxies.Add(address);
            }
            else
            {
                throw new InvalidOperationException($"Gateway:KnownProxies has \"{entry}\", which is not an address or a CIDR range.");
            }
        }
    }

    private static void AddWolverine(WebApplicationBuilder builder, string gatewayId)
    {
        var rabbit = builder.Configuration[RabbitMqUriKey];
        if (string.IsNullOrWhiteSpace(rabbit))
        {
            // Tests give their own link; a real gateway has nothing to do without the broker.
            if (builder.Environment.IsProduction())
            {
                throw new InvalidOperationException("Set RabbitMq__Uri to the internal RabbitMQ.");
            }

            return;
        }

        builder.Services.AddSingleton<IApiLink, WolverineApiLink>();
        builder.Host.UseWolverine(options =>
        {
            options.ServiceName = "runova-monitoring-gateway";
            options.ApplicationAssembly = typeof(GatewayApp).Assembly;
            options.Discovery.DisableConventionalDiscovery().IncludeType(typeof(GatewayInboundHandler));

            // Each gateway has its own queue on the API's fanout exchange. RabbitMQ 4 has no transient
            // shared queues, so it is durable but goes away 10 minutes after its gateway does, and a
            // message for a node older than a minute is dropped: the node has a new snapshot by then.
            var queue = $"{MonitoringQueues.ToGateways}-{gatewayId}";
            var transport = options.UseRabbitMq(new Uri(rabbit)).AutoProvision();
            transport.DeclareExchange(MonitoringQueues.ToGateways, exchange =>
            {
                exchange.ExchangeType = ExchangeType.Fanout;
                exchange.IsDurable = true;
            });
            transport.BindExchange(MonitoringQueues.ToGateways, ExchangeType.Fanout).ToQueue(queue);
            // The API's queue is declared here too: RabbitMQ confirms a message it can not route,
            // so a batch sent before the API ever started would be acked and lost.
            transport.DeclareQueue(MonitoringQueues.ToApi);
            options.ListenToRabbitQueue(queue, q =>
            {
                q.IsDurable = true;
                q.AutoDelete = false;
                q.Arguments["x-expires"] = 600_000;
                q.Arguments["x-message-ttl"] = 60_000;
            });

            // Inline: sent at once, never held in a local queue on this stateless gateway.
            options.PublishMessage<NodeConnected>().ToRabbitQueue(MonitoringQueues.ToApi).SendInline();
            options.PublishMessage<NodeHeartbeat>().ToRabbitQueue(MonitoringQueues.ToApi).SendInline();
            options.PublishMessage<NodeDisconnected>().ToRabbitQueue(MonitoringQueues.ToApi).SendInline();
            options.PublishMessage<CheckResultBatch>().ToRabbitQueue(MonitoringQueues.ToApi).SendInline();
            options.PublishMessage<RenewNodeCertificate>().ToRabbitQueue(MonitoringQueues.ToApi).SendInline();
            options.PublishMessage<GetNodeTrust>().ToRabbitQueue(MonitoringQueues.ToApi).SendInline();
        });
    }

    private static void AddTelemetry(WebApplicationBuilder builder)
    {
        builder.WebHost.UseSentry(options =>
        {
            options.Dsn ??= string.Empty;
            options.SendDefaultPii = false;
            options.MaxRequestBodySize = Sentry.Extensibility.RequestSize.None;
            options.UseOtlp();
        });

        var name = builder.Configuration["OTEL_SERVICE_NAME"] is { Length: > 0 } configured ? configured : "runova-monitoring-gateway";
        var telemetry = builder.Services.AddOpenTelemetry()
            .ConfigureResource(resource => resource.AddService(name))
            .WithTracing(tracing => tracing
                .AddAspNetCoreInstrumentation()
                .AddSource("Wolverine"));
        if (!string.IsNullOrWhiteSpace(builder.Configuration["OTEL_EXPORTER_OTLP_ENDPOINT"]))
        {
            telemetry.UseOtlpExporter();
        }
    }
}
