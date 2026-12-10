using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Tests.Web;

/// <summary>
/// Saving a site's firewall for requests (T041): a new site has it Off, it can only be turned on
/// once the server has it installed, turning it on starts in Detect only, and an apply renders it.
/// </summary>
public sealed class FirewallSaveTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static SiteSettings Shop(SiteFirewall? firewall = null) =>
        new("shop", ["shop.example.com"], new UpstreamTarget(UpstreamKind.ServicePort, Port: 3000, Service: "web"), Firewall: firewall);

    /// <summary>What the install job leaves behind: the module line at the top of nginx.conf and the shared rules.</summary>
    internal static void MarkInstalled(SimulatedNginxMachine nginx)
    {
        var layout = NginxLayout.Debian;
        nginx.WriteText(SimulatedNginxMachine.NginxConf, layout.FirewallModuleInclude + "\n" + nginx.Text(SimulatedNginxMachine.NginxConf));
        nginx.WriteText(layout.FirewallModuleFile, "load_module /usr/lib/nginx/modules/ngx_http_modsecurity_module.so;\n");
        nginx.WriteText(layout.FirewallRulesFile, "Include /etc/nginx/runova/waf/engine.conf\n");
    }

    private static async Task<(AuthHarness Harness, HubConnection Hub, SimulatedNginxMachine Nginx)> StartAsync()
    {
        var harness = await AuthHarness.CreateAsync(CoreRoles.Admin);
        var hub = await WebHubTests.ConnectAsync(harness);
        await WebHubTests.SetUpNginxAsync(harness, hub);
        return (harness, hub, harness.Services.GetRequiredService<SimulatedNginxMachine>());
    }

    private static Task<SiteSaveResult> SaveAsync(HubConnection hub, SiteSettings settings) =>
        hub.InvokeAsync<SiteSaveResult>(nameof(ICoreHub.SaveSite), settings, Cancel);

    [Fact]
    public async Task A_new_site_has_the_firewall_off()
    {
        var (harness, hub, _) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;

        var saved = await SaveAsync(hub, Shop());

        Assert.Empty(saved.Problems);
        Assert.Null(saved.Site!.Settings.Firewall);
    }

    [Fact]
    public async Task Turning_the_firewall_on_before_the_server_has_it_is_refused()
    {
        var (harness, hub, _) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;

        var saved = await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.DetectOnly)));

        var problem = Assert.Single(saved.Problems);
        Assert.Equal("sites[shop].firewall.mode", problem.Field);
        Assert.Contains("not installed", problem.Message, StringComparison.Ordinal);
        Assert.Null(saved.Site);
    }

    [Fact]
    public async Task Turning_the_firewall_on_starts_in_detect_only_and_block_comes_after()
    {
        var (harness, hub, nginx) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;
        MarkInstalled(nginx);
        await SaveAsync(hub, Shop());

        var straightToBlock = await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.Block)));
        var detect = await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.DetectOnly)));
        var block = await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.Block)));

        var refusal = Assert.Single(straightToBlock.Problems);
        Assert.Equal("sites[shop].firewall.mode", refusal.Field);
        Assert.Equal("Turn the firewall on in Detect only first, and switch to Block once what it finds looks right.", refusal.Message);
        Assert.Empty(detect.Problems);
        Assert.Empty(block.Problems);
        Assert.Equal(SiteFirewallMode.Block, block.Site!.Settings.Firewall!.Mode);
    }

    [Fact]
    public async Task A_brand_new_site_cannot_start_in_block_either()
    {
        var (harness, hub, nginx) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;
        MarkInstalled(nginx);

        var saved = await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.Block)));

        Assert.Equal("sites[shop].firewall.mode", Assert.Single(saved.Problems).Field);
    }

    [Fact]
    public async Task A_mode_the_core_does_not_know_is_refused_on_the_wire()
    {
        var (harness, hub, nginx) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;
        MarkInstalled(nginx);

        var saved = await SaveAsync(hub, Shop(new SiteFirewall((SiteFirewallMode)9)));

        var problem = Assert.Single(saved.Problems);
        Assert.Equal("sites[shop]", problem.Field);
        Assert.Equal("A setting has a value the core does not know.", problem.Message);
    }

    [Fact]
    public async Task An_applied_firewall_site_reaches_nginx_with_the_shared_rules_and_its_own()
    {
        var (harness, hub, nginx) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;
        MarkInstalled(nginx);
        await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.DetectOnly, 1, [new SiteFirewallExclusion(942100, "/search")])));

        var applied = await hub.InvokeAsync<NginxApplyResult>(nameof(ICoreHub.ApplyNginx), Cancel);

        Assert.True(applied.Applied, string.Join("; ", applied.Problems.Select(p => p.Message)) + applied.Error);
        Assert.Contains("modsecurity_rules_file /etc/nginx/runova/waf/rules.conf;", nginx.Text("/etc/nginx/runova/current/http.conf"), StringComparison.Ordinal);
        Assert.Contains("modsecurity on;", nginx.Text("/etc/nginx/runova/current/sites/shop.conf"), StringComparison.Ordinal);
        Assert.Contains("@beginsWith /search", nginx.Text("/etc/nginx/runova/current/waf/shop.conf"), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_bad_exclusion_names_its_field()
    {
        var (harness, hub, nginx) = await StartAsync();
        await using var _harness = harness;
        await using var _hub = hub;
        MarkInstalled(nginx);

        var saved = await SaveAsync(hub, Shop(new SiteFirewall(SiteFirewallMode.DetectOnly, 1, [new SiteFirewallExclusion(949110, "/a b")])));

        Assert.Equal(["sites[shop].firewall.exclusions[0].ruleId", "sites[shop].firewall.exclusions[0].path"], saved.Problems.Select(p => p.Field));
    }
}
