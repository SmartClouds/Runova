using Tapper;

namespace Runova.ServerCore.Contracts;

// Server changes (T037). The core keeps a baseline of the places attackers change so they can get
// back in (SSH keys, users, sudo, cron, systemd units, ld.so.preload, SUID files, sshd's config)
// and lists every change since, until someone says "This was me" or undoes an added key. Nothing
// here ever holds a whole key or anything read from /etc/shadow.

/// <summary>What a watched item is, for the filter and the wording.</summary>
[TranspilationSource]
public enum ServerChangeKind
{
    /// <summary>A line of root's or a user's authorized_keys.</summary>
    SshKey,

    /// <summary>A user in /etc/passwd.</summary>
    User,

    /// <summary>Membership of the sudo or wheel group, or a line of the sudoers files.</summary>
    Sudo,

    /// <summary>/etc/shadow as a whole: only that it changed.</summary>
    Shadow,

    /// <summary>A cron line or a script in cron.hourly or cron.daily.</summary>
    Cron,

    /// <summary>A file or link in /etc/systemd/system.</summary>
    Unit,

    /// <summary>A line of /etc/ld.so.preload.</summary>
    Preload,

    /// <summary>A SUID or SGID file in a binary or temporary folder.</summary>
    SetId,

    /// <summary>A line of sshd_config or sshd_config.d.</summary>
    SshConfig,
}

[TranspilationSource]
public enum ServerChangeAction
{
    Added,
    Removed,
    Changed,
}

[TranspilationSource]
public enum ServerChangeStatus
{
    /// <summary>Nobody has looked at it yet; it keeps the alert open.</summary>
    Pending,

    /// <summary>Someone said "This was me": it is part of the baseline now.</summary>
    Accepted,

    /// <summary>An added key that someone removed again from the app.</summary>
    Undone,

    /// <summary>The item went back to how the baseline has it before anyone acted.</summary>
    Gone,
}

/// <summary>
/// The key a change is about: its type (ED25519, RSA, ECDSA...), its SHA256 fingerprint and its
/// comment, the option names before it (command, from...), never the key itself.
/// </summary>
[TranspilationSource]
public sealed record ServerKeyInfo(
    string User,
    string File,
    string Type,
    string Fingerprint,
    string? Comment,
    string[] Options);

/// <summary>
/// One change found on the server. Summary is the line to show ("New SSH key for root: ED25519
/// SHA256:... comment 'laptop'"); Before and After are the lines of a file that changed, already
/// redacted, for a diff (empty for keys, shadow and single items). CanUndo is true only for an
/// added key still waiting.
/// </summary>
[TranspilationSource]
public sealed record ServerChangeInfo(
    long Id,
    ServerChangeKind Kind,
    ServerChangeAction Action,
    AlertSeverity Severity,
    ServerChangeStatus Status,
    string Summary,
    string? File,
    string[] Before,
    string[] After,
    bool CanUndo,
    long DetectedAtUnixMs,
    long LastSeenAtUnixMs,
    long? ResolvedAtUnixMs = null,
    string? ResolvedBy = null,
    string? Note = null,
    ServerKeyInfo? Key = null);

/// <summary>One kind of place the core watches, with the paths, for the empty state.</summary>
[TranspilationSource]
public sealed record WatchedPlaceInfo(ServerChangeKind Kind, string Label, string[] Paths);

/// <summary>
/// The Server changes card. Changes are newest first, a page at a time (NextBeforeId for the next
/// page). BaselineAtUnixMs is null until the first snapshot is taken. Problems are places the core
/// could not read on its last check.
/// </summary>
[TranspilationSource]
public sealed record ServerChangesReport(
    ServerChangeInfo[] Changes,
    long? NextBeforeId,
    int Pending,
    WatchedPlaceInfo[] Watched,
    long? BaselineAtUnixMs,
    long? CheckedAtUnixMs,
    string[] Problems);

/// <summary>Pending changes by default; a kind narrows the list.</summary>
[TranspilationSource]
public sealed record ServerChangesQuery(
    ServerChangeKind? Kind = null,
    ServerChangeStatus? Status = ServerChangeStatus.Pending,
    bool AllStatuses = false,
    long? BeforeId = null,
    int? Limit = null);

/// <summary>"This was me" for these changes, with an optional note for the audit trail.</summary>
[TranspilationSource]
public sealed record AcceptServerChangesRequest(long[] Ids, string? Note = null);

/// <summary>
/// Undo an added key: the change, and the fingerprint of the key this computer signs in to SSH
/// with (when it has one), so the core refuses to remove it.
/// </summary>
[TranspilationSource]
public sealed record UndoServerChangeRequest(long Id, string? AppKeyFingerprint = null);

/// <summary>What an accept or an undo did, with the card as it is now.</summary>
[TranspilationSource]
public sealed record ServerChangesActionResult(string[] Problems, ServerChangesReport Report);
