namespace Runova.Mail.Cloudflare;

/// <summary>
/// A right the token needs, as Cloudflare's token page names it. <paramref name="Can"/> finishes "the
/// token may not ...", and <paramref name="Group"/> is its name in the API, for a token that is made
/// by another program.
/// </summary>
internal sealed record CloudflareRight(string Id, string Label, string Can, string Group);

/// <summary>Everything the token is used for, and nothing beyond it. The panel lists them.</summary>
internal static class CloudflareRights
{
    public static readonly CloudflareRight Zones = new("zones", "Zone > Zone > Read", "see your domains", "Zone Read");
    public static readonly CloudflareRight Dns = new("dns", "Zone > DNS > Edit", "change DNS records", "DNS Write");
    public static readonly CloudflareRight Routing = new("routing", "Zone > Email Routing Rules > Edit", "change where mail goes", "Email Routing Rules Write");
    public static readonly CloudflareRight Settings = new("settings", "Zone > Zone Settings > Edit", "turn Email Routing on", "Zone Settings Write");
    public static readonly CloudflareRight Workers = new("workers", "Account > Workers Scripts > Edit", "add the Worker that passes mail on", "Workers Scripts Write");
    public static readonly CloudflareRight Tunnel = new("tunnel", "Account > Cloudflare Tunnel > Edit", "make a tunnel to this server", "Cloudflare Tunnel Write");

    public static readonly IReadOnlyList<CloudflareRight> All = [Zones, Dns, Routing, Settings, Workers, Tunnel];
}
