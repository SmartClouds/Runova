using Docker.DotNet.Models;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Docker;
using VolumeInfo = Runova.ServerCore.Contracts.VolumeInfo;

namespace Runova.ServerCore.Tests.Mapping;

/// <summary>The engine's list and info responses as the core's own types.</summary>
public sealed class DockerMappingTests
{
    [Fact]
    public void An_image_loses_the_placeholders_of_an_untagged_one()
    {
        var created = new DateTime(2026, 1, 2, 3, 4, 5, DateTimeKind.Utc);
        var image = new ImagesListResponse
        {
            ID = "sha256:1",
            RepoTags = ["<none>:<none>", "shop:2"],
            RepoDigests = ["<none>@<none>", "shop@sha256:3"],
            Created = created,
            Size = 4_096,
        };

        var info = DockerMapping.ToInfo(image, 2);

        Assert.Equal("sha256:1", info.Id);
        Assert.Equal(["shop:2"], info.Tags);
        Assert.Equal(["shop@sha256:3"], info.Digests);
        Assert.Equal(new DateTimeOffset(created).ToUnixTimeMilliseconds(), info.CreatedAtUnixMs);
        Assert.Equal(4_096, info.SizeBytes);
        Assert.Equal(2, info.Containers);
        Assert.Empty(DockerMapping.ToInfo(new ImagesListResponse { ID = "sha256:4" }, 0).Tags);
    }

    [Fact]
    public void A_volume_has_a_size_only_when_the_engine_measured_it()
    {
        var volume = new VolumeResponse
        {
            Name = "shop_data",
            Driver = "nfs",
            Mountpoint = "/var/lib/docker/volumes/shop_data/_data",
            CreatedAt = "2026-01-02T03:04:05Z",
            UsageData = new UsageData { Size = 2_048 },
            Labels = new Dictionary<string, string> { [DockerMapping.ProjectLabel] = "shop" },
        };

        var info = DockerMapping.ToInfo(volume, 1);

        Assert.Equal(
            new VolumeInfo("shop_data", "nfs", "/var/lib/docker/volumes/shop_data/_data", 1, DockerTime.ToUnixMs("2026-01-02T03:04:05Z"), 2_048, "shop"),
            info);
        Assert.NotNull(info.CreatedAtUnixMs);

        var bare = DockerMapping.ToInfo(new VolumeResponse { Name = "x", Driver = null!, Mountpoint = null!, UsageData = new UsageData { Size = -1 } }, 0);
        Assert.Equal(new VolumeInfo("x", "local", string.Empty, 0), bare);
    }

    [Fact]
    public void A_network_knows_the_three_docker_makes_itself()
    {
        var network = new NetworkResponse
        {
            ID = "n1",
            Name = "bridge",
            Driver = "bridge",
            Scope = "swarm",
            Internal = true,
            IPAM = new IPAM { Config = [new IPAMConfig { Subnet = "172.17.0.0/16" }, new IPAMConfig { Subnet = string.Empty }] },
            Labels = new Dictionary<string, string> { [DockerMapping.ProjectLabel] = "shop" },
        };

        Assert.Equal(
            "n1|bridge|bridge|swarm|True|True|172.17.0.0/16|3|shop",
            Flat(DockerMapping.ToInfo(network, 3)));
        Assert.Equal(
            "n2|shop_default||local|False|False||0|",
            Flat(DockerMapping.ToInfo(new NetworkResponse { ID = "n2", Name = "shop_default", Driver = null!, Scope = null! }, 0)));
    }

    [Fact]
    public void The_engine_info_keeps_only_what_the_engine_gave()
    {
        var info = new SystemInfoResponse
        {
            Driver = "overlay2",
            CgroupVersion = "2",
            NCPU = 4,
            MemTotal = 8_000_000_000,
            DriverStatus = [["Backing Filesystem", "extfs"], ["Supports d_type", "true"]],
        };

        Assert.Equal(new EngineInfo("overlay2", 2, 4, 8_000_000_000, "extfs"), DockerMapping.ToInfo(info));
        Assert.Equal(new EngineInfo(null, null), DockerMapping.ToInfo(new SystemInfoResponse { Driver = string.Empty, CgroupVersion = "v?", DriverStatus = [["Backing Filesystem", string.Empty]] }));
    }

