using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Notifications;

/// <summary>What changed about an alert that is worth a message.</summary>
internal enum TelegramChange
{
    Opened,
    Worse,
    Resolved,
}

/// <summary>
/// The words of a message: how bad, which server, what kind of problem, then the alert's own message.
/// The titles say the same as the app's notifications (desktop <c>watcher.ts</c>), without the server,
/// which leads every message instead.
/// </summary>
internal static class TelegramMessages
{
    /// <summary>The longest text Telegram takes in one message.</summary>
    public const int MaxLength = 4096;

    public static string Title(AlertKind kind, AlertSeverity severity) => kind switch
    {
        AlertKind.DiskPressure => severity == AlertSeverity.Critical ? "A disk is nearly full" : "A disk is filling up",
        AlertKind.JobFailed => "A job failed",
        AlertKind.RebootRequired => "The server needs a reboot",
        AlertKind.FirewallRolledBack => "A firewall change was rolled back",
        AlertKind.FirewallRollbackFailed => "A firewall change could not be rolled back",
        AlertKind.CertificateRenewalFailed => "A certificate did not renew",
        AlertKind.OriginLockRefreshFailed => "The Cloudflare lock could not be refreshed",
        AlertKind.BackupFailed => "A backup failed",
        AlertKind.ContainerCrashLoop => "A container keeps restarting",
        AlertKind.CloudflareTunnelDown => "The Cloudflare Tunnel is down",
        AlertKind.TunnelBreakGlassOpened => "SSH was opened because the tunnel is down",
        AlertKind.WebScan => "A website is being scanned",
        AlertKind.WebBruteForce => "Someone is trying passwords on a website",
        AlertKind.WebFlood => "A website is flooded with requests",
        AlertKind.WebInjection => "A website is getting injection attacks",
        AlertKind.WebShell => "Someone is looking for web shells on a website",
        AlertKind.WebShellAnswered => "A web shell may be installed on a website",
        AlertKind.SshBruteForce => "Someone is guessing SSH passwords",
        AlertKind.FilesChanged => "Files changed on a website",
        AlertKind.SshSignIn => severity == AlertSeverity.Info ? "SSH sign-in" : "SSH sign-in from a new place",
        AlertKind.WebTrap => "Someone asked a website for a trap path",
        AlertKind.WebFirewall => "The firewall for requests caught something",
        AlertKind.MalwareFound => "Malware found on a website",
        AlertKind.ServerChanged => "Something changed on your server",
        AlertKind.SuspiciousProcess => "Suspicious process on your server",
        AlertKind.BlocklistFetchFailed => "A blocklist could not be updated",
        _ => "Something needs a look",
    };

    public static string Compose(AlertInfo alert, string serverName, TelegramChange change)
    {
        ArgumentNullException.ThrowIfNull(alert);
        var title = Title(alert.Kind, alert.Severity);
        var text = change switch
        {
            TelegramChange.Resolved => $"✅ Resolved on {serverName}: {title}\nIt was: {alert.Message}",
            TelegramChange.Worse => $"{Mark(alert.Severity)} Now {Level(alert.Severity).ToLowerInvariant()} on {serverName}: {title}\n{alert.Message}",
            _ => $"{Mark(alert.Severity)} {Level(alert.Severity)} on {serverName}: {title}\n{alert.Message}",
        };
        return Clip(text);
    }

    public static string Test(string serverName, string requestedBy) =>
        $"✅ Runova test from {serverName}, sent by {requestedBy}. Alerts from this server will arrive in this chat.";

    private static string Mark(AlertSeverity severity) => severity switch
    {
        AlertSeverity.Critical => "🔴",
        AlertSeverity.Warning => "🟠",
        _ => "🔵",
    };

    private static string Level(AlertSeverity severity) => severity switch
    {
        AlertSeverity.Critical => "Critical",
        AlertSeverity.Warning => "Warning",
        _ => "Note",
    };

    private static string Clip(string text) =>
        text.Length <= MaxLength ? text : text[..(MaxLength - 1)] + "…";
}
