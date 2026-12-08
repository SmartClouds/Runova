using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Data;

// SSH sign-ins (T033): every sign-in sshd accepted, the places each user signed in from, and when
// a sign-in tells the owner. The guard's own SshSignIn table (an address and when it last signed
// in, for auto-block) is a different thing and stays as it is.

/// <summary>Whether a sign-in's notice is still to go out, went out, or never will.</summary>
internal enum SshSignInNotice
{
    None,
    Pending,
    Sent,
}

/// <summary>One sign-in sshd accepted, kept for <see cref="SshSignInSetting.KeepDays"/>.</summary>
internal sealed class SshSignInRecord
{
    public long Id { get; set; }

    /// <summary>The user name as sshd logged it (control characters shown as "?").</summary>
    public required string User { get; set; }

    public required string Method { get; set; }

    /// <summary>The key's type and fingerprint when sshd logged one.</summary>
    public string? Key { get; set; }

    /// <summary>The address as text ("203.0.113.7", "2001:db8::7").</summary>
    public required string Address { get; set; }

    public int Port { get; set; }

    public string? Country { get; set; }

    /// <summary>The /24 or /64 the address is in.</summary>
    public required string Network { get; set; }

    public long AtUnixMs { get; set; }

    public SshSignInPlace Place { get; set; }

    public bool FromApp { get; set; }

    public bool Trusted { get; set; }

    public SshSignInNotice Notice { get; set; }
}

/// <summary>A network or a country a user signed in from, kept apart from the sign-ins so pruning them does not make old places new.</summary>
internal sealed class SshKnownPlace
{
    public long Id { get; set; }

    public required string User { get; set; }

    public SshPlaceKind Kind { get; set; }

    public required string Value { get; set; }

    public long FirstAtUnixMs { get; set; }

    public long LastAtUnixMs { get; set; }
}

/// <summary>The sign-in settings. One row (<see cref="SingletonId"/>), made the first time sign-ins are watched.</summary>
internal sealed class SshSignInSetting
{
    public const int SingletonId = 1;

    public int Id { get; set; } = SingletonId;

    public SshSignInNotify Notify { get; set; } = SshSignInNotify.NewPlaces;

    /// <summary>Addresses and networks that never tell, as a JSON array of canonical texts.</summary>
    public string Trusted { get; set; } = "[]";

    public int KeepDays { get; set; } = 90;

    /// <summary>When sign-ins were first watched. Sign-ins logged before it are learned without telling anyone.</summary>
    public long StartedAtUnixMs { get; set; }

    public long ChangedAt { get; set; }

    public string? ChangedBy { get; set; }
}

internal static class SshSignInModel
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<SshSignInRecord>(signIn =>
        {
            signIn.ToTable("SshSignInHistory");
            signIn.HasKey(s => s.Id);
            signIn.Property(s => s.User).HasMaxLength(128);
            signIn.Property(s => s.Method).HasMaxLength(64);
            signIn.Property(s => s.Key).HasMaxLength(160);
            signIn.Property(s => s.Address).HasMaxLength(64);
            signIn.Property(s => s.Network).HasMaxLength(64);
            signIn.Property(s => s.Country).HasMaxLength(2);
            signIn.HasIndex(s => s.AtUnixMs);
            signIn.HasIndex(s => s.Address);
            signIn.HasIndex(s => s.Notice);
        });
        builder.Entity<SshKnownPlace>(place =>
        {
            place.HasKey(p => p.Id);
            place.Property(p => p.User).HasMaxLength(128);
            place.Property(p => p.Value).HasMaxLength(64);
            place.HasIndex(p => new { p.User, p.Kind, p.Value }).IsUnique();
            place.HasIndex(p => p.LastAtUnixMs);
        });
        builder.Entity<SshSignInSetting>(setting =>
        {
            setting.Property(s => s.Trusted).HasMaxLength(8000);
            setting.Property(s => s.ChangedBy).HasMaxLength(256);
        });
    }
}
