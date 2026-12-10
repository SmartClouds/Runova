using System.Globalization;
using System.Text;

namespace Runova.ServerCore.Nginx;

/// <summary>A rendered release: the files that go into one numbered release directory.</summary>
/// <param name="Directory">Where the files belong on the server; they include each other by this path.</param>
internal sealed record NginxRelease(int Number, string Directory, IReadOnlyList<NginxReleaseFile> Files);

/// <param name="Path">Relative to the release directory, with forward slashes.</param>
/// <param name="SiteId">For a snippet file, the site it belongs to, so nginx's errors can be mapped back to it.</param>
/// <param name="Snippet">For a snippet file, which of the site's snippets it holds. Its lines are the snippet's lines.</param>
/// <param name="Private">Written root-only (0600): nginx's master reads it as root. The core domain's site holds a secret.</param>
internal sealed record NginxReleaseFile(string Path, string Content, string? SiteId = null, NginxSnippetContext? Snippet = null, bool Private = false);

/// <summary>
/// Renders the typed model into the files of one release. Output is deterministic (the same model
/// gives the same bytes) and built only from validated, canonical values; nothing a user typed is
/// copied into the configuration except through the checks in <see cref="NginxValidator"/>.
/// </summary>
/// <remarks>
/// Only uniquely named zones, one map and server blocks are rendered at the http level. Anything
/// else there (gzip, ssl_*) could clash with directives already in an adopted nginx.conf, so those
/// go inside our own server blocks.
/// </remarks>
internal static class NginxRenderer
{
    public const string HttpFile = "http.conf";
    public const string StreamFile = "stream.conf";

    /// <summary>The map that asks upstreams to switch protocols for WebSocket requests.</summary>
    public static string ConnectionUpgradeVariable(NginxLayout layout) => "$" + layout.NamePrefix + "_connection_upgrade";

    private const string Header = "# Managed by Runova. Each apply writes a new release, so change this in the app instead.";

    /// <summary>Mozilla's intermediate profile without the DHE suites, which would need dhparams.</summary>
    private const string Ciphers =
        "ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-ECDSA-AES256-GCM-SHA384:"
        + "ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-CHACHA20-POLY1305:ECDHE-RSA-CHACHA20-POLY1305";

    private const string GzipTypes =
        "text/plain text/css text/xml text/javascript application/javascript application/json "
        + "application/xml application/rss+xml application/atom+xml image/svg+xml";

    /// <summary>Validates the configuration and renders the release, or throws with every problem found.</summary>
    public static NginxRelease Render(NginxConfiguration configuration, NginxLayout layout, UpstreamPolicy upstreams, int release)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        ArgumentNullException.ThrowIfNull(layout);
        ArgumentNullException.ThrowIfNull(upstreams);
        ArgumentOutOfRangeException.ThrowIfNegative(release);

        var problems = NginxValidator.Validate(configuration, layout, upstreams);
        if (problems.Count > 0)
        {
            throw new NginxConfigurationException(problems);
        }

        var directory = layout.ReleaseDirectory(release);
        var files = new List<NginxReleaseFile> { new(HttpFile, RenderHttp(configuration, layout, directory)) };
        foreach (var site in configuration.Sites)
        {
            if (site.Upstream is NginxCoreUpstream core)
            {
                files.Add(new NginxReleaseFile(SitePath(site), RenderCoreSite(site, core, layout, directory, configuration), site.Id, Private: true));
                continue;
            }

            files.Add(new NginxReleaseFile(SitePath(site), RenderSite(site, layout, upstreams, directory, configuration.OriginLock, configuration.Tunnel)));

            if (site.BasicAuth is { } auth)
            {
                files.Add(new NginxReleaseFile(PasswordFilePath(site), string.Concat(auth.Users.Select(u => $"{u.Name}:{u.PasswordHash}\n"))));
            }

            if (!string.IsNullOrWhiteSpace(site.ServerSnippet))
            {
                files.Add(new NginxReleaseFile(SnippetPath(site, NginxSnippetContext.Server), SnippetText(site.ServerSnippet), site.Id, NginxSnippetContext.Server));
            }

            if (!string.IsNullOrWhiteSpace(site.LocationSnippet))
            {
                files.Add(new NginxReleaseFile(SnippetPath(site, NginxSnippetContext.Location), SnippetText(site.LocationSnippet), site.Id, NginxSnippetContext.Location));
            }

            if (site.Firewall is { On: true } firewall)
            {
                files.Add(new NginxReleaseFile(FirewallPath(site), RenderFirewall(site.Id, firewall)));
            }
        }

        files.Add(new NginxReleaseFile(StreamFile, RenderStreams(configuration, layout, upstreams)));
        if (configuration.Tunnel is not null)
        {
            files.Add(new NginxReleaseFile(NginxCloudflare.TunnelRealIpFile, RenderTunnelRealIp()));
        }

        if (configuration.OriginLock is { } originLock)
        {
            files.Add(new NginxReleaseFile(NginxCloudflare.RealIpFile, RenderRealIp(originLock)));
            if (originLock.AuthenticatedOriginPulls)
            {
                files.Add(new NginxReleaseFile(NginxCloudflare.OriginPullCaFile, NginxCloudflare.OriginPullCa));
            }
        }

