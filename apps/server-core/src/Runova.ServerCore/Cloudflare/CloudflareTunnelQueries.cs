using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Cloudflare;

/// <summary>
/// Whether the Cloudflare Tunnel (E95) is on. While it is, cloudflared hands every request to
/// nginx's plain-HTTP loopback listener and Cloudflare's edge serves HTTPS to visitors, so a site
/// needs no certificate of its own and Let's Encrypt is left alone.
/// </summary>
internal static class CloudflareTunnelQueries
{
    /// <summary>The message shown when Let's Encrypt is asked for while the tunnel is on.</summary>
    public const string LetsEncryptPaused =
        "The Cloudflare Tunnel is on, so Cloudflare serves HTTPS for this site and it needs no Let's Encrypt certificate. Turn the tunnel off under Firewall to use one.";

    public static Task<bool> TunnelOnAsync(this CoreDbContext db, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        return db.CloudflareTunnel.AsNoTracking().AnyAsync(setting => setting.Id == CloudflareTunnelSetting.SingletonId && setting.Enabled, cancellationToken);
    }

    /// <summary>
    /// Whether SSH is closed to everyone behind the tunnel, or a change that closes it waits to be
    /// kept: the core domain is then the only way in.
    /// </summary>
    public static Task<bool> SshClosedAsync(this CoreDbContext db, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        return db.CloudflareTunnel.AsNoTracking().AnyAsync(
            setting => setting.Id == CloudflareTunnelSetting.SingletonId && setting.Enabled
                && (setting.SshMode == TunnelSshMode.Closed || (setting.ChangeKind != null && setting.PendingSshMode == TunnelSshMode.Closed)),
            cancellationToken);
    }
}
