using Runova.Mail.Cloudflare;

namespace Runova.Mail.Data;

/// <summary>The server's own address and the tunnel behind it. At most one row.</summary>
internal sealed class CloudflareSetup
{
    public const int OnlyId = 1;

    public int Id { get; set; } = OnlyId;

    /// <summary>In the names of what this server makes, so two servers can share an account.</summary>
    public string Tag { get; set; } = string.Empty;

    /// <summary>Such as mail.example.com, or null while the server has no address.</summary>
    public string? Hostname { get; set; }

    public string? ZoneId { get; set; }

    public string? AccountId { get; set; }

    public string? TunnelId { get; set; }

    /// <summary>The records that gave way to the address, to put back when it goes.</summary>
    public IReadOnlyList<CloudflareRecord> Replaced { get; set; } = [];
}

/// <summary>The Worker as it is in one Cloudflare account.</summary>
internal sealed class CloudflareWorkerCopy
{
    public string AccountId { get; set; } = string.Empty;

    /// <summary>A hash of its code, its address and its secret. Another one means it has to go up again.</summary>
    public string Fingerprint { get; set; } = string.Empty;
}

/// <summary>How a zone was before its domain was added, to leave it like that when the domain goes.</summary>
/// <param name="Mx">Those of others. Cloudflare's own are <paramref name="HadRoutingMx"/>.</param>
internal sealed record DomainBefore(
    bool RoutingOn,
    IReadOnlyList<CloudflareRecord> Mx,
    IReadOnlyList<string> Spf,
    RoutingRule CatchAll,
    IReadOnlyList<RoutingRule> Rules,
    bool HadRoutingMx = false);
