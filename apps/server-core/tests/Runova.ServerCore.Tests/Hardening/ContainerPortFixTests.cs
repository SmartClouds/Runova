using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Stacks;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The checklist's port fix (T040), planned apart from the server: the loopback override it
/// writes, every binding it moves, the warning when people reach the app on the port directly,
/// and the ports the core's own sites need, which it refuses to touch.
/// </summary>
public sealed class ContainerPortFixTests
{
    private static readonly Guid _stackId = Guid.Parse("6d1f4a10-0000-4000-8000-000000000002");

    private static readonly Dictionary<int, string> _reserved = new()
    {
        [80] = "the websites (nginx)",
        [443] = "the websites (nginx)",
        [7443] = "the core's direct TLS listener",
        [7810] = "the Runova core",
    };

    private static readonly StackOperations.RevisionShape _nothingProxied = new([], [], []);

    /// <summary>docker compose config's reading: ports in long syntax, no host_ip for every address.</summary>
    private static ComposeConfig Config(string webPorts, string? networkMode = null) =>
        ComposeConfig.Parse(
            "{\"name\":\"shop\",\"services\":{"
            + "\"web\":{\"image\":\"nginx:1.29\"" + (networkMode is null ? string.Empty : $",\"network_mode\":\"{networkMode}\"") + $",\"ports\":[{webPorts}]}},"
            + "\"db\":{\"image\":\"postgres:17\",\"ports\":[{\"target\":5432,\"published\":\"5432\",\"host_ip\":\"127.0.0.1\",\"protocol\":\"tcp\"}]}"
            + "}}");

    private static ContainerPortFixPreview Plan(ComposeConfig config, string service = "web", StackOperations.RevisionShape? shape = null, IReadOnlyCollection<ContainerPortFix.SiteUpstream>? sites = null) =>
        ContainerPortFix.Plan(_stackId, "shop", 3, service, config, shape ?? _nothingProxied, sites ?? [], _reserved);

    [Fact]
    public void The_fix_binds_every_public_port_of_the_service_to_loopback_and_shows_each_move()
    {
        using var config = Config("{\"target\":80,\"published\":\"18080\",\"protocol\":\"tcp\"},{\"target\":9000,\"published\":\"19000\",\"host_ip\":\"::\",\"protocol\":\"udp\"}");

        var preview = Plan(config);

        Assert.Equal((_stackId, "shop", "web", 3), (preview.StackId, preview.Stack, preview.Service, preview.Revision));
        Assert.Equal(
            [
                new ContainerPortChange(80, "tcp", "0.0.0.0:18080", "127.0.0.1:18080"),
                new ContainerPortChange(9000, "udp", "[::]:19000", "127.0.0.1:19000"),
            ],
            preview.Changes);
        Assert.Contains("\"web\":\n    ports: !override\n", preview.OverrideText, StringComparison.Ordinal);
        Assert.Contains("      - target: 80\n        published: \"18080\"\n        host_ip: 127.0.0.1\n        protocol: tcp\n", preview.OverrideText, StringComparison.Ordinal);
        Assert.DoesNotContain("\"db\"", preview.OverrideText, StringComparison.Ordinal);
    }

    [Fact]
    public void Without_a_site_on_the_port_it_warns_that_people_reach_the_app_directly()
    {
        using var config = Config("{\"target\":80,\"published\":\"18080\",\"protocol\":\"tcp\"}");

        var preview = Plan(config);

        Assert.True(preview.DirectUse);
        Assert.Empty(preview.Sites);
        Assert.Contains(preview.Warnings, warning => warning.Contains("18080", StringComparison.Ordinal) && warning.Contains("stops working", StringComparison.Ordinal));
        Assert.Contains(preview.Warnings, warning => warning.Contains("directly", StringComparison.Ordinal) && warning.Contains("Websites", StringComparison.Ordinal));
    }

    [Fact]
    public void A_site_on_the_port_keeps_working_through_loopback()
    {
        using var config = Config("{\"target\":80,\"published\":\"18080\",\"protocol\":\"tcp\"}");

        var preview = Plan(config, sites: [new("shop.example.com", 18080), new("blog.example.com", 2368)]);

        Assert.False(preview.DirectUse);
        Assert.Equal(["shop.example.com"], preview.Sites);
        Assert.DoesNotContain(preview.Warnings, warning => warning.Contains("directly", StringComparison.Ordinal));
        Assert.Contains(preview.Warnings, warning => warning.Contains("stops working", StringComparison.Ordinal));
    }

    [Fact]
    public void Services_already_on_loopback_stay_there_in_the_new_override()
    {
        using var config = Config("{\"target\":80,\"published\":\"18080\",\"protocol\":\"tcp\"}");

        var preview = Plan(config, shape: new(["db"], [], []));

        Assert.Contains("\"db\":\n    ports: !override\n", preview.OverrideText, StringComparison.Ordinal);
        Assert.Contains("\"web\":\n    ports: !override\n", preview.OverrideText, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("{\"target\":443,\"published\":\"443\",\"protocol\":\"tcp\"},{\"target\":80,\"published\":\"18080\",\"protocol\":\"tcp\"}", "443", "the websites (nginx)")]
    [InlineData("{\"target\":80,\"published\":\"80\",\"protocol\":\"tcp\"}", "80", "the websites (nginx)")]
    [InlineData("{\"target\":7443,\"published\":\"7440-7450\",\"protocol\":\"tcp\"}", "7443", "direct TLS")]
    public void Ports_the_cores_own_sites_need_are_refused(string ports, string port, string what)
    {
        using var config = Config(ports);

        var refused = Assert.Throws<ContainerPortFixRefusedException>(() => Plan(config));

        Assert.Contains(port, refused.Message, StringComparison.Ordinal);
        Assert.Contains(what, refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_service_on_the_host_network_is_refused_with_composes_own_reason()
    {
        using var config = Config(string.Empty, networkMode: "host");

        var refused = Assert.Throws<ContainerPortFixRefusedException>(() => Plan(config));

        Assert.Contains("network_mode: host", refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_service_with_nothing_public_already_private_or_missing_is_refused()
    {
        using var config = Config("{\"target\":80,\"published\":\"18080\",\"protocol\":\"tcp\"}");

        Assert.Contains("nothing beyond 127.0.0.1", Assert.Throws<ContainerPortFixRefusedException>(() => Plan(config, "db")).Message, StringComparison.Ordinal);
        Assert.Contains("already", Assert.Throws<ContainerPortFixRefusedException>(() => Plan(config, shape: new(["web"], [], []))).Message, StringComparison.Ordinal);
        Assert.Contains("no service called cache", Assert.Throws<ContainerPortFixRefusedException>(() => Plan(config, "cache")).Message, StringComparison.Ordinal);
    }
}
