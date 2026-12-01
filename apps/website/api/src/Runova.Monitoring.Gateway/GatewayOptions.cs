namespace Runova.Monitoring.Gateway;

/// <summary>The gateway's settings, from <c>Gateway__*</c>.</summary>
public sealed class GatewayOptions
{
    /// <summary>Who this gateway is in node rows and logs. Defaults to the host name and a random suffix.</summary>
    public string? Id { get; set; }

    /// <summary>
    /// The plain HTTP port nodes open their WebSocket on, at <c>/link</c>. Published on loopback only:
    /// nginx (and Cloudflare in front of it) ends TLS, and a node proves who it is on the link itself.
    /// </summary>
    public int NodePort { get; set; } = 8043;

    /// <summary>A plain HTTP port for <c>/healthz</c>, reachable only on the internal network.</summary>
    public int HealthPort { get; set; } = 8080;

    /// <summary>
    /// Who may say where a node connects from in <c>X-Forwarded-For</c>: CIDR ranges or addresses,
    /// separated by commas, besides loopback. The address goes into the node's allowlist check.
    /// </summary>
    public string KnownProxies { get; set; } = "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16";

    /// <summary>The most results one batch may carry.</summary>
    public int MaxBatchResults { get; set; } = 500;

    /// <summary>How long a node has to answer the challenge after it connects.</summary>
    public TimeSpan HelloTimeout { get; set; } = TimeSpan.FromSeconds(10);

    /// <summary>How often the trust list is fetched again, besides the revocations pushed at once.</summary>
    public TimeSpan TrustRefresh { get; set; } = TimeSpan.FromMinutes(5);
}
