using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The checklist's container items (T040), each against inspect fixtures for pass, warn, fail and
/// unknown, then how they weigh in the score and how ignoring one works.
/// </summary>
public sealed class ContainerChecklistRulesTests
{
    private const long Now = 1_800_000_000_000;

    private static readonly Guid _shopId = Guid.Parse("6d1f4a10-0000-4000-8000-000000000001");

    /// <summary>What a careful compose file gives: its own network, no extras, a user, nothing published.</summary>
    private static readonly ContainerHardening _safe = new(false, "shop_default", string.Empty, [], "1000", []);

    private static ContainerFact Fact(
        string name,
        ContainerHardening? hardening,
        bool running = true,
        IReadOnlyList<ContainerMount>? mounts = null,
        string? project = "shop",
        string? service = "api",
        Guid? stackId = null) =>
        new(name, "shop-api:latest", running, project, service, stackId, stackId is null ? null : "shop", hardening, mounts ?? []);

    private static HardeningBinding Every(int port, int target, string hostIp = "") => new(target, "tcp", hostIp, port);

    private static ContainerMount Bind(string source, string destination, bool readWrite = true) =>
        new("bind", destination, readWrite, source, null);

    // Container ports

    [Fact]
    public void Ports_on_loopback_and_the_web_ports_pass()
    {
        var item = ChecklistRules.ContainerPorts(
        [
            Fact("shop-api-1", _safe with { Bindings = [Every(18080, 8080, "127.0.0.1"), Every(18081, 8081, "::1")] }),
            Fact("shop-web-1", _safe with { Bindings = [Every(443, 443), Every(80, 80, "0.0.0.0")] }, service: "web"),
        ]);

        Assert.Equal("container-ports", item.Id);
        Assert.Equal(3, item.Weight);
        Assert.Equal(ChecklistStatus.Pass, item.Status);
        Assert.Empty(item.Containers!);
    }

    [Fact]
    public void A_running_container_publishing_on_every_address_fails_once_per_port()
    {
        var item = ChecklistRules.ContainerPorts(
        [
            Fact("shop-db-1", _safe with { Bindings = [Every(5432, 5432, "0.0.0.0"), Every(5432, 5432, "::")] }, service: "db", stackId: _shopId),
            Fact("toolbox", _safe with { Bindings = [Every(8080, 80)] }, project: null, service: null),
        ]);

        Assert.Equal(ChecklistStatus.Fail, item.Status);
        var db = Assert.Single(item.Containers!, row => row.Name == "shop-db-1");
        Assert.Equal(ChecklistStatus.Fail, db.Status);
        Assert.Equal("shop/db", db.Subject);
        Assert.Equal(_shopId, db.StackId);
        Assert.Equal("shop", db.Stack);
        Assert.Equal("db", db.Service);
        Assert.True(db.CanBindToLoopback);
        Assert.Contains("5432/tcp on every address", db.Risk, StringComparison.Ordinal);
        Assert.Contains("ufw", db.Risk, StringComparison.Ordinal);
        Assert.Contains("\"127.0.0.1:5432:5432\"", db.HowToFix, StringComparison.Ordinal);
        Assert.Single(db.HowToFix!.Split('\n'), line => line.StartsWith('+'));

        var toolbox = Assert.Single(item.Containers!, row => row.Name == "toolbox");
        Assert.False(toolbox.CanBindToLoopback);
        Assert.Equal("toolbox", toolbox.Subject);
        Assert.Contains("docker run -p 127.0.0.1:8080:80", toolbox.HowToFix, StringComparison.Ordinal);
        Assert.Equal(["shop-db-1", "toolbox"], item.Targets);
    }

    [Fact]
    public void A_stopped_container_or_one_on_a_single_address_is_worth_fixing()
    {
        var stopped = ChecklistRules.ContainerPorts([Fact("shop-db-1", _safe with { Bindings = [Every(5432, 5432)] }, running: false)]);
        var lan = ChecklistRules.ContainerPorts([Fact("shop-db-1", _safe with { Bindings = [Every(5432, 5432, "10.0.0.5")] })]);

        Assert.Equal(ChecklistStatus.Warn, stopped.Status);
        Assert.Contains("stopped", Assert.Single(stopped.Containers!).Risk, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Warn, lan.Status);
        Assert.Contains("10.0.0.5", Assert.Single(lan.Containers!).Risk, StringComparison.Ordinal);
    }

    [Fact]
    public void A_container_the_core_could_not_inspect_leaves_the_ports_unknown()
    {
        var item = ChecklistRules.ContainerPorts([Fact("shop-api-1", null), Fact("shop-web-1", _safe)]);

        Assert.Equal(ChecklistStatus.Unknown, item.Status);
        Assert.Equal(ChecklistStatus.Unknown, Assert.Single(item.Containers!).Status);
        Assert.Equal(ChecklistStatus.Unknown, ChecklistRules.ContainerPorts(null).Status);
    }

