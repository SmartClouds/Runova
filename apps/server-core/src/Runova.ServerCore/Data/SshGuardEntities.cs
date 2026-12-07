using Microsoft.EntityFrameworkCore;

namespace Runova.ServerCore.Data;

// The SSH guard (T031): guesses at SSH passwords read from sshd's log, counted by the hour, and the
// addresses blocked at the firewall for it. An "address" here is what the guard counts and blocks
// under: an IPv4 address, or the /64 of an IPv6 one.

/// <summary>The guard's settings. One row (<see cref="SingletonId"/>); auto-block is off until an Owner turns it on.</summary>
internal sealed class SshGuardSetting
{
    public const int SingletonId = 1;

    public int Id { get; set; } = SingletonId;

    /// <summary>Whether sshd's log is read at all.</summary>
    public bool Enabled { get; set; } = true;

    public int Attempts { get; set; } = 10;

    public int WindowMinutes { get; set; } = 10;

    public bool AutoBlock { get; set; }

    public int BlockMinutes { get; set; } = 60;

    public long ChangedAt { get; set; }

    public string? ChangedBy { get; set; }
}

/// <summary>Where the log reader stopped (<see cref="Hardening.SshLogPosition"/> as JSON). One row.</summary>
internal sealed class SshLogState
{
    public const int SingletonId = 1;

    public int Id { get; set; } = SingletonId;

    public required string Position { get; set; }

    public long UpdatedAt { get; set; }
}

/// <summary>Guesses from one address in one hour (UTC).</summary>
internal sealed class SshAttemptHour
{
    public long HourUnixMs { get; set; }

    public required string Address { get; set; }

    public string? Country { get; set; }

    public int Count { get; set; }

    public long LastAt { get; set; }
}

/// <summary>Guesses at one user name in one hour (UTC). The name is what the client typed.</summary>
internal sealed class SshUserHour
{
    public long HourUnixMs { get; set; }

    public required string UserName { get; set; }

    public int Count { get; set; }
}

/// <summary>The last successful SSH sign-in from an address, so auto-block leaves it alone for a day.</summary>
internal sealed class SshSignIn
{
    public required string Address { get; set; }

    public long LastAt { get; set; }
}

/// <summary>An address blocked from SSH at the firewall, until <see cref="ExpiresAt"/>.</summary>
internal sealed class SshBlock
{
    public long Id { get; set; }

    /// <summary>The network the rules name: "203.0.113.7/32" or "2001:db8:1:2::/64".</summary>
    public required string Network { get; set; }

    /// <summary>The ports blocked, as a JSON array (sshd's ports when the block was made).</summary>
    public required string Ports { get; set; }

    public required string Reason { get; set; }

    public bool Automatic { get; set; }

    public long CreatedAt { get; set; }

    public string? CreatedBy { get; set; }

    public long ExpiresAt { get; set; }

    public string? Country { get; set; }
}

internal static class SshGuardModel
{
    public static void Configure(ModelBuilder builder)
    {
        builder.Entity<SshGuardSetting>(setting => setting.Property(s => s.ChangedBy).HasMaxLength(256));
        builder.Entity<SshLogState>(state => state.Property(s => s.Position).HasMaxLength(4096));
        builder.Entity<SshAttemptHour>(hour =>
        {
            hour.HasKey(h => new { h.HourUnixMs, h.Address });
            hour.Property(h => h.Address).HasMaxLength(64);
            hour.Property(h => h.Country).HasMaxLength(2);
        });
        builder.Entity<SshUserHour>(hour =>
        {
            hour.HasKey(h => new { h.HourUnixMs, h.UserName });
            hour.Property(h => h.UserName).HasMaxLength(128);
        });
        builder.Entity<SshSignIn>(signIn =>
        {
            signIn.HasKey(s => s.Address);
            signIn.Property(s => s.Address).HasMaxLength(64);
            signIn.HasIndex(s => s.LastAt);
        });
        builder.Entity<SshBlock>(block =>
        {
            block.HasKey(b => b.Id);
            block.Property(b => b.Network).HasMaxLength(64);
            block.HasIndex(b => b.Network).IsUnique();
            block.Property(b => b.Ports).HasMaxLength(200);
            block.Property(b => b.Reason).HasMaxLength(200);
            block.Property(b => b.CreatedBy).HasMaxLength(256);
            block.Property(b => b.Country).HasMaxLength(2);
            block.HasIndex(b => b.ExpiresAt);
        });
    }
}
