using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.Blocklists;

/// <summary>
/// A source for the app (T039): what it is comes from its definition, how it stands from its row
/// and the last filter, worked out by the caller. The key header is a name, never a key, and the
/// feeds stay in the core; the key itself is not within reach of this mapper.
/// </summary>
[Mapper]
internal static partial class BlocklistMapper
{
    [MapperIgnoreSource(nameof(BlocklistSource.KeyHeader))]
    [MapperIgnoreSource(nameof(BlocklistSource.Feeds))]
    public static partial BlocklistSourceInfo ToInfo(
        BlocklistSource source,
        bool hasKey,
        bool enabled,
        BlocklistState state,
        int entries,
        int inUse,
        BlocklistDropCount[] leftOut,
        long? updatedAtUnixMs,
        long? checkedAtUnixMs,
        string? error,
        long? failingSinceUnixMs,
        string? enabledBy);
}
