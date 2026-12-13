using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;

namespace Runova.Mail.Security;

/// <summary>What kind of client a session belongs to.</summary>
internal static class SessionClients
{
    public const string Web = "web";
    public const string Android = "android";
    public const string Ios = "ios";
    public const string Desktop = "desktop";

    /// <summary>The ones that hold tokens instead of a cookie.</summary>
    public static readonly string[] Apps = [Android, Ios, Desktop];
}

internal sealed record RefreshedSession(UserSession Session, MailUser User, string RefreshToken);

/// <summary>
/// Starts, reads, renews and ends sessions. A session and its person are read on every request, so
/// signing out, a new password and a disabled account all take effect at once.
/// </summary>
internal sealed class Sessions(MailDbContext db, TimeProvider time)
{
    /// <summary>A browser somebody told to stay signed in, and every app.</summary>
    public static readonly TimeSpan LongIdle = TimeSpan.FromDays(60);

    /// <summary>A browser without that tick.</summary>
    public static readonly TimeSpan ShortIdle = TimeSpan.FromHours(12);

    public static readonly TimeSpan StepUpWindow = TimeSpan.FromMinutes(10);

    /// <summary>A retry with the old refresh token this soon after a change is a lost answer, not a theft.</summary>
    public static readonly TimeSpan ReuseGrace = TimeSpan.FromSeconds(30);

    public const int MaxNameLength = 100;

    /// <summary>Last seen is only written this often, so reading mail does not write to disk each time.</summary>
    private static readonly TimeSpan _seenEvery = TimeSpan.FromMinutes(5);

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    public async Task<(UserSession Session, string? RefreshToken)> StartAsync(
        MailUser user, string client, string? name, bool remember, CancellationToken cancellationToken)
    {
        var now = Now;
        var idle = (long)(client == SessionClients.Web && !remember ? ShortIdle : LongIdle).TotalMilliseconds;
        var label = new string([.. (name ?? string.Empty).Where(c => !char.IsControl(c))]).Trim();
        var session = new UserSession
        {
            UserId = user.Id,
            Client = client,
            Name = label.Length is 0 ? "Unnamed device" : label[..Math.Min(label.Length, MaxNameLength)],
            CreatedAt = now,
            LastSeenAt = now,
            IdleLifetime = idle,
            ExpiresAt = now + idle,
            // The password was typed a moment ago.
            StepUpUntil = now + (long)StepUpWindow.TotalMilliseconds,
        };

        string? refresh = null;
        if (SessionClients.Apps.Contains(client))
        {
            (refresh, session.RefreshHash) = SessionTokens.NewRefresh(session.Id);
        }

        db.Sessions.Add(session);
        await db.SaveChangesAsync(cancellationToken);
        return (session, refresh);
    }

    /// <summary>The live session and its person, or null when it ended, ran out or belongs to a disabled account.</summary>
    public async Task<(UserSession Session, MailUser User)?> FindAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var now = Now;
        var found = await db.Sessions.AsNoTracking()
            .Where(s => s.Id == sessionId && s.RevokedAt == null && s.ExpiresAt > now)
            .Join(
                db.Users.AsNoTracking().Where(u => u.DisabledAt == null),
                s => s.UserId,
                u => u.Id,
                (s, u) => new { Session = s, User = u })
            .SingleOrDefaultAsync(cancellationToken);
        if (found is null)
        {
            return null;
        }

        if (now - found.Session.LastSeenAt >= (long)_seenEvery.TotalMilliseconds)
        {
            await db.Sessions
                .Where(s => s.Id == sessionId && s.RevokedAt == null)
                .ExecuteUpdateAsync(
                    set => set.SetProperty(s => s.LastSeenAt, now).SetProperty(s => s.ExpiresAt, s => now + s.IdleLifetime),
                    cancellationToken);
        }

        return (found.Session, found.User);
    }

    /// <summary>
    /// Trades a refresh token for the next one. The write lock makes two trades of one token run one
    /// after the other. A token used again after the grace time was copied, so its session ends.
    /// </summary>
    public async Task<RefreshedSession?> RefreshAsync(string? token, CancellationToken cancellationToken)
    {
        if (SessionTokens.ReadRefresh(token) is not { } offered)
        {
            return null;
        }

        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        var now = Now;
        var session = await db.Sessions.SingleOrDefaultAsync(
            s => s.Id == offered.SessionId && s.RevokedAt == null && s.ExpiresAt > now, cancellationToken);
        if (session?.RefreshHash is null)
        {
            return null;
        }

        var user = await db.Users.AsNoTracking()
            .SingleOrDefaultAsync(u => u.Id == session.UserId && u.DisabledAt == null, cancellationToken);
        var isCurrent = CryptographicOperations.FixedTimeEquals(session.RefreshHash, offered.Hash);
        var isPrevious = session.PreviousRefreshHash is { } previous
            && CryptographicOperations.FixedTimeEquals(previous, offered.Hash);
        if (user is null || (!isCurrent && !isPrevious))
        {
            return null;
        }

        if (isPrevious && now - session.RefreshedAt > (long)ReuseGrace.TotalMilliseconds)
        {
            session.RevokedAt = now;
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
            return null;
        }

        var (next, hash) = SessionTokens.NewRefresh(session.Id);
        if (isCurrent)
        {
            session.PreviousRefreshHash = session.RefreshHash;
            session.RefreshedAt = now;
        }

        session.RefreshHash = hash;
        session.LastSeenAt = now;
        session.ExpiresAt = now + session.IdleLifetime;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return new RefreshedSession(session, user, next);
    }

    /// <summary>Ends sessions of one person: a single one, or all but the one that asks.</summary>
    public Task<int> EndAsync(Guid userId, Guid? only, Guid? except, CancellationToken cancellationToken)
    {
        var now = Now;
        return db.Sessions
            .Where(s => s.UserId == userId && s.RevokedAt == null)
            .Where(s => only == null || s.Id == only)
            .Where(s => except == null || s.Id != except)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.RevokedAt, now), cancellationToken);
    }

    public Task StepUpAsync(Guid sessionId, CancellationToken cancellationToken)
    {
        var until = Now + (long)StepUpWindow.TotalMilliseconds;
        return db.Sessions
            .Where(s => s.Id == sessionId)
            .ExecuteUpdateAsync(set => set.SetProperty(s => s.StepUpUntil, until), cancellationToken);
    }

    public Task<List<UserSession>> ListAsync(Guid userId, CancellationToken cancellationToken)
    {
        var now = Now;
        return db.Sessions.AsNoTracking()
            .Where(s => s.UserId == userId && s.RevokedAt == null && s.ExpiresAt > now)
            .OrderByDescending(s => s.LastSeenAt)
            .ToListAsync(cancellationToken);
    }

    /// <summary>Deletes what ended more than a month ago.</summary>
    public Task<int> PruneAsync(CancellationToken cancellationToken)
    {
        var cutoff = time.GetUtcNow().AddDays(-30).ToUnixTimeMilliseconds();
        return db.Sessions
            .Where(s => s.ExpiresAt < cutoff || s.RevokedAt < cutoff)
            .ExecuteDeleteAsync(cancellationToken);
    }
}
