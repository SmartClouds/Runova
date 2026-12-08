using Tapper;

namespace Runova.ServerCore.Contracts;

// Trap paths (T035): paths no real visitor of a site asks for, so the first request to one gives
// a scanner away. They add nothing to nginx, so a trap looks like any missing page from outside.

/// <summary>
/// One trap of a site. Path is stored the way it is matched: lowercase, decoded, slashes merged,
/// no trailing slash. Prefix: the path and everything under it. Caught counts the addresses caught
/// while attack events are kept.
/// </summary>
[TranspilationSource]
public sealed record TrapInfo(long Id, string Path, bool Prefix, int Caught, long CreatedAtUnixMs, string CreatedBy, long? LastCaughtAtUnixMs = null);

/// <summary>An address a trap caught: its attack event, the first path it asked for, and whether a block covers it now.</summary>
[TranspilationSource]
public sealed record TrapCatchInfo(long AttackId, string Address, string Path, long AtUnixMs, int Count, bool Blocked, string? Country = null);

/// <summary>A trap that suits the site, with why a real visitor never asks for it.</summary>
[TranspilationSource]
public sealed record TrapSuggestion(string Path, bool Prefix, string Why);

/// <summary>
/// A site's traps and what they caught: the addresses caught while attack events are kept, the
/// newest catches first, and the suggested traps it does not have yet. DetectionOn: traps catch
/// nothing while detection is off. WordPress: the core takes the site for WordPress, so its sign-in
/// and admin pages are never suggested.
/// </summary>
[TranspilationSource]
public sealed record TrapsInfo(
    string SiteId,
    TrapInfo[] Traps,
    int AddressesCaught,
    TrapCatchInfo[] Recent,
    TrapSuggestion[] Suggested,
    bool DetectionOn,
    int MaxTraps,
    bool WordPress);

/// <summary>A path to check or set as a trap on a site.</summary>
[TranspilationSource]
public sealed record TrapRequest(string SiteId, string Path, bool Prefix);

/// <summary>
/// Whether a path can be a trap. Path is its stored form, null when it cannot be one at all.
/// Requests and Visitors are the answers in 2xx real visitors (not bots) got from it on this site
/// over the last 7 days; any at all refuses it. Problem is null when it can be set.
/// </summary>
[TranspilationSource]
public sealed record TrapCheck(string? Path, bool Prefix, long Requests, int Visitors, string? Problem = null);

/// <summary>A suggested trap that was not set, and why.</summary>
[TranspilationSource]
public sealed record TrapSkipped(string Path, bool Prefix, string Reason);

/// <summary>Saved when Problems is empty, with the site's traps as they are now. Skipped: suggested traps left out.</summary>
[TranspilationSource]
public sealed record TrapSaveResult(string[] Problems, TrapsInfo? Traps = null, TrapSkipped[]? Skipped = null);