    // The Docker socket

    [Fact]
    public void Volumes_and_ordinary_folders_pass_the_socket_check()
    {
        var item = ChecklistRules.DockerSocket([Fact("shop-db-1", _safe, mounts: [new("volume", "/var/lib/postgresql/data", true, "/var/lib/docker/volumes/shop_data/_data", "shop_data"), Bind("/srv/apps/shop/files", "/files")])]);

        Assert.Equal("container-docker-socket", item.Id);
        Assert.Equal(3, item.Weight);
        Assert.Equal(ChecklistStatus.Pass, item.Status);
    }

    [Fact]
    public void Mounting_the_socket_fails_even_read_only_and_a_stopped_one_warns()
    {
        var item = ChecklistRules.DockerSocket(
        [
            Fact("agent-1", _safe, mounts: [Bind("/var/run/docker.sock", "/var/run/docker.sock", readWrite: false)], project: "ops", service: "agent"),
            Fact("watch-1", _safe, mounts: [Bind("/run", "/host/run")], project: "ops", service: "watch"),
        ]);
        var stopped = ChecklistRules.DockerSocket([Fact("agent-1", _safe, running: false, mounts: [Bind("/var/run/docker.sock", "/var/run/docker.sock")])]);

        Assert.Equal(ChecklistStatus.Fail, item.Status);
        var agent = Assert.Single(item.Containers!, row => row.Name == "agent-1");
        Assert.Contains("read-only", agent.Risk, StringComparison.Ordinal);
        Assert.Contains("-      - /var/run/docker.sock:/var/run/docker.sock", agent.HowToFix, StringComparison.Ordinal);
        Assert.Contains("/run", Assert.Single(item.Containers!, row => row.Name == "watch-1").Risk, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Warn, stopped.Status);
    }

    [Fact]
    public void Unread_mounts_leave_the_socket_check_unknown()
    {
        var item = ChecklistRules.DockerSocket([new ContainerFact("agent-1", "img", true, null, null, null, null, _safe, null)]);

        Assert.Equal(ChecklistStatus.Unknown, item.Status);
    }

    // Host access: privileged, pid: host, network_mode: host

    [Fact]
    public void Privileged_and_host_pid_fail_host_network_warns_and_its_own_network_passes()
    {
        Assert.Equal(ChecklistStatus.Pass, ChecklistRules.HostAccess([Fact("a", _safe)]).Status);
        var privileged = ChecklistRules.HostAccess([Fact("a", _safe with { Privileged = true })]);
        var pid = ChecklistRules.HostAccess([Fact("a", _safe with { PidMode = "host" })]);
        var network = ChecklistRules.HostAccess([Fact("a", _safe with { NetworkMode = "host" })]);
        var stopped = ChecklistRules.HostAccess([Fact("a", _safe with { Privileged = true }, running: false)]);

        Assert.Equal("container-host-access", privileged.Id);
        Assert.Equal(2, privileged.Weight);
        Assert.Equal(ChecklistStatus.Fail, privileged.Status);
        Assert.Contains("privileged", Assert.Single(privileged.Containers!).Risk, StringComparison.Ordinal);
        Assert.Contains("-    privileged: true", Assert.Single(privileged.Containers!).HowToFix, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Fail, pid.Status);
        Assert.Contains("pid: host", Assert.Single(pid.Containers!).Risk, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Warn, network.Status);
        Assert.Contains("network_mode: host", Assert.Single(network.Containers!).HowToFix, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Warn, stopped.Status);
        Assert.Equal(ChecklistStatus.Unknown, ChecklistRules.HostAccess([Fact("a", null)]).Status);
    }

    // Capabilities

    [Fact]
    public void Escape_capabilities_fail_server_ones_warn_and_ordinary_ones_pass()
    {
        var escape = ChecklistRules.Capabilities([Fact("a", _safe with { CapAdd = ["CAP_SYS_ADMIN", "CHOWN"] })]);
        var everything = ChecklistRules.Capabilities([Fact("a", _safe with { CapAdd = ["all"] })]);
        var server = ChecklistRules.Capabilities([Fact("a", _safe with { CapAdd = ["NET_ADMIN"] })]);

        Assert.Equal("container-capabilities", escape.Id);
        Assert.Equal(2, escape.Weight);
        Assert.Equal(ChecklistStatus.Fail, escape.Status);
        var row = Assert.Single(escape.Containers!);
        Assert.Contains("SYS_ADMIN", row.Risk, StringComparison.Ordinal);
        Assert.DoesNotContain("CHOWN", row.Risk, StringComparison.Ordinal);
        Assert.Contains("-      - CAP_SYS_ADMIN", row.HowToFix, StringComparison.Ordinal);
        Assert.Contains("every capability", Assert.Single(everything.Containers!).Risk, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Warn, server.Status);
        Assert.Equal(ChecklistStatus.Pass, ChecklistRules.Capabilities([Fact("a", _safe with { CapAdd = ["CHOWN", "NET_BIND_SERVICE"] })]).Status);
        Assert.Equal(ChecklistStatus.Unknown, ChecklistRules.Capabilities([Fact("a", null)]).Status);
    }

