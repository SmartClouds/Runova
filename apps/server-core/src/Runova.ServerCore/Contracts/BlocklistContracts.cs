using Tapper;

namespace Runova.ServerCore.Contracts;

// Shared blocklists (T039). The core downloads well-known lists of bad addresses itself, keeps out
// what must never be refused, and has nginx answer the rest with nothing on every site, from a file
// of their own beside the addresses blocked by hand. An API key a source needs never leaves the core.

/// <summary>Why an entry of a list is not given to nginx, the first that applies in this order.</summary>
[TranspilationSource]
public enum BlocklistDrop
{
    /// <summary>Not an address or a network nginx would read the same way.</summary>
    Unreadable,

    /// <summary>Wider than a block by hand may be (an IPv4 /8, an IPv6 /16).</summary>
    TooWide,

    /// <summary>Private, loopback, link-local, documentation, multicast or another reserved range.</summary>
    Reserved,

    /// <summary>One of Cloudflare's ranges: refusing it would refuse every visitor behind Cloudflare.</summary>
    Cloudflare,

    /// <summary>On the Traffic allowlist.</summary>
    Allowlisted,

    /// <summary>Holds an address an app is connected from.</summary>
    AppAddress,
}

/// <summary>How a source stands.</summary>
[TranspilationSource]
public enum BlocklistState
{
    Off,

    /// <summary>On, and not downloaded yet.</summary>
    Waiting,

    /// <summary>The last download worked (or the list had not changed).</summary>
    Ok,

    /// <summary>The last download failed; the last good list stays in use.</summary>
    Failing,
}

/// <summary>How many entries of a source were kept out for one reason.</summary>
[TranspilationSource]
public sealed record BlocklistDropCount(BlocklistDrop Reason, int Count);

/// <summary>
/// One source: what it is and who runs it, where its terms are, and how it stands. Entries is how
/// many the last good download held, InUse how many of them nginx is given. HasKey says a key is
/// saved; the key itself is never part of this.
/// </summary>
[TranspilationSource]
public sealed record BlocklistSourceInfo(
    string Id,
    string Name,
    string Operator,
    string Description,
    string Homepage,
    string Terms,
    bool NeedsKey,
    bool HasKey,
    bool Enabled,
    BlocklistState State,
    int Entries,
    int InUse,
    BlocklistDropCount[] LeftOut,
    long? UpdatedAtUnixMs,
    long? CheckedAtUnixMs,
    string? Error,
    long? FailingSinceUnixMs,
    string? EnabledBy);

/// <summary>
/// Every source, and whether nginx reads the lists: a release rendered before T039 does not, and
/// starts to at the next apply of the sites. InUse counts the networks nginx is given, each once.
/// NginxError is why nginx refused the last change to the lists, which then kept the ones before.
/// </summary>
[TranspilationSource]
public sealed record BlocklistsInfo(BlocklistSourceInfo[] Sources, bool NginxReadsLists, int InUse, long RefreshEveryMs, string? NginxError);

/// <summary>Turns a source on (Owner, step-up) or off (Admin).</summary>
[TranspilationSource]
public sealed record BlocklistSourceRequest(string SourceId);

/// <summary>Saves the API key of a source that needs one (Owner, step-up). An empty key removes it, which turns the source off.</summary>
[TranspilationSource]
public sealed record SaveBlocklistKeyRequest(string SourceId, string? Key)
{
    public override string ToString() =>
        $"SaveBlocklistKeyRequest {{ SourceId = {SourceId}, Key = {(string.IsNullOrWhiteSpace(Key) ? "[none]" : "[redacted]")} }}";
}

/// <summary>Done when Problems is empty; the sources as they stand either way.</summary>
[TranspilationSource]
public sealed record BlocklistsResult(string[] Problems, BlocklistsInfo Blocklists);

[TranspilationSource]
public sealed record CheckBlocklistAddressRequest(string Address);

/// <summary>
/// A network of a source that holds the address. InUse says nginx refuses it; otherwise
/// LeftOutBecause says why the filter kept it out.
/// </summary>
[TranspilationSource]
public sealed record BlocklistMatch(string SourceId, string SourceName, string Network, bool InUse, BlocklistDrop? LeftOutBecause);

/// <summary>Which lists hold the address (none when Matches is empty), or why it could not be checked.</summary>
[TranspilationSource]
public sealed record BlocklistAddressCheck(string[] Problems, string? Address, BlocklistMatch[] Matches);
