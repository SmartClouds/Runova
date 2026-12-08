using Tapper;

namespace Runova.ServerCore.Contracts;

// The SSH guard (T031): wrong SSH passwords read from sshd's log, an alert while someone keeps
// guessing, and blocks at the firewall. An address is an IPv4 address, or the /64 of an IPv6 one.

/// <summary>
/// How the guard works. Attempts wrong passwords within WindowMinutes flag an address. AutoBlock
/// (an Owner's call, with a step-up) blocks a flagged address for BlockMinutes by itself.
/// </summary>
[TranspilationSource]
public sealed record SshGuardSettings(
    bool Enabled,
    int Attempts,
    int WindowMinutes,
    bool AutoBlock,
    int BlockMinutes,
    long? ChangedAtUnixMs = null,
    string? ChangedBy = null);

/// <summary>Everything but auto-block, which has a call of its own. Admin.</summary>
[TranspilationSource]
public sealed record SaveSshGuardSettingsRequest(bool Enabled, int Attempts, int WindowMinutes, int BlockMinutes);

/// <summary>Saved when Problems is empty.</summary>
[TranspilationSource]
public sealed record SshGuardSaveResult(string[] Problems, SshGuardSettings Settings);

/// <summary>One address's wrong guesses in the last seven days. BlockedUntilUnixMs is set while a block holds it.</summary>
[TranspilationSource]
public sealed record SshAttemptAddressInfo(
    string Address,
    int Count,
    long LastAtUnixMs,
    string? Country = null,
    long? BlockId = null,
    long? BlockedUntilUnixMs = null);

/// <summary>A user name guessed at in the last seven days, as the client typed it.</summary>
[TranspilationSource]
public sealed record SshAttemptUserInfo(string UserName, int Count);

/// <summary>
/// The SSH sign-ins card. PasswordsAccepted is null when the core could not read sshd's settings.
/// Firewall says what can block (None: nothing can) and FirewallActive whether it is on now.
/// ReadProblem says why sshd's log could not be read, when it could not.
/// </summary>
[TranspilationSource]
public sealed record SshAttemptsInfo(
    int Last24Hours,
    int Last7Days,
    SshAttemptAddressInfo[] Addresses,
    SshAttemptUserInfo[] Users,
    bool? PasswordsAccepted,
    FirewallBackendKind Firewall,
    bool FirewallActive,
    SshGuardSettings Settings,
    string? ReadProblem = null);

/// <summary>
/// An address blocked from SSH at the firewall. Automatic blocks have no CreatedBy. Offence (T034)
/// is which offence an automatic block is, 0 for a block made by hand; Earlier holds the address's
/// earlier automatic SSH blocks that still count, newest first.
/// </summary>
[TranspilationSource]
public sealed record SshBlockInfo(
    long Id,
    string Address,
    int[] Ports,
    string Reason,
    bool Automatic,
    long CreatedAtUnixMs,
    long ExpiresAtUnixMs,
    string? CreatedBy = null,
    string? Country = null,
    int? Offence = null,
    BlockHistoryInfo[]? Earlier = null);

/// <summary>An IPv4 address, or an IPv6 address whose /64 is blocked. Minutes null takes the guard's block length.</summary>
[TranspilationSource]
public sealed record BlockSshAddressRequest(string Address, int? Minutes = null, string? Reason = null);

/// <summary>Blocked when Problems is empty.</summary>
[TranspilationSource]
public sealed record BlockSshAddressResult(string[] Problems, SshBlockInfo? Blocked = null);
