using System.Net;
using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>The process watch's processes, evidence rows and the app's records (T038). Arguments stay arrays: nothing joins them into text.</summary>
[Mapper]
internal static partial class ProcessWatchMapper
{
    /// <summary>A process for the app, with what the table alone does not say worked out by the caller.</summary>
    [MapProperty(nameof(ProcEntry.Comm), nameof(ProcessNodeInfo.Name))]
    public static partial ProcessNodeInfo ToNode(ProcEntry process, double? cpuPercent, long startedAtUnixMs, bool main, ProcessReasonInfo[] reasons);

    [MapProperty(nameof(ProcConnection.Local), nameof(ProcessConnectionInfo.Local), Use = nameof(Endpoint))]
    [MapProperty(nameof(ProcConnection.Remote), nameof(ProcessConnectionInfo.Remote), Use = nameof(Endpoint))]
    public static partial ProcessConnectionInfo ToConnection(ProcConnection connection);

    /// <summary>A new evidence row for a flagged process.</summary>
    [MapperIgnoreTarget(nameof(ProcessEvidenceRecord.Id))]
    [MapperIgnoreTarget(nameof(ProcessEvidenceRecord.ReviewedBy))]
    [MapperIgnoreTarget(nameof(ProcessEvidenceRecord.ReviewedAt))]
    [MapperIgnoreTarget(nameof(ProcessEvidenceRecord.Note))]
    [MapperIgnoreTarget(nameof(ProcessEvidenceRecord.Alerted))]
    public static partial ProcessEvidenceRecord ToRecord(
        ProcEntry process,
        string resource,
        string? containerName,
        string? stack,
        string processName,
        string signature,
        string reasonsJson,
        byte[] snapshotJson,
        long firstSeenAt,
        long lastSeenAt,
        int occurrences,
        ProcessEvidenceStatus status);

    /// <summary>A row for the app: its reasons and snapshot read back by the caller, and whether that process still runs.</summary>
    [MapProperty(nameof(ProcessEvidenceRecord.FirstSeenAt), nameof(ProcessEvidenceInfo.FirstSeenAtUnixMs))]
    [MapProperty(nameof(ProcessEvidenceRecord.LastSeenAt), nameof(ProcessEvidenceInfo.LastSeenAtUnixMs))]
    [MapProperty(nameof(ProcessEvidenceRecord.ReviewedAt), nameof(ProcessEvidenceInfo.ReviewedAtUnixMs))]
    public static partial ProcessEvidenceInfo ToInfo(ProcessEvidenceRecord row, ProcessReasonInfo[] reasons, bool stillRunning, ProcessTreeInfo? snapshot);

    private static string Endpoint(IPEndPoint endpoint) => endpoint.ToString();
}
