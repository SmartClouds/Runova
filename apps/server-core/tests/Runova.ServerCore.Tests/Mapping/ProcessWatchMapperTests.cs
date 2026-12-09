using System.Net;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.ProcessWatch;

namespace Runova.ServerCore.Tests.Mapping;

public sealed class ProcessWatchMapperTests
{
    private static readonly ProcConnection _pool = new(new IPEndPoint(IPAddress.Parse("172.20.0.3"), 48_812), new IPEndPoint(IPAddress.Parse("203.0.113.9"), 4444), true);

    private static readonly ProcEntry _shell = new(
        4242,
        4100,
        "sh",
        ["sh", "-c", "echo '$(id)'\n`x`"],
        "/bin/dash",
        false,
        33,
        "www-data",
        98_765,
        300,
        new string('a', 64),
        [_pool],
        true);

    [Fact]
    public void A_process_becomes_a_node_with_its_arguments_kept_as_an_array()
    {
        ProcessReasonInfo[] reasons = [new(ProcessRule.WebRuntimeShell, "php-fpm started a shell")];

        var node = ProcessWatchMapper.ToNode(_shell, 12.5, 1_800_000_000_000, false, reasons);

        Assert.Equal(
            (4242, 4100, 98_765L, "sh", true, (string?)"/bin/dash", false, (int?)33, (string?)"www-data", (double?)12.5, 1_800_000_000_000L, false),
            (node.Pid, node.ParentPid, node.StartTicks, node.Name, node.ArgvTruncated, node.Exe, node.ExeDeleted, node.Uid, node.User, node.CpuPercent, node.StartedAtUnixMs, node.Main));
        Assert.Equal(_shell.Argv, node.Argv);
        Assert.Same(reasons, node.Reasons);
        Assert.Equal(new ProcessConnectionInfo("172.20.0.3:48812", "203.0.113.9:4444", true), Assert.Single(node.Connections));
    }

    [Fact]
    public void An_ipv6_connection_keeps_its_brackets()
    {
        var connection = new ProcConnection(new IPEndPoint(IPAddress.Parse("2001:db8::1"), 40_000), new IPEndPoint(IPAddress.Parse("2001:db8::9"), 3333), false);

        Assert.Equal(new ProcessConnectionInfo("[2001:db8::1]:40000", "[2001:db8::9]:3333", false), ProcessWatchMapper.ToConnection(connection));
    }

    [Fact]
    public void A_flagged_process_becomes_an_open_row()
    {
        byte[] snapshot = [1, 2, 3];

        var row = ProcessWatchMapper.ToRecord(_shell, "process:shop-web-1", "shop-web-1", "shop", "sh", "sig", "[]", snapshot, 100, 200, 1, ProcessEvidenceStatus.Open);

        Assert.Equal(
            (0L, "process:shop-web-1", (string?)new string('a', 64), (string?)"shop-web-1", (string?)"shop", 4242, 98_765L, "sh", "sig", "[]", 100L, 200L, 1, ProcessEvidenceStatus.Open, (string?)null, (long?)null, (string?)null, false),
            (row.Id, row.Resource, row.ContainerId, row.ContainerName, row.Stack, row.Pid, row.StartTicks, row.ProcessName, row.Signature, row.ReasonsJson, row.FirstSeenAt, row.LastSeenAt, row.Occurrences, row.Status, row.ReviewedBy, row.ReviewedAt, row.Note, row.Alerted));
        Assert.Same(snapshot, row.SnapshotJson);
    }

    [Fact]
    public void A_row_maps_to_the_app_with_its_reasons_and_snapshot()
    {
        var row = new ProcessEvidenceRecord
        {
            Id = 7,
            Resource = "process:host",
            Pid = 800,
            StartTicks = 5,
            ProcessName = "kworker",
            Signature = "sig",
            ReasonsJson = "ignored",
            SnapshotJson = [9],
            FirstSeenAt = 10,
            LastSeenAt = 20,
            Occurrences = 3,
            Status = ProcessEvidenceStatus.Reviewed,
            ReviewedBy = "admin",
            ReviewedAt = 30,
            Note = "ours",
            Alerted = true,
        };
        ProcessReasonInfo[] reasons = [new(ProcessRule.TempExecutable, "Runs from /tmp")];
        var snapshot = new ProcessTreeInfo(null, null, [], 40, null, false);

        var info = ProcessWatchMapper.ToInfo(row, reasons, true, snapshot);

        Assert.Equal(
            (7L, "process:host", (string?)null, (string?)null, (string?)null, 800, 5L, "kworker", 10L, 20L, 3, ProcessEvidenceStatus.Reviewed, (string?)"admin", (long?)30, (string?)"ours", true),
            (info.Id, info.Resource, info.ContainerId, info.ContainerName, info.Stack, info.Pid, info.StartTicks, info.ProcessName, info.FirstSeenAtUnixMs, info.LastSeenAtUnixMs, info.Occurrences, info.Status, info.ReviewedBy, info.ReviewedAtUnixMs, info.Note, info.StillRunning));
        Assert.Same(reasons, info.Reasons);
        Assert.Same(snapshot, info.Snapshot);
    }
}