        return new NginxRelease(release, directory, files);
    }

    public static string SnippetPath(NginxSite site, NginxSnippetContext context)
    {
        ArgumentNullException.ThrowIfNull(site);
        return $"snippets/{site.Id}.{(context == NginxSnippetContext.Server ? "server" : "location")}.conf";
    }

    private static string SitePath(NginxSite site) => $"sites/{site.Id}.conf";

    private static string PasswordFilePath(NginxSite site) => $"auth/{site.Id}.htpasswd";

    /// <summary>A firewall site's own ModSecurity rules in the release (T041).</summary>
    public static string FirewallPath(NginxSite site)
    {
        ArgumentNullException.ThrowIfNull(site);
        return $"waf/{site.Id}.conf";
    }

    /// <summary>The first id of a site's own firewall rules; the Core Rule Set never uses 1000 to 1999.</summary>
    public const int FirewallFirstRuleId = 1000;

    /// <summary>
    /// The mode, the paranoia level and the exclusions, as phase 1 rules so they act before the
    /// Core Rule Set decides (its blocking evaluation runs in phase 2). Rule ids and paths were
    /// checked by the validator, so none of them needs quoting.
    /// </summary>
    private static string RenderFirewall(string siteId, NginxSiteFirewall firewall)
    {
        var paranoia = Number(firewall.Paranoia);
        var lines = new List<string>
        {
            Header,
            $"# Firewall for requests of site {siteId}: {(firewall.Mode == NginxFirewallMode.Block ? "Block" : "Detect only")}, paranoia level {paranoia}.",
            firewall.Mode == NginxFirewallMode.Block ? "SecRuleEngine On" : "SecRuleEngine DetectionOnly",
            $"SecAction \"id:{Number(FirewallFirstRuleId)},phase:1,pass,nolog,t:none,setvar:tx.blocking_paranoia_level={paranoia},setvar:tx.detection_paranoia_level={paranoia}\"",
        };

        var id = FirewallFirstRuleId;
        foreach (var exclusion in firewall.Exclusions)
        {
            id++;
            var actions = $"id:{Number(id)},phase:1,pass,nolog,t:none,";
            lines.Add(string.Empty);
            switch (exclusion)
            {
                case { RuleId: { } rule, Path: null }:
                    lines.Add($"# Rule {Number(rule)} does not check this site.");
                    lines.Add($"SecAction \"{actions}ctl:ruleRemoveById={Number(rule)}\"");
                    break;
                case { RuleId: { } rule, Path: { } path }:
                    lines.Add($"# Rule {Number(rule)} does not check requests under {path}.");
                    lines.Add($"SecRule REQUEST_FILENAME \"@beginsWith {path}\" \"{actions}ctl:ruleRemoveById={Number(rule)}\"");
                    break;
                case { RuleId: null, Path: { } path }:
                    lines.Add($"# Nothing under {path} is checked.");
                    lines.Add($"SecRule REQUEST_FILENAME \"@beginsWith {path}\" \"{actions}ctl:ruleEngine=Off\"");
                    break;
                default:
                    throw new InvalidOperationException("An empty firewall exclusion passed validation.");
            }
        }

        return string.Concat(lines.Select(line => line + "\n"));
    }

    private static bool FirewallOn(NginxSite site) => site.Firewall is { On: true };

    private static string SnippetText(string snippet)
    {
        var text = NginxSnippet.Normalize(snippet);
        return text.EndsWith('\n') ? text : text + "\n";
    }

    /// <summary>1 for an address blocked under Traffic (E110), from a geo map that reads <see cref="NginxLayout.BlockListFile"/>.</summary>
    public static string BlockedVariable(NginxLayout layout) => "$" + layout.NamePrefix + "_blocked";

    private static string RenderHttp(NginxConfiguration configuration, NginxLayout layout, string directory)
    {
        var writer = new ConfigWriter();
        writer.Section(Header);
        writer.Section(
            "# Every site's access log: nginx's combined fields, then what traffic statistics read (E109).",
            $"log_format {Traffic.TrafficLogFormat.Name(layout)} '{Traffic.TrafficLogFormat.Combined} '",
            $"    '{Traffic.TrafficLogFormat.Extra}';");
        writer.Open("geo " + BlockedVariable(layout), "# Addresses blocked under Traffic (E110), then the shared blocklists (T039). Both files are outside the releases, so neither needs an apply.");
        writer.Section("default 0;", $"include {layout.BlockListFile};", $"include {layout.ListsFile};");
        writer.Close();
        if (configuration.Sites.Any(FirewallOn))
        {
            writer.Section(
                "# The firewall for requests (T041): the Core Rule Set, loaded once with the engine off; each site that uses it turns it on.",
                "modsecurity off;",
                $"modsecurity_rules_file {layout.FirewallRulesFile};");
        }

        writer.Section(
            "# WebSocket requests ask the upstream to switch protocols; other requests close as usual.",
            $"map $http_upgrade {ConnectionUpgradeVariable(layout)} {{",
            "    default upgrade;",
            "    \"\" close;",
            "}");

        writer.Open(
            "server",
            "# Requests for names no site claims get no answer at all, and TLS handshakes for them",
            "# are refused before any certificate is shown.");
        writer.Section(Listen(layout, "80 default_server").Concat(Listen(layout, "443 ssl default_server")).Concat(
        [
            "server_name _;",
            "ssl_reject_handshake on;",
            "return 444;",
        ]));
        writer.Close();

        if (configuration.Tunnel is { } tunnel)
        {
            writer.Section(
                "# Through the Cloudflare Tunnel the visitor's scheme comes in X-Forwarded-Proto; cloudflared always sets it.",
                $"map $http_x_forwarded_proto {TunnelSchemeVariable(layout)} {{",
                "    default https;",
                "    http http;",
                "}",
                string.Empty,
                $"map $http_x_forwarded_proto {TunnelPortVariable(layout)} {{",
                "    default 443;",
                "    http 80;",
                "}");
            writer.Open("server", "# The tunnel's listener: names no site claims get no answer.");
            writer.Section($"listen {TunnelListen(tunnel)} default_server;", "server_name _;", "return 444;");
            writer.Close();
        }

        writer.Section(configuration.Sites.Select(site => $"include {directory}/{SitePath(site)};"));
        return writer.ToString();
    }

    /// <summary>
    /// The visitor's address from CF-Connecting-IP on the tunnel's listener. Only cloudflared on this
    /// machine reaches that listener, so loopback is the one peer trusted to name it.
    /// </summary>
    private static string RenderTunnelRealIp()
    {
        var writer = new ConfigWriter();
        writer.Section(Header);
        writer.Section(
            "# cloudflared on this machine: only it reaches the tunnel's listener.",
            "set_real_ip_from 127.0.0.0/8;",
            "real_ip_header CF-Connecting-IP;");
        return writer.ToString();
    }

    private static string TunnelSchemeVariable(NginxLayout layout) => "$" + layout.NamePrefix + "_tunnel_scheme";

    /// <summary>The port the visitor used at Cloudflare's edge, not the listener's own.</summary>
    private static string TunnelPortVariable(NginxLayout layout) => "$" + layout.NamePrefix + "_tunnel_port";

    private static string TunnelListen(NginxTunnel tunnel) => $"{NginxTunnel.Address}:{Number(tunnel.Port)}";

    /// <summary>
    /// The site as cloudflared reaches it: plain HTTP on loopback (Cloudflare ended TLS at its edge
    /// and the tunnel itself is encrypted), the visitor's address and scheme from Cloudflare's
    /// headers, and visitors who came over plain HTTP sent to HTTPS when the site asks for that.
    /// Cloudflare's edge holds the certificate visitors see, so neither the redirect nor HSTS waits
    /// for one here. Let's Encrypt is paused while the tunnel is on, but the challenge prefix still
    /// stays on the (empty) webroot: an email gate lets that prefix past Cloudflare Access, so it
    /// must never reach the app.
    /// </summary>
    private static void WriteTunnelSite(ConfigWriter writer, NginxSite site, NginxLayout layout, UpstreamPolicy upstreams, string directory, NginxTunnel tunnel, string domains)
    {
        writer.Open("server", "# Through the Cloudflare Tunnel: only cloudflared on this machine reaches this listener.");
        writer.Section(new[] { $"listen {TunnelListen(tunnel)};", $"server_name {domains};", "server_tokens off;", $"root {layout.SiteFolder(site.Id)};" }.Concat(Logs(site, layout)));
        writer.Section($"include {directory}/{NginxCloudflare.TunnelRealIpFile};");
        WriteBlocked(writer, layout);
        WriteAcmeLocation(writer, layout, FirewallOn(site));
        if (site.RedirectToHttps && site.Upstream is not NginxRedirectUpstream)
        {
            writer.Open($"if ({TunnelSchemeVariable(layout)} = \"http\")");
            writer.Section("return 301 https://$host$request_uri;");
            writer.Close();
        }

        WriteServerBody(writer, site, layout, upstreams, directory, overTls: true, scheme: TunnelSchemeVariable(layout), port: TunnelPortVariable(layout));
        writer.Close();
    }

    /// <summary>
    /// The visitor's address from CF-Connecting-IP, trusted only on requests from Cloudflare's
    /// networks. Included in every site's server blocks, never at the http level (see the remarks).
    /// </summary>
    private static string RenderRealIp(NginxOriginLock originLock)
    {
        var writer = new ConfigWriter();
        writer.Section(Header);
        writer.Section(
            ["# Cloudflare's networks: only requests from them may name the visitor's address.",
            .. originLock.CloudflareNetworks.Select(network => $"set_real_ip_from {Network(network)};"),
            "real_ip_header CF-Connecting-IP;"]);
        return writer.ToString();
    }

    private static string RenderSite(NginxSite site, NginxLayout layout, UpstreamPolicy upstreams, string directory, NginxOriginLock? originLock, NginxTunnel? tunnel)
    {
        var domains = string.Join(' ', site.Domains.Select(d => d.ToLowerInvariant()));
        var writer = new ConfigWriter();
        writer.Section($"# Site {site.Id}: {domains}");

        var zones = new List<string>();
        var sendsOn = site.Upstream is NginxRedirectUpstream;
        if (site.ProxyCache is { } cache && !sendsOn)
        {
            var inactive = Math.Max(cache.TtlSeconds, 3600);
            zones.Add(
                $"proxy_cache_path {layout.CacheDirectory(site.Id)} levels=1:2 keys_zone={CacheZone(site, layout)}:10m "
                + $"max_size={Number(cache.MaxSizeMegabytes)}m inactive={Number(inactive)}s use_temp_path=off;");
        }

        if (site.RateLimit is { } rate)
        {
            var unit = rate.Per == NginxRatePeriod.Second ? "s" : "m";
            zones.Add($"limit_req_zone $binary_remote_addr zone={RateZone(site, layout)}:10m rate={Number(rate.Requests)}r/{unit};");
        }

        writer.Section(zones);

        var tls = site.Certificate is not null;

        // A redirect site sends plain HTTP straight to its destination, not to HTTPS first.
        var redirect = tls && site.RedirectToHttps && !sendsOn;

        writer.Open(
            "server",
            redirect ? ["# Plain HTTP answers ACME challenges and sends everything else to HTTPS."]
            : site.Upstream is NginxRedirectUpstream sendTo ? [$"# Answers ACME challenges and sends every other visitor on to {sendTo.Url}."]
            : []);
        writer.Section(Listen(layout, "80").Concat(
        [
            $"server_name {domains};",
            "server_tokens off;",
        ]).Concat(redirect ? [] : [$"root {layout.SiteFolder(site.Id)};"]).Concat(Logs(site, layout)));
        if (originLock is not null)
        {
            writer.Section($"include {directory}/{NginxCloudflare.RealIpFile};");
        }

        WriteBlocked(writer, layout);
        WriteAcmeLocation(writer, layout, FirewallOn(site) && !redirect);
        if (redirect)
        {
            writer.Open("location /");
            writer.Section("return 301 https://$host$request_uri;");
            writer.Close();
        }
        else
        {
            WriteServerBody(writer, site, layout, upstreams, directory, overTls: false);
        }

        writer.Close();

        if (site.Certificate is { } certificate)
        {
            writer.Open("server");
            writer.Section(Listen(layout, "443 ssl").Concat(site.Http2 ? ["http2 on;"] : []).Concat(
            [
                $"server_name {domains};",
                "server_tokens off;",
                $"root {layout.SiteFolder(site.Id)};",
            ]).Concat(Logs(site, layout)));
            WriteTls(writer, site, certificate, layout, directory, originLock);
            WriteBlocked(writer, layout);
            // Cloudflare in Full mode brings a challenge request (and anything else an email gate
            // lets through under the prefix) here, so it is kept to the webroot over HTTPS too.
            WriteAcmeLocation(writer, layout, FirewallOn(site));
            WriteServerBody(writer, site, layout, upstreams, directory, overTls: true);
            writer.Close();
        }

        if (tunnel is not null)
        {
            WriteTunnelSite(writer, site, layout, upstreams, directory, tunnel, domains);
        }

        if (site.RedirectDomains.Count > 0)
        {
            WriteRedirectedNames(writer, site, layout, directory, originLock, tunnel);
        }

        return writer.ToString();
    }

    private static void WriteTls(ConfigWriter writer, NginxSite site, NginxCertificate certificate, NginxLayout layout, string directory, NginxOriginLock? originLock)
    {
        writer.Section(
        [
            $"ssl_certificate {certificate.CertificatePath};",
            $"ssl_certificate_key {certificate.KeyPath};",
            "ssl_protocols TLSv1.2 TLSv1.3;",
            $"ssl_ciphers {Ciphers};",
            $"ssl_session_cache shared:{layout.NamePrefix}_tls:10m;",
            "ssl_session_timeout 1d;",
            "ssl_session_tickets off;",
            .. site.OcspStapling ? (string[])["ssl_stapling on;", "ssl_stapling_verify on;"] : ["ssl_stapling off;"],
        ]);
        if (originLock is not null)
        {
            writer.Section($"include {directory}/{NginxCloudflare.RealIpFile};");
        }

        if (originLock is { AuthenticatedOriginPulls: true })
        {
            writer.Section(
                "# Authenticated Origin Pulls: HTTPS only for Cloudflare's client certificate.",
                $"ssl_client_certificate {directory}/{NginxCloudflare.OriginPullCaFile};",
                "ssl_verify_client on;");
        }
    }

    /// <summary>
    /// The names that send visitors on to the site's first domain, keeping the path: over HTTPS
    /// once the site has a certificate (which covers these names too), with the site's HSTS so a
    /// browser remembers to use HTTPS for them as well. ACME challenges are answered over HTTP,
    /// so the names can be validated for that certificate. Through the Cloudflare Tunnel they go
    /// on over HTTPS whenever the site forces it, since Cloudflare's edge serves HTTPS for them.
    /// </summary>
    private static void WriteRedirectedNames(ConfigWriter writer, NginxSite site, NginxLayout layout, string directory, NginxOriginLock? originLock, NginxTunnel? tunnel)
    {
        var names = string.Join(' ', site.RedirectDomains.Select(d => d.ToLowerInvariant()));
        var primary = site.Domains[0].ToLowerInvariant();
        var scheme = site.Certificate is null ? "http" : "https";

        writer.Open("server", $"# Names that send visitors on to {primary}, keeping the path.");
        writer.Section(Listen(layout, "80").Concat([$"server_name {names};", "server_tokens off;"]).Concat(Logs(site, layout)));
        if (originLock is not null)
        {
            writer.Section($"include {directory}/{NginxCloudflare.RealIpFile};");
        }

        WriteBlocked(writer, layout);
        WriteAcmeLocation(writer, layout);
        WriteReturn(writer, 301, $"{scheme}://{primary}$request_uri");
        writer.Close();

        if (site.Certificate is { } certificate)
        {
            writer.Open("server");
            writer.Section(Listen(layout, "443 ssl").Concat(site.Http2 ? ["http2 on;"] : []).Concat([$"server_name {names};", "server_tokens off;"]).Concat(Logs(site, layout)));
            WriteTls(writer, site, certificate, layout, directory, originLock);
            WriteBlocked(writer, layout);
            writer.Section(ResponseHeaders(site, overTls: true).Where(line => line.StartsWith("add_header Strict-Transport-Security ", StringComparison.Ordinal)));
            WriteReturn(writer, 301, $"https://{primary}$request_uri");
            writer.Close();
        }

        if (tunnel is not null)
        {
            var tunnelScheme = site.RedirectToHttps ? "https" : TunnelSchemeVariable(layout);
            writer.Open("server", "# Through the Cloudflare Tunnel: only cloudflared on this machine reaches this listener.");
            writer.Section(new[] { $"listen {TunnelListen(tunnel)};", $"server_name {names};", "server_tokens off;" }.Concat(Logs(site, layout)));
            writer.Section($"include {directory}/{NginxCloudflare.TunnelRealIpFile};");
            WriteBlocked(writer, layout);
            WriteAcmeLocation(writer, layout);
            WriteReturn(writer, 301, $"{tunnelScheme}://{primary}$request_uri");
            writer.Close();
        }
    }

    private static void WriteReturn(ConfigWriter writer, int status, string target)
    {
        writer.Open("location /");
        writer.Section($"return {Number(status)} {target};");
        writer.Close();
    }

    /// <summary>
    /// The server core behind its own domain (E44). Plain HTTP only answers ACME challenges, so the
    /// core is never reached without TLS. Straight to the server, nginx asks for a client certificate
    /// without asking a CA to vouch for it (the desktop signs its own with its device key); the
    /// handshake proves the caller holds that key, and nginx hands the certificate to the core, which
    /// checks it against its enrolled devices. Through Cloudflare there is no certificate to ask for:
    /// the app's signed header passes through untouched and the core checks it, and the site takes
    /// the origin lock's real-IP and Authenticated Origin Pulls like any other. The key header proves
    /// to the core the request came through here. Nothing the visitor sends can stand in for the key
    /// or the certificate header: proxy_set_header replaces them.
    /// </summary>
    private static string RenderCoreSite(NginxSite site, NginxCoreUpstream core, NginxLayout layout, string directory, NginxConfiguration configuration)
    {
        var key = configuration.CoreKey;
        var cloudflare = configuration.CoreThroughCloudflare;
        var originLock = cloudflare ? configuration.OriginLock : null;
        if (!CoreDomain.CoreDomainSettings.IsKey(key))
        {
            throw new NginxConfigurationException([new NginxProblem($"sites[{site.Id}].upstream", "The server core's domain has lost its key. Turn the core domain off and on again under Security, Connection.")]);
        }

        var domain = site.Domains[0].ToLowerInvariant();
        var writer = new ConfigWriter();
        writer.Section($"# Site {site.Id}: {domain}", "# The Runova server core (E44). Root-only: it holds the key the core checks.");

        writer.Open("server", "# Plain HTTP answers ACME challenges and nothing else; the core is only reached over HTTPS.");
        writer.Section(Listen(layout, "80").Concat([$"server_name {domain};", "server_tokens off;"]).Concat(Logs(site, layout)));
        if (originLock is not null)
        {
            writer.Section($"include {directory}/{NginxCloudflare.RealIpFile};");
        }

        WriteAcmeLocation(writer, layout);
        writer.Open("location /");
        writer.Section(site.Certificate is null ? "return 404;" : "return 301 https://$host$request_uri;");
        writer.Close();
        writer.Close();

        if (configuration.Tunnel is { } tunnel)
        {
            writer.Open("server", "# Through the Cloudflare Tunnel: only cloudflared on this machine reaches this listener.");
            writer.Section(new[] { $"listen {TunnelListen(tunnel)};", $"server_name {domain};", "server_tokens off;" }.Concat(Logs(site, layout)));
            writer.Section($"include {directory}/{NginxCloudflare.TunnelRealIpFile};");
            writer.Section(IpRuleLines(site));

            WriteCoreLocation(writer, site, core, layout, key!, cloudflare: true);
            writer.Close();
        }

        if (site.Certificate is not { } certificate)
        {
            return writer.ToString();
        }

        writer.Open("server");
        writer.Section(Listen(layout, "443 ssl").Concat([$"server_name {domain};", "server_tokens off;"]).Concat(Logs(site, layout)));
        writer.Section(
            $"ssl_certificate {certificate.CertificatePath};",
            $"ssl_certificate_key {certificate.KeyPath};",
            "ssl_protocols TLSv1.2 TLSv1.3;",
            $"ssl_ciphers {Ciphers};",
            $"ssl_session_cache shared:{layout.NamePrefix}_tls:10m;",
            "ssl_session_timeout 1d;",
            "ssl_session_tickets off;",
            "ssl_stapling off;");
        if (originLock is not null)
        {
            writer.Section($"include {directory}/{NginxCloudflare.RealIpFile};");
        }

        if (originLock is { AuthenticatedOriginPulls: true })
        {
            writer.Section(
                "# Authenticated Origin Pulls: HTTPS only for Cloudflare's client certificate.",
                $"ssl_client_certificate {directory}/{NginxCloudflare.OriginPullCaFile};",
                "ssl_verify_client on;");
        }
        else if (!cloudflare)
        {
            writer.Section(
                "# The device certificate is self-signed, so no CA is asked to vouch for it. The handshake",
                "# still proves the caller holds its key, and the core checks the key on every request.",
                "ssl_verify_client optional_no_ca;");
        }

        writer.Section(IpRuleLines(site));
        WriteCoreLocation(writer, site, core, layout, key!, cloudflare);
        writer.Close();
        return writer.ToString();
    }

    /// <summary>The core's own location: the key and the device proof go through, nothing the visitor sends replaces them.</summary>
    private static void WriteCoreLocation(ConfigWriter writer, NginxSite site, NginxCoreUpstream core, NginxLayout layout, string key, bool cloudflare)
    {
        writer.Section("# Uploads and downloads stream through; the core sets its own limits.", "client_max_body_size 0;");
        writer.Open("location /");
        if (!cloudflare)
        {
            writer.Open("if ($ssl_client_escaped_cert = \"\")");
            writer.Section("return 403;");
            writer.Close();
        }

        var timeouts = site.Timeouts ?? new NginxTimeouts();
        writer.Section(
        [
            $"proxy_pass http://127.0.0.1:{Number(core.Port)};",
            "proxy_http_version 1.1;",
            $"proxy_set_header Host {CoreHostName};",
            $"proxy_set_header {CoreDomain.CoreDomainSettings.KeyHeader} {Quote(key)};",
            // Through Cloudflare a client certificate, if any, is Cloudflare's own: never a device's.
            $"proxy_set_header {CoreDomain.CoreDomainSettings.CertificateHeader} {(cloudflare ? "\"\"" : "$ssl_client_escaped_cert")};",
            "proxy_set_header X-Forwarded-For $remote_addr;",
            "proxy_set_header Upgrade $http_upgrade;",
            $"proxy_set_header Connection {ConnectionUpgradeVariable(layout)};",
            "proxy_buffering off;",
            "proxy_request_buffering off;",
            .. timeouts.ConnectSeconds is { } connect ? [$"proxy_connect_timeout {Number(connect)}s;"] : Array.Empty<string>(),
            "# The hub's WebSocket sits idle between messages; nginx's 60 seconds would cut it off.",
            $"proxy_read_timeout {Number(timeouts.ReadSeconds ?? 3600)}s;",
            $"proxy_send_timeout {Number(timeouts.SendSeconds ?? 3600)}s;",
        ]);
        if (cloudflare)
        {
            writer.Section(
                "# Nothing the core answers may be kept in Cloudflare's cache, whatever a cache rule says.",
                "proxy_hide_header Cache-Control;",
                "add_header Cache-Control \"no-store\" always;");
        }

        writer.Close();
    }

    private static IEnumerable<string> IpRuleLines(NginxSite site) =>
        site.IpRules is { } rules
            ? rules.Deny.Select(network => $"deny {Network(network)};")
                .Concat(rules.Allow.Select(network => $"allow {Network(network)};"))
                .Concat(rules.Allow.Count > 0 ? ["deny all;"] : [])
            : [];

    /// <summary>The Host the core answers to; the core domain itself is nginx's business.</summary>
    private static string CoreHostName => Hosting.CoreLayout.HostName;

    /// <summary>
    /// Let's Encrypt's HTTP-01 challenge files, served from the shared webroot. IP rules and basic
    /// auth are lifted here so a locked-down site can still renew its certificate.
    /// </summary>
    private static void WriteAcmeLocation(ConfigWriter writer, NginxLayout layout, bool firewall = false)
    {
        // nginx picks a location after decoding %2F and resolving dot segments, so
        // /.well-known/acme-challenge/..%2Fsecret would leave this location for the app, while an
        // email gate's Cloudflare bypass matches the raw path and lets it through as a challenge.
        // A path with an encoded slash next to .. has no honest use, so it is refused outright.
        writer.Open(@"if ($request_uri ~* ""^[^?]*(?:(?:%2e|\.){2}(?:%2f|%5c)|(?:%2f|%5c)(?:%2e|\.){2}(?:[/?]|$))"")");
        writer.Section("return 400;");
        writer.Close();
        writer.Open("location ^~ /.well-known/acme-challenge/");
        writer.Section(
            $"root {layout.AcmeWebroot};",
            "default_type text/plain;",
            "try_files $uri =404;",
            "allow all;",
            "auth_basic off;");
        if (firewall)
        {
            writer.Section("# Let's Encrypt's checks are never the firewall's business.", "modsecurity off;");
        }

        writer.Close();
    }

    private static void WriteServerBody(ConfigWriter writer, NginxSite site, NginxLayout layout, UpstreamPolicy upstreams, string directory, bool overTls, string scheme = "$scheme", string port = "$server_port")
    {
        if (FirewallOn(site))
        {
            writer.Section(
                "# The firewall for requests: this site's mode, paranoia level and exclusions on top of the shared rules.",
                "modsecurity on;",
                $"modsecurity_rules_file {directory}/{FirewallPath(site)};",
                $"modsecurity_transaction_id \"{site.Id}-$request_id\";");
        }

        if (site.ClientMaxBodySizeMegabytes is { } bodySize)
        {
            writer.Section($"client_max_body_size {Number(bodySize)}{(bodySize == 0 ? string.Empty : "m")};");
        }

        if (site.IpRules is { } rules)
        {
            writer.Section(
                rules.Deny.Select(network => $"deny {Network(network)};")
                    .Concat(rules.Allow.Select(network => $"allow {Network(network)};"))
                    .Concat(rules.Allow.Count > 0 ? ["deny all;"] : []));
        }

        if (site.BasicAuth is { } auth)
        {
            writer.Section(
                $"auth_basic {Quote(auth.Realm)};",
                $"auth_basic_user_file {directory}/{PasswordFilePath(site)};");
        }

        if (site.RateLimit is { } rate)
        {
            var burst = rate.Burst > 0 ? $" burst={Number(rate.Burst)}{(rate.NoDelay ? " nodelay" : string.Empty)}" : string.Empty;
            writer.Section($"limit_req zone={RateZone(site, layout)}{burst};", "limit_req_status 429;");
        }

        if (site.Gzip)
        {
            writer.Section(
                "gzip on;",
                "gzip_vary on;",
                "gzip_proxied any;",
                "gzip_comp_level 5;",
                "gzip_min_length 256;",
                $"gzip_types {GzipTypes};");
        }

        var headers = ResponseHeaders(site, overTls);
        writer.Section(headers);

        if (site.BlockUploadScripts)
        {
            // nginx tries regex locations in the order written, before falling back to the longest
            // prefix, so this one wins over location / and over a PHP location in the snippet below.
            writer.Open($"location ~* {Traffic.ShellSignals.UploadScriptsLocation}");
            writer.Section("return 403;");
            writer.Close();
        }

        if (!string.IsNullOrWhiteSpace(site.ServerSnippet))
        {
            writer.Section($"include {directory}/{SnippetPath(site, NginxSnippetContext.Server)};");
        }

        writer.Open("location /");
        var sendTo = site.Upstream as NginxRedirectUpstream;
        if (sendTo is not null)
        {
            writer.Section($"return {Number(NginxRedirect.Status(sendTo))} {NginxRedirect.Target(sendTo)};");
        }
        else
        {
            writer.Section(ProxyLines(site, layout, upstreams, scheme, port));
        }

        var cached = sendTo is null && site.ProxyCache is not null;
        if (cached && site.ProxyCache is { } cache)
        {
            List<string> skip = ["$http_authorization", .. site.Websocket ? ["$http_upgrade"] : Array.Empty<string>()];
            skip.AddRange(cache.BypassCookies.Select(cookie => "$cookie_" + cookie));
            var bypass = string.Join(' ', skip);
            writer.Section(
                $"proxy_cache {CacheZone(site, layout)};",
                "proxy_cache_key $scheme$host$request_uri;",
                $"proxy_cache_valid 200 301 302 {Number(cache.TtlSeconds)}s;",
                "proxy_cache_use_stale error timeout updating http_500 http_502 http_503 http_504;",
                "proxy_cache_lock on;",
                $"proxy_cache_bypass {bypass};",
                $"proxy_no_cache {bypass};",
                "add_header X-Cache-Status $upstream_cache_status always;");
        }

        // A location with an add_header of its own (the cache status, or one in the location
        // snippet) inherits none of the server's, so they are repeated there.
        if (headers.Count > 0 && (cached || !string.IsNullOrWhiteSpace(site.LocationSnippet)))
        {
            writer.Section(["# nginx drops the server's add_header lines in a location that has its own, so they repeat here.", .. headers]);
        }

        if (!string.IsNullOrWhiteSpace(site.LocationSnippet))
        {
            writer.Section($"include {directory}/{SnippetPath(site, NginxSnippetContext.Location)};");
        }

        writer.Close();
    }

    private static List<string> ResponseHeaders(NginxSite site, bool overTls)
    {
        var headers = new List<string>();
        if (overTls && site.Hsts is { } hsts)
        {
            var value = "max-age=" + Number(hsts.MaxAgeSeconds)
                + (hsts.IncludeSubdomains ? "; includeSubDomains" : string.Empty)
                + (hsts.Preload ? "; preload" : string.Empty);
            headers.Add($"add_header Strict-Transport-Security {Quote(value)} always;");
        }

        var security = site.SecurityHeaders;
        if (security.NoSniff)
        {
            headers.Add("add_header X-Content-Type-Options \"nosniff\" always;");
        }

        if (security.FrameOptions != NginxFrameOptions.Off)
        {
            headers.Add($"add_header X-Frame-Options {Quote(security.FrameOptions == NginxFrameOptions.Deny ? "DENY" : "SAMEORIGIN")} always;");
        }

        if (ReferrerPolicy(security.ReferrerPolicy) is { } referrer)
        {
            headers.Add($"add_header Referrer-Policy {Quote(referrer)} always;");
        }

        headers.AddRange(site.ResponseHeaders.Select(header => $"add_header {header.Name} {Quote(header.Value)} always;"));
        return headers;
    }

    private static List<string> ProxyLines(NginxSite site, NginxLayout layout, UpstreamPolicy upstreams, string scheme, string port)
    {
        var lines = new List<string>();
        UpstreamUrl? url = null;
        switch (site.Upstream)
        {
            case NginxServiceUpstream service:
                lines.Add($"proxy_pass http://127.0.0.1:{Number(service.Port)};");
                break;
            case NginxUrlUpstream given:
                if (!upstreams.TryParseUrl(given.Url, out url, out var problem))
                {
                    throw new InvalidOperationException("An upstream passed validation but not parsing: " + problem);
                }

                lines.Add($"proxy_pass {url.ToNginx()};");
                break;
            default:
                throw new InvalidOperationException("A site upstream of an unknown kind passed validation.");
        }

        var sendUpstreamHost = site.Upstream is NginxUrlUpstream { SendUpstreamHost: true };
        lines.AddRange(
        [
            "proxy_http_version 1.1;",
            sendUpstreamHost ? "proxy_set_header Host $proxy_host;" : "proxy_set_header Host $host;",
            "proxy_set_header X-Real-IP $remote_addr;",
            "# The visitor's own address replaces any X-Forwarded-For they sent, so it cannot be forged.",
            "proxy_set_header X-Forwarded-For $remote_addr;",
            $"proxy_set_header X-Forwarded-Proto {scheme};",
            "proxy_set_header X-Forwarded-Host $host;",
            $"proxy_set_header X-Forwarded-Port {port};",
        ]);

        if (site.Websocket)
        {
            lines.Add("proxy_set_header Upgrade $http_upgrade;");
            lines.Add($"proxy_set_header Connection {ConnectionUpgradeVariable(layout)};");
        }

        if (url is { IsHttps: true })
        {
            var verify = site.Upstream is NginxUrlUpstream { VerifyCertificate: true };
            lines.Add("proxy_ssl_server_name on;");
            lines.Add($"proxy_ssl_name {url.Host};");
            lines.Add("proxy_ssl_protocols TLSv1.2 TLSv1.3;");
            if (verify)
            {
                lines.Add("proxy_ssl_verify on;");
                lines.Add("proxy_ssl_verify_depth 3;");
                lines.Add($"proxy_ssl_trusted_certificate {layout.TrustedCertificates};");
            }
            else
            {
                lines.Add("proxy_ssl_verify off;");
            }
        }

        // WebSocket connections sit idle between messages; nginx's 60 seconds would cut them off.
        var timeouts = site.Timeouts ?? new NginxTimeouts();
        var idle = site.Websocket ? 3600 : (int?)null;
        if (timeouts.ConnectSeconds is { } connect)
        {
            lines.Add($"proxy_connect_timeout {Number(connect)}s;");
        }

        if ((timeouts.ReadSeconds ?? idle) is { } read)
        {
            lines.Add($"proxy_read_timeout {Number(read)}s;");
        }

        if ((timeouts.SendSeconds ?? idle) is { } send)
        {
            lines.Add($"proxy_send_timeout {Number(send)}s;");
        }

        return lines;
    }

    private static string RenderStreams(NginxConfiguration configuration, NginxLayout layout, UpstreamPolicy upstreams)
    {
        var writer = new ConfigWriter();
        writer.Section(Header, "# TCP and UDP ports passed straight through to a service; nginx.conf includes this in its stream block.");
        foreach (var stream in configuration.Streams)
        {
            var udp = stream.Protocol == NginxStreamProtocol.Udp;
            var target = stream.Upstream switch
            {
                NginxServiceUpstream service => $"127.0.0.1:{Number(service.Port)}",
                NginxEndpointUpstream endpoint when upstreams.TryParseEndpoint(endpoint.Endpoint, out var parsed, out _) => parsed.ToNginx(),
                _ => throw new InvalidOperationException("A stream upstream passed validation but not parsing."),
            };

            writer.Open("server", $"# Stream proxy {stream.Id}: {(udp ? "UDP" : "TCP")} port {Number(stream.ListenPort)}");
            var suffix = udp ? " udp" : string.Empty;
            writer.Section(Listen(layout, Number(stream.ListenPort) + suffix).Concat([$"proxy_pass {target};"])
                .Concat(stream.ConnectTimeoutSeconds is { } connect ? [$"proxy_connect_timeout {Number(connect)}s;"] : [])
                .Concat(stream.IdleTimeoutSeconds is { } idle ? [$"proxy_timeout {Number(idle)}s;"] : []));
            if (stream.AllowFrom.Count > 0)
            {
                writer.Section(stream.AllowFrom.Select(network => $"allow {Network(network)};").Concat(["deny all;"]));
            }

            writer.Close();
        }

        return writer.ToString();
    }

    /// <summary>
    /// Each site logs to files of its own, which the app reads through the core (E10 T8), in the
    /// format traffic statistics and attack detection read (E109).
    /// </summary>
    private static string[] Logs(NginxSite site, NginxLayout layout) =>
        [$"access_log {layout.AccessLog(site.Id)} {Traffic.TrafficLogFormat.Name(layout)};", $"error_log {layout.ErrorLog(site.Id)};"];

    /// <summary>
    /// A blocked address gets no answer at all (E110). The core's own site never refuses anyone this
    /// way: blocking the address the app connects from must not lock its owner out of the server.
    /// </summary>
    private static void WriteBlocked(ConfigWriter writer, NginxLayout layout)
    {
        writer.Open($"if ({BlockedVariable(layout)})");
        writer.Section("return 444;");
        writer.Close();
    }

    private static IEnumerable<string> Listen(NginxLayout layout, string what) =>
        layout.ListenIPv6 ? [$"listen {what};", $"listen [::]:{what};"] : [$"listen {what};"];

    private static string CacheZone(NginxSite site, NginxLayout layout) => layout.NamePrefix + "_cache_" + site.Id;

    private static string RateZone(NginxSite site, NginxLayout layout) => layout.NamePrefix + "_rate_" + site.Id;

    private static string Network(string network) =>
        NginxAddresses.TryParseNetwork(network, out var canonical, out var problem)
            ? canonical
            : throw new InvalidOperationException("A network passed validation but not parsing: " + problem);

    /// <summary>Double quotes around a value the validator has already cleared of quotes, backslashes and $.</summary>
    private static string Quote(string value) => "\"" + value + "\"";

    private static string Number(int value) => value.ToString(CultureInfo.InvariantCulture);

    private static string? ReferrerPolicy(NginxReferrerPolicy policy) => policy switch
    {
        NginxReferrerPolicy.NoReferrer => "no-referrer",
        NginxReferrerPolicy.NoReferrerWhenDowngrade => "no-referrer-when-downgrade",
        NginxReferrerPolicy.Origin => "origin",
        NginxReferrerPolicy.OriginWhenCrossOrigin => "origin-when-cross-origin",
        NginxReferrerPolicy.SameOrigin => "same-origin",
        NginxReferrerPolicy.StrictOrigin => "strict-origin",
        NginxReferrerPolicy.StrictOriginWhenCrossOrigin => "strict-origin-when-cross-origin",
        _ => null,
    };

    /// <summary>Writes indented lines, with one blank line between sections and none doubled.</summary>
    private sealed class ConfigWriter
    {
        private readonly StringBuilder _text = new();
        private int _depth;
        private bool _separate;

        public void Section(params IEnumerable<string> lines)
        {
            var first = true;
            foreach (var line in lines)
            {
                if (first && _separate)
                {
                    _text.Append('\n');
                }

                first = false;
                Line(line);
            }

            if (!first)
            {
                _separate = true;
            }
        }

        /// <summary>Starts a block, with comment lines kept directly above it.</summary>
        public void Open(string header, params IEnumerable<string> comments)
        {
            if (_separate)
            {
                _text.Append('\n');
            }

            foreach (var comment in comments)
            {
                Line(comment);
            }

            Line(header + " {");
            _depth++;
            _separate = false;
        }

        public void Close()
        {
            _depth--;
            Line("}");
            _separate = true;
        }

        public override string ToString() => _text.ToString();

        private void Line(string line) => _text.Append(' ', _depth * 4).Append(line).Append('\n');
    }
}
