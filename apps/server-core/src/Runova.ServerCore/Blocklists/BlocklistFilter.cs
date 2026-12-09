using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Blocklists;

/// <summary>What must never be refused because a list says so.</summary>
internal sealed record BlocklistExclusions(IReadOnlyCollection<IpNetwork> Cloudflare, IReadOnlyCollection<IpNetwork> Allowlist, IReadOnlyCollection<IpKey> AppAddresses);

/// <summary>One source's stored entries, canonical networks.</summary>
internal sealed record BlocklistInput(string SourceId, IReadOnlyList<string> Entries);

/// <summary>How many of a source's entries nginx uses, and how many were kept out, by reason.</summary>
internal sealed record BlocklistSourceCount(int Used, IReadOnlyDictionary<BlocklistDrop, int> Dropped);

/// <summary>The networks for lists.conf, each once in order, and the counts per source.</summary>
internal sealed record BlocklistFiltered(IReadOnlyList<string> Networks, IReadOnlyDictionary<string, BlocklistSourceCount> Sources);

/// <summary>
/// Keeps out of nginx what a shared list must never make it refuse (T039). An entry goes when it
/// is wider than <see cref="AddressBlocks.MinIpv4Prefix"/> or <see cref="AddressBlocks.MinIpv6Prefix"/>,
/// or overlaps a reserved range, Cloudflare's ranges or the allowlist, either way round, or holds
/// an address an app is connected from. FireHOL level1 holds the bogons (10.0.0.0/8, 224.0.0.0/3
/// and so on) on purpose, so this is not only a safeguard against a broken list.
/// </summary>
internal static class BlocklistFilter
{
    /// <summary>IANA's special-purpose ranges, both families, and multicast and the reserved 240/4.</summary>
    public static IReadOnlyList<IpNetwork> Reserved { get; } = Networks(
        "0.0.0.0/8",
        "10.0.0.0/8",
        "100.64.0.0/10",
        "127.0.0.0/8",
        "169.254.0.0/16",
        "172.16.0.0/12",
        "192.0.0.0/24",
        "192.0.2.0/24",
        "192.31.196.0/24",
        "192.52.193.0/24",
        "192.88.99.0/24",
        "192.168.0.0/16",
        "192.175.48.0/24",
        "198.18.0.0/15",
        "198.51.100.0/24",
        "203.0.113.0/24",
        "224.0.0.0/4",
        "240.0.0.0/4",
        "::/96",
        "64:ff9b::/96",
        "64:ff9b:1::/48",
        "100::/64",
        "2001::/23",
        "2001:db8::/32",
        "2002::/16",
        "3fff::/20",
        "5f00::/16",
        "fc00::/7",
        "fe80::/10",
        "fec0::/10",
        "ff00::/8");

    /// <summary>Why the network must not go to nginx, or null when it may.</summary>
    public static BlocklistDrop? Reason(IpNetwork network, BlocklistExclusions exclusions)
    {
        ArgumentNullException.ThrowIfNull(exclusions);
        if (network.Prefix < (network.Base.IsV4 ? AddressBlocks.MinIpv4Prefix : AddressBlocks.MinIpv6Prefix))
        {
            return BlocklistDrop.TooWide;
        }

        if (Reserved.Any(network.Overlaps))
        {
            return BlocklistDrop.Reserved;
        }

        if (exclusions.Cloudflare.Any(network.Overlaps))
        {
            return BlocklistDrop.Cloudflare;
        }

        if (exclusions.Allowlist.Any(network.Overlaps))
        {
            return BlocklistDrop.Allowlisted;
        }

        return exclusions.AppAddresses.Any(network.Contains) ? BlocklistDrop.AppAddress : null;
    }

    /// <summary>Filters every source's entries; a network two sources hold counts for both and is written once.</summary>
    public static BlocklistFiltered Apply(IEnumerable<BlocklistInput> lists, BlocklistExclusions exclusions)
    {
        ArgumentNullException.ThrowIfNull(lists);
        ArgumentNullException.ThrowIfNull(exclusions);
        var networks = new SortedSet<string>(StringComparer.Ordinal);
        var sources = new Dictionary<string, BlocklistSourceCount>(StringComparer.Ordinal);
        var verdicts = new Dictionary<string, BlocklistDrop?>(StringComparer.Ordinal);
        foreach (var list in lists)
        {
            var used = 0;
            var dropped = new Dictionary<BlocklistDrop, int>();
            foreach (var entry in list.Entries)
            {
                if (!verdicts.TryGetValue(entry, out var reason))
                {
                    reason = BlocklistParsers.Entry(entry) == entry && IpNetwork.TryParse(entry, out var network)
                        ? Reason(network, exclusions)
                        : BlocklistDrop.Unreadable;
                    verdicts[entry] = reason;
                }

                if (reason is { } drop)
                {
                    dropped[drop] = dropped.GetValueOrDefault(drop) + 1;
                    continue;
                }

                used++;
                networks.Add(entry);
            }

            sources[list.SourceId] = new BlocklistSourceCount(used, dropped);
        }

        return new BlocklistFiltered([.. networks], sources);
    }

    private static IpNetwork[] Networks(params string[] texts) =>
        [.. texts.Select(text => IpNetwork.TryParse(text, out var network) ? network : throw new InvalidOperationException($"'{text}' is not a network."))];
}
