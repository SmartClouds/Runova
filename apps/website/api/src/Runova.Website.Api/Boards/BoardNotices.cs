using System.Globalization;
using Hangfire;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Email;
using Runova.Website.Api.Http;
using Runova.Website.Api.Notifications;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Email;
using Runova.Website.Data;
using Runova.Website.Data.Boards;
using Runova.Website.Data.Dependencies;

namespace Runova.Website.Api.Boards;

/// <summary>Something to tell people about a card.</summary>
/// <param name="Title">What happened, with <see cref="BoardNotices.Actor"/> where the name of who did it goes.</param>
/// <param name="People">Those it is about. Null means everyone on the card and everyone who watches it or its board.</param>
/// <param name="By">The rule that did it, to name in place of the person who set it off.</param>
internal sealed record BoardNotice(string Kind, long CardId, string Title, string Body, IReadOnlySet<long>? People = null, string? By = null);

/// <summary>
/// Tells people what concerns them on a board (E139), through the notifications they already have.
/// Only those who can read the board hear of it, nobody hears of what they did themselves, and one
/// change is one notice per person: the first that names them.
/// </summary>
internal sealed class BoardNotices(AppDbContext db, BoardGrants grants, NotificationDelivery delivery, TimeProvider time)
{
    public const string Assigned = "board-assigned";
    public const string Mentioned = "board-mentioned";
    public const string Commented = "board-commented";
    public const string Changed = "board-changed";
    public const string Due = "board-due";

    public const string Actor = "{actor}";

    public static IReadOnlyList<string> Kinds { get; } = [Assigned, Mentioned, Commented, Changed, Due];

    private const int MaxTitle = 300;

    /// <summary>The card a notice opens, as its <c>itemId</c>.</summary>
    public static string ItemId(long cardId) => string.Create(CultureInfo.InvariantCulture, $"card-{cardId}");

    /// <summary>Saves the notices, inside the caller's transaction and after its other changes, and returns them for <see cref="DeliverAsync"/>.</summary>
    public async Task<IReadOnlyList<UserNotification>> AddAsync(Board board, long? actorId, IReadOnlyList<BoardNotice> notices, CancellationToken cancellationToken = default)
    {
        if (notices.Count == 0)
        {
            return [];
        }

        var cardIds = notices.Select(n => n.CardId).Distinct().ToList();
        var followers = await FollowersAsync(board.Id, cardIds, cancellationToken);
        var told = new HashSet<(long Card, long Person)>();
        var wanted = new List<(BoardNotice Notice, long Person)>();
        foreach (var notice in notices)
        {
            foreach (var person in notice.People ?? followers[notice.CardId])
            {
                if (person != actorId && told.Add((notice.CardId, person)))
                {
                    wanted.Add((notice, person));
                }
            }
        }

        var readers = wanted.Count == 0 ? null : await grants.ReadersAsync(board, cancellationToken);
        var heard = wanted.Where(w => readers!.Contains(w.Person)).ToList();
        if (heard.Count == 0)
        {
            return [];
        }

        var actor = actorId is null ? null : await db.Users.AsNoTracking().Where(u => u.Id == actorId).Select(u => u.DisplayName).SingleOrDefaultAsync(cancellationToken);
        var now = time.GetUtcNow();
        var created = heard.ConvertAll(h => new UserNotification
        {
            UserId = h.Person,
            Kind = h.Notice.Kind,
            Title = Clip(BoardText.OneLine(h.Notice.Title.Replace(Actor, h.Notice.By ?? actor ?? "Someone", StringComparison.Ordinal))),
            Body = h.Notice.Body,
            ItemId = ItemId(h.Notice.CardId),
            CreatedAt = now,
        });
        db.UserNotifications.AddRange(created);
        await db.SaveChangesAsync(cancellationToken);

        var people = heard.Select(h => h.Person).Distinct().ToList();
        var noEmail = (await db.BoardEmailPreferences.AsNoTracking()
            .Where(p => people.Contains(p.UserId) && p.Frequency == BoardEmailFrequencies.Off).Select(p => p.UserId).ToListAsync(cancellationToken)).ToHashSet();
        db.BoardNoticeEmails.AddRange(created.Zip(heard)
            .Where(c => !noEmail.Contains(c.First.UserId))
            .Select(c => new BoardNoticeEmail { NotificationId = c.First.Id, UserId = c.First.UserId, CardId = c.Second.Notice.CardId, CreatedAt = now }));
        await db.SaveChangesAsync(cancellationToken);
        return created;
    }

    /// <summary>Sends them to open apps and phones. Call after the commit.</summary>
    public Task DeliverAsync(IReadOnlyCollection<UserNotification> created, CancellationToken cancellationToken = default) =>
        delivery.DeliverAsync(created, cancellationToken);

    private async Task<ILookup<long, long>> FollowersAsync(long boardId, List<long> cardIds, CancellationToken cancellationToken)
    {
        var members = await db.CardMembers.Where(m => cardIds.Contains(m.CardId)).Select(m => new { m.CardId, m.UserId }).ToListAsync(cancellationToken);
        var watchers = await db.CardWatchers.Where(w => cardIds.Contains(w.CardId)).Select(w => new { w.CardId, w.UserId }).ToListAsync(cancellationToken);
        var board = await db.BoardUserStates.Where(s => s.BoardId == boardId && s.Watching).Select(s => s.UserId).ToListAsync(cancellationToken);
        return members.Concat(watchers).Select(m => (m.CardId, m.UserId))
            .Concat(cardIds.SelectMany(c => board.Select(u => (CardId: c, UserId: u))))
            .Distinct().ToLookup(f => f.CardId, f => f.UserId);
    }

