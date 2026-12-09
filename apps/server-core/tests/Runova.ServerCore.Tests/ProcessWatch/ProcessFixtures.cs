using System.Net;
using Runova.ServerCore.ProcessWatch;

namespace Runova.ServerCore.Tests.ProcessWatch;

/// <summary>Process tables as /proc would give them, small enough to read in a test.</summary>
internal static class ProcessFixtures
{
    /// <summary>A web container's full id, as its cgroup names it.</summary>
    public static readonly string WebBox = new('a', 64);

    /// <summary>A second container.</summary>
    public static readonly string Api = new('b', 64);

    /// <summary>containerd-shim on the host: the parent of every container's first process and of docker exec.</summary>
    public const int Shim = 900;

    /// <summary>A process. Exe defaults to /usr/bin/&lt;comm&gt;, argv to the comm alone.</summary>
    public static ProcEntry P(
        int pid,
        int parent,
        string comm,
        string[]? argv = null,
        string? exe = null,
        string? container = null,
        long start = 0,
        long cpu = 0,
        bool deleted = false,
        int uid = 33,
        ProcConnection[]? connections = null) =>
        new(
            pid,
            parent,
            comm,
            argv ?? [comm],
            exe ?? "/usr/bin/" + comm,
            deleted,
            uid,
            uid == 0 ? "root" : "www-data",
            start == 0 ? 1_000 + pid : start,
            cpu,
            container,
            connections ?? [],
            ArgvTruncated: false);

    /// <summary>The host's own processes every table starts with: systemd, dockerd and a shim.</summary>
    public static List<ProcEntry> Host() =>
    [
        P(1, 0, "systemd", ["/sbin/init"], "/usr/lib/systemd/systemd", uid: 0),
        P(500, 1, "dockerd", ["/usr/bin/dockerd", "-H", "fd://"], uid: 0),
        P(Shim, 1, "containerd-shim", ["/usr/bin/containerd-shim-runc-v2", "-namespace", "moby"], uid: 0),
    ];

    /// <summary>php-fpm's master and two workers in the web container.</summary>
    public static List<ProcEntry> PhpFpm(string? container = null)
    {
        container ??= WebBox;
        return
        [
            P(1001, Shim, "php-fpm8.2", ["php-fpm: master process (/usr/local/etc/php-fpm.conf)"], "/usr/local/sbin/php-fpm", container, uid: 0),
            P(1002, 1001, "php-fpm8.2", ["php-fpm: pool www"], "/usr/local/sbin/php-fpm", container),
            P(1003, 1001, "php-fpm8.2", ["php-fpm: pool www"], "/usr/local/sbin/php-fpm", container),
        ];
    }

    public static ProcessTree Tree(params IEnumerable<ProcEntry>[] parts) => ProcessTree.Build([.. Host(), .. parts.SelectMany(part => part)]);

    public static ProcConnection To(string address, int port, bool established = true) =>
        new(new IPEndPoint(IPAddress.Parse("172.20.0.5"), 41_000), new IPEndPoint(IPAddress.Parse(address), port), established);
}
