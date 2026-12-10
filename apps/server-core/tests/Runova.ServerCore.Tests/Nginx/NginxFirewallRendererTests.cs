using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Tests.Nginx;

/// <summary>
/// The firewall for requests (T041, D026): the Core Rule Set is loaded once at the http level
/// with the engine off, and each firewall site turns it on in the server blocks that serve its
/// app, with a rules file of its own holding the mode, the paranoia level and the exclusions.
/// Every mode, both paranoia levels and every exclusion form, and what the validator refuses.
/// </summary>
public sealed class NginxFirewallRendererTests
{
    private static readonly NginxLayout _layout = NginxLayout.Debian;

    private static NginxSite Site(string id = "app", NginxSiteFirewall? firewall = null) => new()
    {
        Id = id,
        Domains = [id + ".example.com"],
        Upstream = new NginxServiceUpstream("web", 3000),
        Firewall = firewall,
    };

    private static NginxSiteFirewall Detect(int paranoia = 1, params NginxFirewallExclusion[] exclusions) =>
        new(NginxFirewallMode.DetectOnly, paranoia, exclusions);

    private static NginxRelease Render(params NginxSite[] sites) =>
        NginxRenderer.Render(new NginxConfiguration(sites, []) { FirewallInstalled = true }, _layout, UpstreamPolicy.Default, release: 7);

    private static string File(NginxRelease release, string path) => release.Files.Single(f => f.Path == path).Content;

    private static string Http(NginxRelease release) => File(release, NginxRenderer.HttpFile);

    private static IReadOnlyList<NginxProblem> Refused(NginxConfiguration configuration)
    {
        var error = Assert.Throws<NginxConfigurationException>(
            () => NginxRenderer.Render(configuration, _layout, UpstreamPolicy.Default, release: 7));
        Assert.NotEmpty(error.Problems);
        return error.Problems;
    }

    private static NginxProblem RefusedSite(NginxSite site, bool installed = true) =>
        Assert.Single(Refused(new NginxConfiguration([site], []) { FirewallInstalled = installed }));

    private static int CountOf(string text, string line) => text.Split('\n').Count(l => l.Trim() == line);

    [Fact]
    public void The_firewall_files_live_outside_the_releases_and_the_audit_log_is_not_one_logrotate_takes()
    {
        Assert.Equal("/etc/nginx/runova/waf", _layout.FirewallDirectory);
        Assert.Equal("/etc/nginx/runova/waf/rules.conf", _layout.FirewallRulesFile);
        Assert.Equal("/etc/nginx/runova/waf/module.conf", _layout.FirewallModuleFile);
        Assert.Equal("include /etc/nginx/runova/waf/module.conf;", _layout.FirewallModuleInclude);
        Assert.Equal("/var/log/nginx/runova-waf.audit", _layout.FirewallAuditLog);
        Assert.False(_layout.FirewallAuditLog.EndsWith(".log", StringComparison.Ordinal));
    }

    [Fact]
    public void A_new_site_has_the_firewall_off_and_nothing_of_it_is_rendered()
    {
        Assert.Null(new NginxSite { Id = "x", Domains = ["x.test"], Upstream = new NginxServiceUpstream("web", 3000) }.Firewall);

        foreach (var site in new[] { Site(), Site(firewall: new NginxSiteFirewall(NginxFirewallMode.Off, 2, [new NginxFirewallExclusion(942100, null)])) })
        {
            var release = Render(site);

            Assert.DoesNotContain("modsecurity", Http(release), StringComparison.Ordinal);
            Assert.DoesNotContain("modsecurity", File(release, "sites/app.conf"), StringComparison.Ordinal);
            Assert.DoesNotContain(release.Files, f => f.Path.StartsWith("waf/", StringComparison.Ordinal));
        }
    }

    [Fact]
    public void With_the_firewall_off_everywhere_a_server_without_it_installed_still_renders()
    {
        var release = NginxRenderer.Render(new NginxConfiguration([Site()], []), _layout, UpstreamPolicy.Default, release: 7);

        Assert.DoesNotContain("modsecurity", Http(release), StringComparison.Ordinal);
    }

    [Fact]
    public void The_rules_load_once_at_the_http_level_with_the_engine_off_however_many_sites_use_them()
    {
        var http = Http(Render(Site("a", Detect()), Site("b", new NginxSiteFirewall(NginxFirewallMode.Block)), Site("c")));

        Assert.Equal(1, CountOf(http, "modsecurity off;"));
        Assert.Equal(1, CountOf(http, "modsecurity_rules_file /etc/nginx/runova/waf/rules.conf;"));
        Assert.True(
            http.IndexOf("modsecurity_rules_file", StringComparison.Ordinal) < http.IndexOf("include /etc/nginx/runova/releases/7/sites/a.conf;", StringComparison.Ordinal),
            "The rules are loaded before the sites that use them.");
    }

