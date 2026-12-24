using Tapper;

namespace Runova.ServerCore.Contracts;

[TranspilationSource]
public enum AlertKind
{
    DiskPressure,
    JobFailed,
    RebootRequired,

    /// <summary>A firewall change was not confirmed in time, so the rules from before it are back.</summary>
    FirewallRolledBack,

    /// <summary>Putting a firewall change's saved rules back failed.</summary>
    FirewallRollbackFailed,

    CertificateRenewalFailed,

    /// <summary>The origin lock could not fetch Cloudflare's ranges or bring the firewall up to date with them (E14).</summary>
    OriginLockRefreshFailed,

    /// <summary>A backup plan's run failed, or not every destination took it (E30). The resource is the plan.</summary>
    BackupFailed,

    /// <summary>A container keeps exiting and being started again (E30). The resource is the container's name.</summary>
    ContainerCrashLoop,

    /// <summary>The Cloudflare Tunnel lost its connection to Cloudflare (E95): the sites and the core domain do not answer.</summary>
    CloudflareTunnelDown,

    /// <summary>The server could not be reached through Cloudflare, so the core opened SSH to everyone as the person asked (E95).</summary>
    TunnelBreakGlassOpened,

    /// <summary>Addresses probing a site for files and admin pages (E110). The resource is <c>site:&lt;id&gt;</c>.</summary>
    WebScan,

    /// <summary>Addresses trying passwords on a site's login pages (E110). The resource is <c>site:&lt;id&gt;</c>.</summary>
    WebBruteForce,

    /// <summary>A site flooded with requests (E110). The resource is <c>site:&lt;id&gt;</c>.</summary>
    WebFlood,

    /// <summary>Injection probes (SQL, XSS, traversal, commands) against a site (E110). The resource is <c>site:&lt;id&gt;</c>.</summary>
    WebInjection,

    /// <summary>Addresses looking for web shells on a site, and missing (T030). The resource is <c>site:&lt;id&gt;</c>.</summary>
    WebShell,

    /// <summary>A web shell path on a site answered 2xx (T030): the site may be compromised. Always Critical. The resource is <c>site:&lt;id&gt;</c>.</summary>
    WebShellAnswered,

    /// <summary>Someone keeps guessing SSH passwords (T031), raised only while sshd accepts passwords. The resource is <c>ssh</c>.</summary>
    SshBruteForce,

    /// <summary>A new script or executable appeared in a website's release files or containers (T032). Always Critical. The resource is <c>site:&lt;id&gt;</c>.</summary>
    FilesChanged,

    /// <summary>
    /// Someone signed in over SSH (T033): a Warning from a place new for that user, a note from a
    /// known place when the owner asked for every sign-in. One alert per sign-in, resolved after a
    /// day; the resource is <c>ssh-sign-in:&lt;id&gt;</c>.
    /// </summary>
    SshSignIn,

    /// <summary>
    /// Addresses asked a site for one of its trap paths (T035), which no real visitor asks for.
    /// Raised on the first request; the resource is <c>site:&lt;id&gt;</c>.
    /// </summary>
    WebTrap,

    /// <summary>
    /// A malware scan found code that looks like a web shell or a backdoor in a website's files
    /// (T036). Always Critical. Raised again only for a file it did not name before, resolved by a
    /// scan that finds none. The resource is <c>site:&lt;id&gt;</c>.
    /// </summary>
    MalwareFound,

    /// <summary>
    /// A place attackers change to stay on a server changed (T037): an SSH key, a user, sudo, cron,
    /// a systemd unit, ld.so.preload, a SUID file or sshd's config. Critical for a new key, user,
    /// sudoer or preloaded library, Warning otherwise. Raised again only for a change it did not
    /// name before, resolved when every change is accepted or undone. The resource is
    /// <c>server-changes</c>.
    /// </summary>
    ServerChanged,

    /// <summary>
    /// A process looked like a web shell in use or a crypto miner (T038): a web runtime starting a
    /// shell, a program in /tmp, a miner's name, a pool connection... Always Critical. One per
    /// container (<c>process:&lt;name&gt;</c>) or <c>process:host</c>, raised again only for new
    /// evidence, resolved when an Admin marks all of it reviewed.
    /// </summary>
    SuspiciousProcess,

    /// <summary>
    /// A shared blocklist (T039) could not be downloaded or read; its last good copy stays in use.
    /// Warning. One per source (<c>blocklist:&lt;source id&gt;</c>), resolved by the next download
    /// that works or by turning the source off.
    /// </summary>
    BlocklistFetchFailed,

    /// <summary>
    /// The firewall for requests (T041) matched requests to a site. Info while it only watches
    /// (Detect only), Warning once it refused one. The resource is <c>site:&lt;id&gt;</c>.
    /// </summary>
    WebFirewall,
}

[TranspilationSource]
public enum AlertSeverity
{
    Info,
    Warning,
    Critical,
}

/// <summary>
/// Something on the server that needs a person. An alert is one condition on one resource; it
/// stays one alert while the condition lasts (its last-seen time and count move on) and resolves
/// by itself when the condition clears. Every change gives it a new revision, higher than any
/// before it on this server, so a client that remembers the highest one it saw misses nothing.
/// </summary>
[TranspilationSource]
public sealed record AlertInfo(
    long Id,
    long Revision,
    AlertKind Kind,
    AlertSeverity Severity,
    string Resource,
    string Message,
    long FirstSeenAtUnixMs,
    long LastSeenAtUnixMs,
    int Occurrences,
    long? AcknowledgedAtUnixMs = null,
    string? AcknowledgedBy = null,
    long? ResolvedAtUnixMs = null);

/// <summary>Open alerts by default, newest change first.</summary>
[TranspilationSource]
public sealed record AlertQuery(bool IncludeResolved = false, int? Limit = null);

/// <summary>
/// Alerts as they change. Without a revision the stream starts with every open alert; with one it
/// starts with everything that changed after it. If the stream ends on its own (a client too slow
/// to keep up), subscribe again with the highest revision received.
/// </summary>
[TranspilationSource]
public sealed record AlertStreamRequest(long? AfterRevision = null);
