using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Traffic;

/// <summary>Trap paths (T035) as the detector matches them and as the app lists them, with what they caught.</summary>
[Mapper(RequiredMappingStrategy = RequiredMappingStrategy.Target)]
internal static partial class TrapMapper
{
    public static partial TrapRule ToRule(TrapPath row);

    [MapProperty(nameof(TrapPath.CreatedAt), nameof(TrapInfo.CreatedAtUnixMs))]
    public static partial TrapInfo ToInfo(TrapPath row, int caught, long? lastCaughtAtUnixMs);

    /// <summary>An address a trap caught, from its attack event; path is the first one it asked for.</summary>
    [MapProperty(nameof(AttackEvent.Id), nameof(TrapCatchInfo.AttackId))]
    [MapProperty(nameof(AttackEvent.LastSeenAt), nameof(TrapCatchInfo.AtUnixMs))]
    public static partial TrapCatchInfo ToCatch(AttackEvent row, string path);
}