    [Fact]
    public void Detect_only_turns_the_engine_on_in_the_sites_server_blocks_with_its_own_rules_file()
    {
        var release = Render(Site(firewall: Detect()), Site("plain"));
        var site = File(release, "sites/app.conf");

        Assert.Equal(1, CountOf(site, "modsecurity on;"));
        Assert.Equal(1, CountOf(site, "modsecurity_rules_file /etc/nginx/runova/releases/7/waf/app.conf;"));
        Assert.Equal(1, CountOf(site, "modsecurity_transaction_id \"app-$request_id\";"));
        Assert.Contains("SecRuleEngine DetectionOnly\n", File(release, "waf/app.conf"), StringComparison.Ordinal);
        Assert.DoesNotContain("modsecurity", File(release, "sites/plain.conf"), StringComparison.Ordinal);
        Assert.DoesNotContain(release.Files, f => f.Path == "waf/plain.conf");
    }

    [Fact]
    public void Block_turns_the_engine_on_in_full()
    {
        var rules = File(Render(Site(firewall: new NginxSiteFirewall(NginxFirewallMode.Block))), "waf/app.conf");

        Assert.Contains("SecRuleEngine On\n", rules, StringComparison.Ordinal);
        Assert.DoesNotContain("DetectionOnly", rules, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    public void The_paranoia_level_sets_both_the_blocking_and_the_detection_level(int paranoia)
    {
        var rules = File(Render(Site(firewall: Detect(paranoia))), "waf/app.conf");

        Assert.Contains(
            $"SecAction \"id:1000,phase:1,pass,nolog,t:none,setvar:tx.blocking_paranoia_level={paranoia},setvar:tx.detection_paranoia_level={paranoia}\"\n",
            rules,
            StringComparison.Ordinal);
    }

    [Fact]
    public void Each_exclusion_form_becomes_a_phase_one_rule_numbered_after_the_settings()
    {
        var rules = File(
            Render(Site(firewall: Detect(1, new NginxFirewallExclusion(941100, null), new NginxFirewallExclusion(942100, "/api/"), new NginxFirewallExclusion(null, "/webhook")))),
            "waf/app.conf");

        Assert.Contains("SecAction \"id:1001,phase:1,pass,nolog,t:none,ctl:ruleRemoveById=941100\"\n", rules, StringComparison.Ordinal);
        Assert.Contains("SecRule REQUEST_FILENAME \"@beginsWith /api/\" \"id:1002,phase:1,pass,nolog,t:none,ctl:ruleRemoveById=942100\"\n", rules, StringComparison.Ordinal);
        Assert.Contains("SecRule REQUEST_FILENAME \"@beginsWith /webhook\" \"id:1003,phase:1,pass,nolog,t:none,ctl:ruleEngine=Off\"\n", rules, StringComparison.Ordinal);
    }

    [Fact]
    public void The_rules_file_says_what_it_is_in_plain_words()
    {
        var rules = File(Render(Site(firewall: Detect(2, new NginxFirewallExclusion(942100, "/search")))), "waf/app.conf");

        Assert.StartsWith("# Managed by Runova.", rules, StringComparison.Ordinal);
        Assert.Contains("# Firewall for requests of site app: Detect only, paranoia level 2.", rules, StringComparison.Ordinal);
        Assert.Contains("# Rule 942100 does not check requests under /search.", rules, StringComparison.Ordinal);
    }

    [Fact]
    public void Https_and_the_tunnel_get_the_firewall_and_the_plain_http_redirect_does_not()
    {
        var configuration = new NginxConfiguration(
            [Site(firewall: Detect()) with { Certificate = new NginxCertificate("/etc/ssl/a.pem", "/etc/ssl/a.key") }],
            [])
        { FirewallInstalled = true, Tunnel = new NginxTunnel(8443) };
        var site = File(NginxRenderer.Render(configuration, _layout, UpstreamPolicy.Default, release: 7), "sites/app.conf");

        Assert.Equal(2, CountOf(site, "modsecurity on;"));
        var plainHttp = site[..site.IndexOf("listen 443 ssl;", StringComparison.Ordinal)];
        Assert.DoesNotContain("modsecurity on;", plainHttp, StringComparison.Ordinal);
    }

    [Fact]
    public void Acme_challenges_are_never_checked_by_the_firewall()
    {
        var site = File(Render(Site(firewall: new NginxSiteFirewall(NginxFirewallMode.Block))), "sites/app.conf");

        var acme = site[site.IndexOf("location ^~ /.well-known/acme-challenge/ {", StringComparison.Ordinal)..];
        acme = acme[..acme.IndexOf('}', StringComparison.Ordinal)];
        Assert.Contains("modsecurity off;", acme, StringComparison.Ordinal);
    }

    [Fact]
    public void Turning_the_firewall_on_needs_it_installed_on_the_server()
    {
        var problem = RefusedSite(Site(firewall: Detect()), installed: false);

        Assert.Equal("sites[app].firewall.mode", problem.Field);
        Assert.Equal("The firewall for requests is not installed on this server yet. Install it under Websites, then turn it on.", problem.Message);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(3)]
    [InlineData(-1)]
    public void The_paranoia_level_is_one_or_two(int paranoia)
    {
        var problem = RefusedSite(Site(firewall: Detect(paranoia)));

        Assert.Equal("sites[app].firewall.paranoia", problem.Field);
        Assert.Equal("The paranoia level is 1 or 2.", problem.Message);
    }

    [Fact]
    public void A_mode_the_core_does_not_know_is_refused()
    {
        var problem = RefusedSite(Site(firewall: new NginxSiteFirewall((NginxFirewallMode)7)));

        Assert.Equal("sites[app].firewall.mode", problem.Field);
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1001)]
    [InlineData(942)]
    [InlineData(900000)]
    [InlineData(901100)]
    [InlineData(949110)]
    [InlineData(959100)]
    [InlineData(980170)]
    [InlineData(1000000)]
    [InlineData(-942100)]
    public void A_rule_id_outside_the_cores_detection_rules_is_refused(int ruleId)
    {
        var problem = RefusedSite(Site(firewall: Detect(1, new NginxFirewallExclusion(ruleId, null))));

        Assert.Equal("sites[app].firewall.exclusions[0].ruleId", problem.Field);
        Assert.Equal("A rule id is one of the Core Rule Set's detection rules: 911000 to 944999, or 950000 to 956999.", problem.Message);
    }

    [Theory]
    [InlineData(911100)]
    [InlineData(942100)]
    [InlineData(944999)]
    [InlineData(950100)]
    [InlineData(956999)]
    public void A_detection_rule_id_is_taken(int ruleId)
    {
        var rules = File(Render(Site(firewall: Detect(1, new NginxFirewallExclusion(ruleId, null)))), "waf/app.conf");

        Assert.Contains($"ctl:ruleRemoveById={ruleId}", rules, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("api")]
    [InlineData("")]
    [InlineData("/a b")]
    [InlineData("/a\"b")]
    [InlineData("/a'b")]
    [InlineData("/a\\b")]
    [InlineData("/a;b")]
    [InlineData("/${x}")]
    [InlineData("/a%2fb")]
    [InlineData("/a?b=1")]
    [InlineData("/a#b")]
    [InlineData("/../etc")]
    [InlineData("/a/..")]
    [InlineData("/a/./b")]
    [InlineData("/a//b")]
    [InlineData("/a\nSecRuleEngine Off")]
    [InlineData("/a\tb")]
    [InlineData("/ä")]
    public void A_path_that_is_not_a_plain_absolute_path_is_refused(string path)
    {
        var problem = RefusedSite(Site(firewall: Detect(1, new NginxFirewallExclusion(942100, path))));

        Assert.Equal("sites[app].firewall.exclusions[0].path", problem.Field);
        Assert.Equal("A path starts with / and holds only letters, digits and / - . _ ~ ! * ( ) + , = @ :, with no empty, . or .. parts.", problem.Message);
    }

    [Fact]
    public void A_path_over_two_hundred_characters_is_refused()
    {
        var problem = RefusedSite(Site(firewall: Detect(1, new NginxFirewallExclusion(null, "/" + new string('a', 200)))));

        Assert.Equal("sites[app].firewall.exclusions[0].path", problem.Field);
        Assert.Equal("A path is at most 200 characters.", problem.Message);
    }

    [Fact]
    public void An_exclusion_names_a_rule_a_path_or_both()
    {
        var problem = RefusedSite(Site(firewall: Detect(1, new NginxFirewallExclusion(null, null))));

        Assert.Equal("sites[app].firewall.exclusions[0]", problem.Field);
        Assert.Equal("An exclusion names a rule, a path or both.", problem.Message);
    }

    [Fact]
    public void The_same_exclusion_twice_is_refused()
    {
        var problem = RefusedSite(Site(firewall: Detect(1, new NginxFirewallExclusion(942100, "/api/"), new NginxFirewallExclusion(942100, "/api/"))));

        Assert.Equal("sites[app].firewall.exclusions[1]", problem.Field);
        Assert.Equal("This exclusion is there twice.", problem.Message);
    }

    [Fact]
    public void A_site_has_at_most_a_hundred_exclusions()
    {
        var many = Enumerable.Range(0, NginxValidator.MaxFirewallExclusions + 1).Select(i => new NginxFirewallExclusion(942100, $"/p{i}")).ToArray();

        var problem = RefusedSite(Site(firewall: Detect(1, many)));

        Assert.Equal("sites[app].firewall.exclusions", problem.Field);
        Assert.Equal("A site has at most 100 exclusions.", problem.Message);
    }

    [Fact]
    public void A_redirect_site_has_nothing_for_the_firewall_to_check()
    {
        var problem = RefusedSite(Site(firewall: Detect()) with { Upstream = new NginxRedirectUpstream("https://example.org/") });

        Assert.Equal("sites[app].firewall.mode", problem.Field);
        Assert.Equal("A redirect site sends every visitor on, so there is nothing for the firewall to check.", problem.Message);
    }

    [Fact]
    public void Exclusions_are_kept_while_the_firewall_is_off_but_still_checked()
    {
        var problem = RefusedSite(Site(firewall: new NginxSiteFirewall(NginxFirewallMode.Off, 1, [new NginxFirewallExclusion(1, null)])), installed: false);

        Assert.Equal("sites[app].firewall.exclusions[0].ruleId", problem.Field);
    }
}
