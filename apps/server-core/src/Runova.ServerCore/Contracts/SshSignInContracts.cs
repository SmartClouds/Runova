using Tapper;

namespace Runova.ServerCore.Contracts;

// SSH sign-ins (T033): every sign-in sshd accepted, with where it came from, and a notice to the
// owner, louder when the place is new for that user. A place is a network (the /24 of an IPv4
// address, the /64 of an IPv6 one) or a country.

/// <summary>How a sign-in's place compares with the places the user signed in from before.</summary>
[TranspilationSource]
public enum SshSignInPlace
{
    /// <summary>A network and country the user signed in from before.</summary>
    Known,

    /// <summary>The first sign-in this server saw for the user.</summary>
    FirstEver,

    /// <summary>A country the user never signed in from.</summary>
    NewCountry,

    /// <summary>A network the user never signed in from, in a known country (or where the country is unknown).</summary>
    NewNetwork,
}

/// <summary>When a sign-in tells the owner.</summary>
[TranspilationSource]
public enum SshSignInNotify
{
    /// <summary>Only from a new place, as a warning.</summary>
    NewPlaces,

    /// <summary>Every sign-in: a new place as a warning, a known place as a note.</summary>
    Every,

    /// <summary>Never. Sign-ins are still recorded.</summary>
    Never,
}

/// <summary>
/// One sign-in sshd accepted. Key is the key's type and fingerprint when sshd logged one. Country
/// is null when it is not known. FromApp marks this app's own connection and Trusted an address in
/// the trusted list; neither tells anyone. Notified says a notice went out.
/// </summary>
[TranspilationSource]
public sealed record SshSignInInfo(
    long Id,
    string User,
    string Method,
    string Address,
    int Port,
    long AtUnixMs,
    SshSignInPlace Place,
    bool FromApp,
    bool Trusted,
    bool Notified,
    string? Key = null,
    string? Country = null);

/// <summary>
/// When to tell the owner, the addresses and networks that never tell (this app's own connection
/// never does either), and how many days sign-ins are kept.
/// </summary>
[TranspilationSource]
public sealed record SshSignInSettings(
    SshSignInNotify Notify,
    string[] Trusted,
    int KeepDays,
    long? ChangedAtUnixMs = null,
    string? ChangedBy = null);

/// <summary>The newest sign-ins first; with Address, only that address's. Limit is 1 to 500 (100 when left out).</summary>
[TranspilationSource]
public sealed record SshSignInsQuery(string? Address = null, int? Limit = null);

[TranspilationSource]
public sealed record SshSignInsInfo(SshSignInInfo[] Items, SshSignInSettings Settings);

/// <summary>Owner, with a step-up, since quieter settings hide a break-in.</summary>
[TranspilationSource]
public sealed record SaveSshSignInSettingsRequest(SshSignInNotify Notify, string[] Trusted, int KeepDays);

/// <summary>Saved when Problems is empty.</summary>
[TranspilationSource]
public sealed record SshSignInSaveResult(string[] Problems, SshSignInSettings Settings);
