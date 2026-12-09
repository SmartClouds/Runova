using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.ServerChanges;

/// <summary>The Server changes rows and the app's records (T037). No row holds a key or anything from /etc/shadow.</summary>
[Mapper]
internal static partial class ServerChangesMapper
{
    /// <summary>A change as the check found it, kept as a row with its detail and when it was seen.</summary>
    [MapperIgnoreTarget(nameof(ServerChangeRecord.Id))]
    [MapperIgnoreTarget(nameof(ServerChangeRecord.ResolvedAt))]
    [MapperIgnoreTarget(nameof(ServerChangeRecord.ResolvedBy))]
    [MapperIgnoreTarget(nameof(ServerChangeRecord.Note))]
    [MapperIgnoreTarget(nameof(ServerChangeRecord.Alerted))]
    [MapperIgnoreSource(nameof(DetectedChange.Before))]
    [MapperIgnoreSource(nameof(DetectedChange.After))]
    [MapperIgnoreSource(nameof(DetectedChange.Item))]
    [MapProperty(nameof(DetectedChange.Key), nameof(ServerChangeRecord.ItemKey))]
    public static partial ServerChangeRecord ToRecord(DetectedChange change, byte[] detail, ServerChangeStatus status, long detectedAt, long lastSeenAt);

    /// <summary>A change for the app, with the lines for its diff and its key's facts worked out by the caller.</summary>
    [MapperIgnoreSource(nameof(ServerChangeRecord.Source))]
    [MapperIgnoreSource(nameof(ServerChangeRecord.ItemKey))]
    [MapperIgnoreSource(nameof(ServerChangeRecord.Detail))]
    [MapperIgnoreSource(nameof(ServerChangeRecord.Alerted))]
    [MapProperty(nameof(ServerChangeRecord.DetectedAt), nameof(ServerChangeInfo.DetectedAtUnixMs))]
    [MapProperty(nameof(ServerChangeRecord.LastSeenAt), nameof(ServerChangeInfo.LastSeenAtUnixMs))]
    [MapProperty(nameof(ServerChangeRecord.ResolvedAt), nameof(ServerChangeInfo.ResolvedAtUnixMs))]
    public static partial ServerChangeInfo ToInfo(ServerChangeRecord row, string[] before, string[] after, bool canUndo, ServerKeyInfo? key);

    /// <summary>A readable key line's facts for the app: never the key, and never the hash of its line.</summary>
    [MapperIgnoreSource(nameof(ServerKeyFacts.LineHash))]
    [MapperIgnoreSource(nameof(ServerKeyFacts.LineNumber))]
    [MapperIgnoreSource(nameof(ServerKeyFacts.Unreadable))]
    [MapProperty(nameof(ServerKeyFacts.Type), nameof(ServerKeyInfo.Type), Use = nameof(Known))]
    [MapProperty(nameof(ServerKeyFacts.Fingerprint), nameof(ServerKeyInfo.Fingerprint), Use = nameof(Known))]
    public static partial ServerKeyInfo ToKeyInfo(ServerKeyFacts facts, string file);

    /// <summary>A watched place for the empty state.</summary>
    [MapperIgnoreSource(nameof(WatchedSource.Id))]
    [MapperIgnoreSource(nameof(WatchedSource.IsWalk))]
    [MapProperty(nameof(WatchedSource.Shown), nameof(WatchedPlaceInfo.Paths))]
    public static partial WatchedPlaceInfo ToPlace(WatchedSource source);

    private static string Known(string? value) => value ?? "?";
}
