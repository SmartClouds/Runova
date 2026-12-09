namespace Runova.ServerCore.Blocklists;

/// <summary>How a feed is written, which picks its parser.</summary>
internal enum BlocklistFormat
{
    /// <summary>One address or network per line, with # or ; comments (FireHOL, AbuseIPDB's plaintext).</summary>
    PlainList,

    /// <summary>Spamhaus DROP since 2024: one JSON object per line with a "cidr", and a metadata line.</summary>
    SpamhausJson,
}

/// <summary>One file a source is downloaded from. <paramref name="Id"/> is stored with the file's validators and last good entries.</summary>
internal sealed record BlocklistFeed(string Id, string Url, BlocklistFormat Format);

/// <summary>
/// A shared list of bad addresses (T039): who runs it, a line on what it holds, where its terms
/// are, and the feeds it is downloaded from. <paramref name="KeyHeader"/> names the header a key
/// goes in for a source that needs one; the key is never part of a URL.
/// </summary>
internal sealed record BlocklistSource(
    string Id,
    string Name,
    string Operator,
    string Description,
    string Homepage,
    string Terms,
    string? KeyHeader,
    IReadOnlyList<BlocklistFeed> Feeds)
{
    public bool NeedsKey => KeyHeader is not null;
}

/// <summary>
/// The sources a server can turn on. Another one is a new entry here: an id that never changes,
/// its feeds, and a parser for their format. Every source is off until an Owner turns it on.
/// </summary>
internal static class BlocklistSources
{
    public static BlocklistSource SpamhausDrop { get; } = new(
        "spamhaus-drop",
        "Spamhaus DROP",
        "The Spamhaus Project",
        "Networks hijacked or leased by spammers and other criminals, which no legitimate traffic comes from.",
        "https://www.spamhaus.org/blocklists/do-not-route-or-peer/",
        "https://www.spamhaus.org/drop/terms/",
        KeyHeader: null,
        [
            new("spamhaus-drop-v4", "https://www.spamhaus.org/drop/drop_v4.json", BlocklistFormat.SpamhausJson),
            new("spamhaus-drop-v6", "https://www.spamhaus.org/drop/drop_v6.json", BlocklistFormat.SpamhausJson),
        ]);

    public static BlocklistSource FireHolLevel1 { get; } = new(
        "firehol-level1",
        "FireHOL level 1",
        "FireHOL, a community project",
        "Attackers and botnet servers from DShield, Feodo Tracker and Spamhaus DROP, picked for very few false alarms.",
        "https://iplists.firehol.org/?ipset=firehol_level1",
        "https://github.com/firehol/blocklist-ipsets#readme",
        KeyHeader: null,
        [new("firehol-level1", "https://raw.githubusercontent.com/firehol/blocklist-ipsets/master/firehol_level1.netset", BlocklistFormat.PlainList)]);

    public static BlocklistSource AbuseIpdb { get; } = new(
        "abuseipdb",
        "AbuseIPDB",
        "AbuseIPDB",
        "Addresses its users reported for attacks, kept only at 100% confidence. Needs an API key, which is free.",
        "https://www.abuseipdb.com/",
        "https://www.abuseipdb.com/legal",
        KeyHeader: "Key",
        [new("abuseipdb", "https://api.abuseipdb.com/api/v2/blacklist?confidenceMinimum=100&plaintext", BlocklistFormat.PlainList)]);

    public static IReadOnlyList<BlocklistSource> All { get; } = [SpamhausDrop, FireHolLevel1, AbuseIpdb];

    public static BlocklistSource? Find(string? id) => All.FirstOrDefault(source => string.Equals(source.Id, id, StringComparison.Ordinal));
}