    // Root

    [Theory]
    [InlineData("", ChecklistStatus.Warn)]
    [InlineData("0", ChecklistStatus.Warn)]
    [InlineData("root", ChecklistStatus.Warn)]
    [InlineData("0:0", ChecklistStatus.Warn)]
    [InlineData("root:root", ChecklistStatus.Warn)]
    [InlineData("1000", ChecklistStatus.Pass)]
    [InlineData("node", ChecklistStatus.Pass)]
    [InlineData("1000:0", ChecklistStatus.Pass)]
    public void Root_is_worth_fixing(string user, ChecklistStatus expected) =>
        Assert.Equal(expected, ChecklistRules.RootUser([Fact("a", _safe with { User = user })]).Status);

    [Fact]
    public void Root_taking_connections_from_anywhere_fails()
    {
        var item = ChecklistRules.RootUser([Fact("a", _safe with { User = string.Empty, Bindings = [Every(8080, 80)] })]);
        var stopped = ChecklistRules.RootUser([Fact("a", _safe with { User = string.Empty, Bindings = [Every(8080, 80)] }, running: false)]);

        Assert.Equal("container-root", item.Id);
        Assert.Equal(1, item.Weight);
        Assert.Equal(ChecklistStatus.Fail, item.Status);
        var row = Assert.Single(item.Containers!);
        Assert.Contains("8080/tcp", row.Risk, StringComparison.Ordinal);
        Assert.Contains("+    user: \"1000:1000\"", row.HowToFix, StringComparison.Ordinal);
        Assert.Equal(ChecklistStatus.Warn, stopped.Status);
        Assert.Equal(ChecklistStatus.Unknown, ChecklistRules.RootUser([Fact("a", null)]).Status);
    }

    // Docker missing, unreadable, and the list as a whole

    [Fact]
    public void Without_docker_every_container_item_passes_and_unread_docker_is_unknown()
    {
        Assert.All(ContainerItems([], dockerMissing: true), item =>
        {
            Assert.Equal(ChecklistStatus.Pass, item.Status);
            Assert.Contains("Docker is not installed", item.Detail, StringComparison.Ordinal);
        });
        Assert.All(ContainerItems(null), item => Assert.Equal(ChecklistStatus.Unknown, item.Status));
    }

    private static ChecklistItem[] ContainerItems(IReadOnlyList<ContainerFact>? containers, bool dockerMissing = false) =>
    [
        ChecklistRules.ContainerPorts(containers, dockerMissing),
        ChecklistRules.DockerSocket(containers, dockerMissing),
        ChecklistRules.HostAccess(containers, dockerMissing),
        ChecklistRules.Capabilities(containers, dockerMissing),
        ChecklistRules.RootUser(containers, dockerMissing),
    ];

    private static ChecklistFacts InOrder(IReadOnlyList<ContainerFact>? containers, IReadOnlyList<ChecklistIgnoreInfo>? ignores = null, ExposureInventory? exposure = null) => new()
    {
        Firewall = new(FirewallBackendKind.Ufw, true, true, FirewallPolicy.Deny, FirewallPolicy.Allow, true, [], [], new SshPortsInfo([22]), 60, Now),
        Ssh = new(false, false, true, "prohibit-password", true),
        Updates = new UpdatesInfo("apt", [], 0, new AutoUpdatesInfo(true, true, true, "unattended-upgrades"), RebootRequired: false),
        Exposure = exposure ?? new ExposureInventory([], [], true, Now),
        SshPorts = [22],
        Certificates = [],
        Owners = [new OwnerFact("maria", TwoFactor: true, Disabled: false, Current: true)],
        CoreVersion = "1.2.0",
        AvailableCoreVersion = "1.2.0",
        Containers = containers,
        Ignores = ignores ?? [],
        NowUnixMs = Now,
    };

