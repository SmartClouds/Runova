using Tapper;

namespace Runova.ServerCore.Contracts;

// The Security center (E15): a checklist of how safe the server is, and the SSH changes it can
// make. SSH changes work like firewall changes: the core writes its own sshd drop-in, arms a
// systemd timer that puts the old one back after a minute, reloads sshd, and keeps the change only
// when a new SSH connection that signed in with a key confirms it. Turning off passwords is refused
// outright unless the connection asking signed in with a key.

/// <summary>sshd's effective settings (`sshd -T`), null where it did not say.</summary>
[TranspilationSource]
public sealed record SshPolicyInfo(
    bool? PasswordLogin,
    bool? KeyboardInteractiveLogin,
    bool? KeyLogin,
    string? RootLogin,
    bool ManagedByRunova,
    string? Error = null);

/// <summary>How the SSH connection a call came over signed in, as sshd logged it.</summary>
[TranspilationSource]
public sealed record SshLoginProof(
    bool KeyLoginProven,
    string Explanation,
    string? Method = null,
    string? UserName = null,
    long? AtUnixMs = null);

/// <summary>What to change. Root login is only ever restricted to keys, never turned off, so a root key login keeps working.</summary>
[TranspilationSource]
public sealed record SshHardeningRequest(bool DisablePasswordLogin, bool RestrictRootLogin);

/// <summary>The exact file and commands a change would write and run, and whether this connection may make it.</summary>
[TranspilationSource]
public sealed record SshHardeningPreview(
    string Summary,
    string Path,
    string Content,
    string[] Commands,
    SshLoginProof Proof,
    bool Allowed,
    int ConfirmWithinSeconds,
    string[] Notes);

[TranspilationSource]
public enum SshHardeningState
{
    AwaitingConfirmation,
    Confirmed,
    RolledBack,
    Failed,
}

[TranspilationSource]
public sealed record SshHardeningChangeInfo(
    Guid Id,
    SshHardeningState State,
    string Summary,
    long CreatedAtUnixMs,
    long DeadlineUnixMs,
    string RequestedBy,
    long? FinishedAtUnixMs = null,
    string? Error = null);

[TranspilationSource]
public enum ChecklistStatus
{
    Pass,

    /// <summary>Worth fixing, but not an open door.</summary>
    Warn,
    Fail,

    /// <summary>The core could not tell; left out of the score.</summary>
    Unknown,
}

/// <summary>What the app can do about an item. Links open the screen that fixes it; the others are one-click fixes with a preview.</summary>
[TranspilationSource]
public enum ChecklistFix
{
    None,
    EnableFirewall,
    DisableSshPasswordLogin,
    RestrictRootLogin,
    EnableAutomaticUpdates,
    Reboot,
    ReviewExposure,
    RenewCertificates,
    UpdateCore,
    EnableTwoFactor,
}

/// <param name="Targets">What the fix acts on: the sites whose certificates to renew, the Owners without two-factor.</param>
/// <param name="Containers">For the container items (T040): each container with a problem, ignored ones included.</param>
/// <param name="Ignored">Every problem the item found is ignored, so it is shown faded and left out of the score.</param>
/// <param name="Ignore">The ignore on the item as a whole; container items are ignored a container at a time.</param>
[TranspilationSource]
public sealed record ChecklistItem(
    string Id,
    string Title,
    ChecklistStatus Status,
    int Weight,
    string Detail,
    ChecklistFix Fix,
    string[] Targets,
    ChecklistContainer[]? Containers = null,
    bool Ignored = false,
    ChecklistIgnoreInfo? Ignore = null);

/// <summary>
/// One container a container item flags (T040), with the stack it belongs to when Runova deployed
/// it, one sentence on the risk and the compose lines that fix it.
/// </summary>
/// <param name="Subject">What an ignore names: project/service for a compose container, so it survives a recreate, its name otherwise.</param>
/// <param name="HowToFix">The change to make where it is defined: removed lines start with "-", added ones with "+".</param>
/// <param name="CanBindToLoopback">A Runova app's service, which the core can redeploy with its ports on 127.0.0.1.</param>
[TranspilationSource]
public sealed record ChecklistContainer(
    string Subject,
    string Name,
    Guid? StackId,
    string? Stack,
    string? Service,
    ChecklistStatus Status,
    string Risk,
    string? HowToFix,
    bool CanBindToLoopback,
    ChecklistIgnoreInfo? Ignore = null);

/// <summary>A checklist item or one of its containers someone chose to ignore, and why.</summary>
/// <param name="Subject">Empty for the whole item, the container's subject otherwise.</param>
[TranspilationSource]
public sealed record ChecklistIgnoreInfo(long Id, string ItemId, string Subject, string Reason, string CreatedBy, long CreatedAtUnixMs);

/// <summary>Ignore an item (Subject empty) or one of its containers. The reason is required, at most 200 characters.</summary>
[TranspilationSource]
public sealed record IgnoreChecklistItemRequest(string ItemId, string Subject, string Reason);

/// <summary>A Runova app's service whose public ports the checklist's fix binds to 127.0.0.1.</summary>
/// <param name="AcceptDirectUse">The caller saw that nothing in Websites serves the port and goes ahead anyway.</param>
[TranspilationSource]
public sealed record ContainerPortFixRequest(Guid StackId, string Service, bool AcceptDirectUse = false);

/// <summary>One published port before and after the fix, as "0.0.0.0:18080" and "127.0.0.1:18080".</summary>
[TranspilationSource]
public sealed record ContainerPortChange(int Target, string Protocol, string Before, string After);

/// <summary>
/// What the port fix will do, changing nothing: the new revision's override file, every binding
/// it moves, the sites that keep working through 127.0.0.1 and what stops working.
/// </summary>
/// <param name="Revision">The revision the new one is copied from: the live one.</param>
/// <param name="DirectUse">No site in Websites serves these ports, so people likely reach the app on them directly; applying needs AcceptDirectUse.</param>
[TranspilationSource]
public sealed record ContainerPortFixPreview(
    Guid StackId,
    string Stack,
    string Service,
    int Revision,
    ContainerPortChange[] Changes,
    string OverrideText,
    string[] Sites,
    string[] Warnings,
    bool DirectUse);

/// <summary>The new revision, and the deploy job when it started (null when the revision waits for findings to be acknowledged).</summary>
[TranspilationSource]
public sealed record ContainerPortFixResult(StackRevisionInfo Revision, Guid? JobId);

/// <summary>Score 0 to 100 over the items the core could judge, each counted by its weight (a warning counts half).</summary>
[TranspilationSource]
public sealed record SecurityChecklist(
    int Score,
    ChecklistItem[] Items,
    SshPolicyInfo Ssh,
    string CoreVersion,
    long CheckedAtUnixMs,
    SshHardeningChangeInfo? PendingSshChange = null);

/// <param name="AvailableCoreVersion">The core release the app can install, which only the app knows.</param>
[TranspilationSource]
public sealed record SecurityChecklistRequest(string? AvailableCoreVersion = null);