    [Fact]
    public void Pull_progress_and_environment_variables_copy_across()
    {
        var progress = DockerMapping.ToProgress(new JSONMessage
        {
            ID = "layer1",
            Status = "Downloading",
            Progress = new JSONProgress { Current = 10, Total = 20 },
            Error = new JSONError { Message = "denied" },
        });

        Assert.Equal(new PullProgress("layer1", "Downloading", 10, 20, "denied"), progress);
        Assert.Equal(new PullProgress(null, "Pulling fs layer", null, null, null), DockerMapping.ToProgress(new JSONMessage { Status = "Pulling fs layer" }));
        Assert.Equal(new ContainerEnvVariable("TOKEN", "abc"), DockerMapping.ToVariable(new KeyValuePair<string, string>("TOKEN", "abc")));
    }

    [Fact]
    public void Hardening_reads_what_lets_a_container_reach_past_itself()
    {
        var host = new HostConfig
        {
            Privileged = true,
            NetworkMode = "host",
            PidMode = "host",
            CapAdd = ["SYS_ADMIN", " ", "CAP_NET_ADMIN"],
            PortBindings = new Dictionary<string, IList<PortBinding>>
            {
                ["8443/tcp"] = [new PortBinding { HostIP = "", HostPort = "18443" }, new PortBinding { HostIP = "::", HostPort = "18443" }],
                ["53/udp"] = [new PortBinding { HostIP = "10.0.0.5", HostPort = "" }],
                ["8080/tcp"] = [new PortBinding { HostIP = "127.0.0.1", HostPort = "18080" }],
                ["9000/tcp"] = [],
                ["nonsense"] = [new PortBinding { HostIP = "", HostPort = "1" }],
            },
        };

        var hardening = DockerMapping.ToHardening(host, "0:0");

        Assert.True(hardening.Privileged);
        Assert.Equal("host", hardening.NetworkMode);
        Assert.Equal("host", hardening.PidMode);
        Assert.Equal(["SYS_ADMIN", "CAP_NET_ADMIN"], hardening.CapAdd);
        Assert.Equal("0:0", hardening.User);
        Assert.Equal(
            [
                new HardeningBinding(53, "udp", "10.0.0.5", null),
                new HardeningBinding(8080, "tcp", "127.0.0.1", 18080),
                new HardeningBinding(8443, "tcp", string.Empty, 18443),
                new HardeningBinding(8443, "tcp", "::", 18443),
            ],
            hardening.Bindings);
    }

    [Fact]
    public void Hardening_takes_older_and_newer_engines_alike()
    {
        // Older engines send null where newer ones send [] or {}, and leave the modes out.
        var sparse = DockerMapping.ToHardening(new HostConfig { CapAdd = null, PortBindings = null, NetworkMode = null!, PidMode = null! }, string.Empty);
        var empty = DockerMapping.ToHardening(new HostConfig { CapAdd = [], PortBindings = new Dictionary<string, IList<PortBinding>>(), NetworkMode = "bridge", PidMode = string.Empty }, "node");

        Assert.False(sparse.Privileged);
        Assert.Empty(sparse.CapAdd);
        Assert.Empty(sparse.Bindings);
        Assert.Equal(string.Empty, sparse.NetworkMode);
        Assert.Equal(string.Empty, sparse.PidMode);
        Assert.Empty(empty.CapAdd);
        Assert.Empty(empty.Bindings);
        Assert.Equal("node", empty.User);
    }

    [Fact]
    public void An_inspection_without_its_host_config_has_no_hardening_to_judge()
    {
        var withoutHost = new ContainerInspectResponse { ID = "abc", Name = "/x", Config = new() { User = "1000" }, HostConfig = null };
        var withoutConfig = new ContainerInspectResponse { ID = "abc", Name = "/x", Config = null, HostConfig = new HostConfig { Privileged = true } };
        var whole = new ContainerInspectResponse { ID = "abc", Name = "/x", Config = new() { User = "1000" }, HostConfig = new HostConfig { Privileged = true } };

        Assert.Null(DockerMapping.Inspection(withoutHost, null).Hardening);
        Assert.Null(DockerMapping.Inspection(withoutConfig, null).Hardening);
        Assert.True(DockerMapping.Inspection(whole, null).Hardening?.Privileged);
        Assert.Equal("1000", DockerMapping.Inspection(whole, null).Hardening?.User);
    }

    private static string Flat(NetworkInfo info) =>
        string.Join('|', info.Id, info.Name, info.Driver, info.Scope, info.Internal, info.BuiltIn, string.Join(',', info.Subnets), info.Containers, info.ComposeProject);
}