    [Fact]
    public void The_five_items_join_the_list_with_their_weights_in_the_score()
    {
        var clean = ChecklistRules.Build(InOrder([Fact("shop-api-1", _safe)]));
        // Privileged (fail, weight 2) and root (warn, weight 1): 29 in all, 53 of 58 halves earned.
        var risky = ChecklistRules.Build(InOrder([Fact("shop-api-1", _safe with { Privileged = true, User = string.Empty })]));

        Assert.Equal(14, clean.Items.Length);
        Assert.Equal(100, clean.Score);
        Assert.Equal(
            ["container-ports", "container-docker-socket", "container-host-access", "container-capabilities", "container-root"],
            clean.Items.Where(item => item.Id.StartsWith("container-", StringComparison.Ordinal)).Select(item => item.Id));
        Assert.Equal(91, risky.Score);
    }

    [Fact]
    public void A_docker_port_counts_once_in_the_new_item_not_in_public_ports_as_well()
    {
        var exposure = new ExposureInventory(
            [],
            [new ContainerPortInfo("c1", "shop-db-1", "postgres:17", FirewallProtocol.Tcp, "0.0.0.0", 5432, 5432, ExposureScope.Public, ExposureFirewall.Bypassed)],
            true,
            Now);
        var judged = ChecklistRules.Build(InOrder([Fact("shop-db-1", _safe with { Bindings = [Every(5432, 5432)] })], exposure: exposure));
        var unread = ChecklistRules.Build(InOrder(null, exposure: exposure));

        Assert.Equal(ChecklistStatus.Pass, judged.Items.Single(item => item.Id == "exposure").Status);
        Assert.Equal(ChecklistStatus.Fail, judged.Items.Single(item => item.Id == "container-ports").Status);
        Assert.Equal(ChecklistStatus.Fail, unread.Items.Single(item => item.Id == "exposure").Status);
    }

    // Ignoring

    private static ChecklistIgnoreInfo Ignore(string itemId, string subject, long id = 1) =>
        new(id, itemId, subject, "Portainer manages the other apps on purpose.", "maria", Now - 1000);

    [Fact]
    public void An_ignored_container_is_marked_and_the_rest_decide_the_item()
    {
        var containers = new[]
        {
            Fact("ops-portainer-1", _safe, mounts: [Bind("/var/run/docker.sock", "/var/run/docker.sock")], project: "ops", service: "portainer"),
            Fact("shop-api-1", _safe, mounts: [Bind("/var/run/docker.sock", "/var/run/docker.sock")], running: false),
        };
        var checklist = ChecklistRules.Build(InOrder(containers, [Ignore("container-docker-socket", "ops/portainer")]));
        var item = checklist.Items.Single(i => i.Id == "container-docker-socket");

        Assert.Equal(ChecklistStatus.Warn, item.Status);
        Assert.False(item.Ignored);
        var portainer = Assert.Single(item.Containers!, row => row.Name == "ops-portainer-1");
        Assert.Equal("Portainer manages the other apps on purpose.", portainer.Ignore?.Reason);
        Assert.Null(Assert.Single(item.Containers!, row => row.Name == "shop-api-1").Ignore);
        Assert.Equal(["shop-api-1"], item.Targets);
    }

    [Fact]
    public void An_item_whose_problems_are_all_ignored_keeps_its_status_faded_and_leaves_the_score()
    {
        var containers = new[] { Fact("ops-portainer-1", _safe, mounts: [Bind("/var/run/docker.sock", "/var/run/docker.sock")], project: "ops", service: "portainer") };
        var checklist = ChecklistRules.Build(InOrder(containers, [Ignore("container-docker-socket", "ops/portainer")]));
        var item = checklist.Items.Single(i => i.Id == "container-docker-socket");

        Assert.Equal(ChecklistStatus.Fail, item.Status);
        Assert.True(item.Ignored);
        Assert.Equal(100, checklist.Score);
    }

    [Fact]
    public void A_whole_item_can_be_ignored_and_an_ignore_for_something_gone_does_nothing()
    {
        var facts = InOrder([Fact("shop-api-1", _safe)], [Ignore("reboot", string.Empty, 1), Ignore("container-docker-socket", "gone/service", 2)]) with { RebootRequired = true };
        var checklist = ChecklistRules.Build(facts);
        var reboot = checklist.Items.Single(i => i.Id == "reboot");

        Assert.Equal(ChecklistStatus.Warn, reboot.Status);
        Assert.True(reboot.Ignored);
        Assert.Equal(1, reboot.Ignore?.Id);
        Assert.Equal(100, checklist.Score);
        Assert.False(checklist.Items.Single(i => i.Id == "container-docker-socket").Ignored);
    }

    [Fact]
    public void Ignoring_a_passing_item_changes_nothing()
    {
        var checklist = ChecklistRules.Build(InOrder([], [Ignore("firewall", string.Empty)]));

        Assert.False(checklist.Items.Single(i => i.Id == "firewall").Ignored);
    }
}