    private static string Clip(string title) => title.Length <= MaxTitle ? title : string.Concat(title.AsSpan(0, MaxTitle - 3), "...");
}

/// <summary>Sends the reminders that are due. Each card's time is cleared first, so a second run finds nothing to send.</summary>
internal sealed class CardReminderJob(AppDbContext db, BoardNotices notices, TimeProvider time)
{
    private const int Batch = 200;

    [DisableConcurrentExecution(timeoutInSeconds: 60)]
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var due = await db.Cards.AsNoTracking().Where(c => c.RemindAt != null && c.RemindAt <= now)
            .OrderBy(c => c.RemindAt).Take(Batch)
            .Select(c => new { c.Id, c.Title, c.RemindAt, c.RemindMinutes, c.CompletedAt, c.ArchivedAt, c.BoardId, ListArchivedAt = db.BoardLists.Where(l => l.Id == c.ListId).Select(l => l.ArchivedAt).Single() })
            .ToListAsync(cancellationToken);
        foreach (var card in due)
        {
            await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
            var mine = await db.Cards.Where(c => c.Id == card.Id && c.RemindAt == card.RemindAt)
                .ExecuteUpdateAsync(c => c.SetProperty(x => x.RemindAt, (DateTimeOffset?)null), cancellationToken);
            var board = await db.Boards.AsNoTracking().SingleOrDefaultAsync(b => b.Id == card.BoardId && b.ClosedAt == null && !b.IsTemplate, cancellationToken);
            var send = mine == 1 && board is not null && card is { CompletedAt: null, ArchivedAt: null, ListArchivedAt: null };
            var created = send
                ? await notices.AddAsync(board!, actorId: null, [new BoardNotice(BoardNotices.Due, card.Id, $"{card.Title} is due {When(card.RemindMinutes ?? 0)}", $"On {board!.Name}")], cancellationToken)
                : [];
            await transaction.CommitAsync(cancellationToken);
            await notices.DeliverAsync(created, cancellationToken);
            db.ChangeTracker.Clear();
        }
    }

    private static string When(int minutes) => minutes switch
    {
        0 => "now",
        _ when minutes % (24 * 60) == 0 => In(minutes / (24 * 60), "day"),
        _ when minutes % 60 == 0 => In(minutes / 60, "hour"),
        _ => In(minutes, "minute"),
    };

    private static string In(int count, string unit) => string.Create(CultureInfo.InvariantCulture, $"in {count} {unit}{(count == 1 ? "" : "s")}");
}

/// <summary>
/// Puts what people have not read yet into one email each: at once, or an hour after the first of
/// it, as they chose. What they read in the meantime is left out, and so is a board they can no
/// longer read.
/// </summary>
internal sealed class BoardEmailJob(AppDbContext db, BoardGrants grants, EmailOutbox outbox, IConfiguration configuration, TimeProvider time)
{
    private const int MaxLines = 20;
    private const int Batch = 100;

    private static readonly TimeSpan _hour = TimeSpan.FromHours(1);

    [DisableConcurrentExecution(timeoutInSeconds: 60)]
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var hourAgo = now - _hour;
        var people = await db.BoardNoticeEmails.AsNoTracking()
            .GroupBy(e => e.UserId)
            .Select(g => new { UserId = g.Key, First = g.Min(e => e.CreatedAt) })
            .Where(g => g.First <= hourAgo || db.BoardEmailPreferences.Any(p => p.UserId == g.UserId && p.Frequency == BoardEmailFrequencies.Instant))
            .OrderBy(g => g.First).Take(Batch)
            .ToListAsync(cancellationToken);
        foreach (var person in people)
        {
            await SendAsync(person.UserId, cancellationToken);
            db.ChangeTracker.Clear();
        }

        outbox.SendSoon();
    }

    private async Task SendAsync(long userId, CancellationToken cancellationToken)
    {
        var waiting = await (
            from email in db.BoardNoticeEmails
            where email.UserId == userId
            join notice in db.UserNotifications on email.NotificationId equals notice.Id
            join card in db.Cards on email.CardId equals card.Id
            orderby email.NotificationId
            select new { Email = email, Notice = notice, card.BoardId }).ToListAsync(cancellationToken);
        db.BoardNoticeEmails.RemoveRange(waiting.Select(w => w.Email));

        var readable = new HashSet<long>();
        foreach (var board in waiting.Select(w => w.BoardId).Distinct())
        {
            if (await grants.FindAsync(userId, board, cancellationToken) is { Level: >= BoardLevel.Read })
            {
                readable.Add(board);
            }
        }

        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(u => u.Id == userId, cancellationToken);
        var off = await db.BoardEmailPreferences.AnyAsync(p => p.UserId == userId && p.Frequency == BoardEmailFrequencies.Off, cancellationToken);
        var unread = waiting.Where(w => w.Notice.ReadAt is null && readable.Contains(w.BoardId)).ToList();
        if (unread.Count > 0 && !off && user is { EmailConfirmed: true, DisabledAt: null, Email: { } to })
        {
            var site = SiteUrl.From(configuration);
            var link = unread.Select(w => w.Email.CardId).Distinct().Count() == 1
                ? string.Create(CultureInfo.InvariantCulture, $"{site}/account/boards/{unread[0].BoardId}?card={unread[0].Email.CardId}")
                : $"{site}/account/boards";
            outbox.Add(to, EmailTemplates.BoardUpdates(
                user.DisplayName, [.. unread.Take(MaxLines).Select(w => $"{w.Notice.Title}. {w.Notice.Body}")], unread.Count, unread[0].Notice.Title, link));
        }

        await db.SaveChangesAsync(cancellationToken);
    }
}
