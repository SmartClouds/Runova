using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Traffic;

/// <summary>Which offence a block is, and the earlier ones that still count, for the app's lists.</summary>
internal sealed record BlockOffences(int Offence, BlockHistoryInfo[] Earlier)
{
    public static readonly BlockOffences None = new(0, []);
}

/// <summary>
/// The history of automatic blocks (T034), shared by <see cref="AddressBlocks"/> and the SSH guard's
/// blocks. Each source counts its own offences. Every call works inside the caller's context, so it
/// runs under the caller's lock with the rest of the change.
/// </summary>
internal static class BlockHistoryStore
{
    /// <summary>
    /// The auto-block settings as saved, for their ladder; the defaults when traffic was never set
    /// up. The SSH guard reads its ladder from here too (one ladder per server).
    /// </summary>
    public static async Task<AutoBlockSettings> SettingsAsync(CoreDbContext db, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        var row = await db.TrafficSettings.AsNoTracking().FirstOrDefaultAsync(s => s.Id == TrafficSetting.SingletonId, cancellationToken);
        return TrafficMapper.ToAutoBlock(row ?? new TrafficSetting());
    }

    /// <summary>The next offence of each network: one more than its unforgiven blocks that began within the lookback.</summary>
    public static async Task<Dictionary<string, int>> NextOffencesAsync(
        CoreDbContext db,
        BlockSource source,
        IReadOnlyCollection<string> networks,
        TimeProvider time,
        int lookbackDays,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(networks);
        var since = BlockLadder.Since(time, lookbackDays);
        var starts = networks.Count == 0
            ? []
            : await db.BlockHistory.AsNoTracking()
                .Where(h => h.Source == source && networks.Contains(h.Network) && h.ForgivenAt == null && h.StartedAt > since)
                .Select(h => new { h.Network, h.StartedAt })
                .ToListAsync(cancellationToken);
        return networks.Distinct(StringComparer.Ordinal).ToDictionary(
            network => network,
            network => BlockLadder.Offence(starts.Where(s => s.Network == network).Select(s => s.StartedAt), time, lookbackDays),
            StringComparer.Ordinal);
    }

    /// <summary>Records an automatic block as it is made.</summary>
    public static void Add(CoreDbContext db, BlockSource source, string network, AttackKind? kind, string reason, int offence, long startedAt, long? endsAt)
    {
        ArgumentNullException.ThrowIfNull(db);
        db.BlockHistory.Add(new BlockHistory
        {
            Network = network,
            Source = source,
            Kind = kind,
            Reason = reason,
            Offence = offence,
            StartedAt = startedAt,
            EndedAt = endsAt,
        });
    }

    /// <summary>
    /// For each block (its network and when it began), which offence it is and its earlier blocks
    /// that still count, newest first. A block made by hand, or one whose history is gone, is
    /// offence 0.
    /// </summary>
    public static async Task<Dictionary<(string Network, long CreatedAt), BlockOffences>> OffencesAsync(
        CoreDbContext db,
        BlockSource source,
        IReadOnlyCollection<(string Network, long CreatedAt)> blocks,
        TimeProvider time,
        int lookbackDays,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(blocks);
        if (blocks.Count == 0)
        {
            return [];
        }

        var since = BlockLadder.Since(time, lookbackDays);
        var networks = blocks.Select(b => b.Network).Distinct(StringComparer.Ordinal).ToList();
        var rows = await db.BlockHistory.AsNoTracking()
            .Where(h => h.Source == source && networks.Contains(h.Network) && h.ForgivenAt == null)
            .ToListAsync(cancellationToken);
        var result = new Dictionary<(string Network, long CreatedAt), BlockOffences>();
        foreach (var block in blocks.Distinct())
        {
            var mine = rows.Where(h => h.Network == block.Network).ToList();
            var own = mine.Where(h => h.StartedAt == block.CreatedAt).MaxBy(h => h.Id);
            var earlier = mine
                .Where(h => h.StartedAt < block.CreatedAt && h.StartedAt > since)
                .OrderByDescending(h => h.StartedAt)
                .ThenByDescending(h => h.Id)
                .Select(BlockHistoryMapper.ToInfo)
                .ToArray();
            result[block] = new BlockOffences(own?.Offence ?? 0, earlier);
        }

        return result;
    }

    /// <summary>Ends the network's blocks that run past <paramref name="at"/> (let in early, or replaced by a block made by hand). The count stays.</summary>
    public static Task<int> EndAsync(CoreDbContext db, BlockSource source, string network, long at, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        return db.BlockHistory
            .Where(h => h.Source == source && h.Network == network && (h.EndedAt == null || h.EndedAt > at))
            .ExecuteUpdateAsync(update => update.SetProperty(h => h.EndedAt, at), cancellationToken);
    }

    /// <summary>Forgives every earlier block of the network, so its next offence is the first again.</summary>
    public static Task<int> ForgiveAsync(CoreDbContext db, BlockSource source, string network, long at, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        return db.BlockHistory
            .Where(h => h.Source == source && h.Network == network && h.ForgivenAt == null)
            .ExecuteUpdateAsync(update => update.SetProperty(h => h.ForgivenAt, at), cancellationToken);
    }

    /// <summary>Deletes blocks of the source that began before the lookback and have ended; a block still in force keeps its row.</summary>
    public static Task<int> PruneAsync(CoreDbContext db, BlockSource source, TimeProvider time, int lookbackDays, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(db);
        var since = BlockLadder.Since(time, lookbackDays);
        var now = time.GetUtcNow().ToUnixTimeMilliseconds();
        return db.BlockHistory
            .Where(h => h.Source == source && h.StartedAt <= since && h.EndedAt != null && h.EndedAt <= now)
            .ExecuteDeleteAsync(cancellationToken);
    }
}
