using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Traffic;

/// <summary>Earlier automatic blocks (T034) as the app lists them beside a block.</summary>
[Mapper(RequiredMappingStrategy = RequiredMappingStrategy.Target)]
internal static partial class BlockHistoryMapper
{
    [MapProperty(nameof(BlockHistory.StartedAt), nameof(BlockHistoryInfo.StartedAtUnixMs))]
    [MapProperty(nameof(BlockHistory.EndedAt), nameof(BlockHistoryInfo.EndedAtUnixMs))]
    public static partial BlockHistoryInfo ToInfo(BlockHistory row);
}
