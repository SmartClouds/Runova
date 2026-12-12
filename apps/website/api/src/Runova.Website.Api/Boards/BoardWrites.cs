using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Runova.Website.Api.Notifications;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>The answers every board endpoint shares.</summary>
internal static class BoardProblems
{
    public static long Me(this HttpContext http) => long.Parse(http.User.FindFirstValue(ClaimTypes.NameIdentifier)!, CultureInfo.InvariantCulture);

    /// <summary>Also the answer for a board that is there but not for the caller, so ids tell a stranger nothing.</summary>
    public static ProblemHttpResult NoBoard() => ApiProblems.Of(ProblemTypes.NotFound, "There is no such board for this account.");

    public static ProblemHttpResult NoList() => ApiProblems.Of(ProblemTypes.NotFound, "There is no such list for this account.");

    public static ProblemHttpResult NoCard() => ApiProblems.Of(ProblemTypes.NotFound, "There is no such card for this account.");

    public static ProblemHttpResult NoLabel() => ApiProblems.Of(ProblemTypes.NotFound, "There is no such label for this account.");

    public static ProblemHttpResult No(string what) => ApiProblems.Of(ProblemTypes.NotFound, $"There is no such {what} for this account.");

    public static ProblemHttpResult CardFull(string what, int limit) =>
        ApiProblems.Of(ProblemTypes.Conflict, string.Create(CultureInfo.InvariantCulture, $"A card holds up to {limit} {what}."));

    public static ProblemHttpResult Full(string what, int limit) =>
        ApiProblems.Of(ProblemTypes.Conflict, string.Create(CultureInfo.InvariantCulture, $"A board holds up to {limit} {what}."));

    /// <summary>Why this grant can not do something that needs <paramref name="needed"/>, or null when it can.</summary>
    public static ProblemHttpResult? Refusal(BoardGrant? grant, BoardLevel needed) => grant?.Level switch
    {
        null or < BoardLevel.Read => NoBoard(),
        { } level when level >= needed => null,
        _ when needed == BoardLevel.Manage => ApiProblems.Of(ProblemTypes.Forbidden, "Only the board's admins can do this."),
        _ => ApiProblems.Of(ProblemTypes.Forbidden, "You can read this board but not change it."),
    };
}

/// <summary>
/// One change to a board: the board's row is locked and the change has the next revision. Nothing
/// is saved until <see cref="CommitAsync"/>, which also tells everyone who has the board open.
/// </summary>
internal sealed class BoardWrite(
    AppDbContext db, BoardFeed feed, BoardNotices notices, IDbContextTransaction transaction, BoardGrant grant, long actorId, DateTimeOffset now)
    : IAsyncDisposable
{
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private readonly HashSet<long> _alsoTell = [];
    private readonly List<BoardNotice> _notices = [];

    public BoardGrant Grant => grant;

    /// <summary>The locked row, tracked.</summary>
    public Board Board => grant.Board;

    public long ActorId => actorId;

    public DateTimeOffset Now => now;

    /// <summary>The other board of a change that takes something from one to another.</summary>
    public BoardWrite? Other { get; init; }

    /// <summary>Set when the change shows on the list of boards too.</summary>
    public bool Home { get; set; }

    /// <summary>Marks a row as changed, so clients read it with the board's changes.</summary>
    public void Stamp(IRevised row) => row.Revision = Board.Revision;

    public void Stamp(IEnumerable<IRevised> rows)
    {
        foreach (var row in rows)
        {
            Stamp(row);
        }
    }

    /// <summary>Remembers that a row is gone from this board. The caller deletes or moves the row itself.</summary>
    public async Task BuryAsync(string kind, long id)
    {
        await UnburyAsync(kind, id);
        db.BoardTombstones.Add(new BoardTombstone { BoardId = Board.Id, Kind = kind, ItemId = id, Revision = Board.Revision });
    }

    /// <summary>Forgets that a row was gone, when it comes back from another board.</summary>
    public Task UnburyAsync(string kind, long id) =>
        db.BoardTombstones.Where(t => t.BoardId == Board.Id && t.Kind == kind && t.ItemId == id).ExecuteDeleteAsync();

    public void Log(string action, long? cardId = null, object? details = null) =>
        db.BoardActivities.Add(new BoardActivity
        {
            BoardId = Board.Id,
            CardId = cardId,
            ActorId = actorId,
            Action = action,
            Details = details is null ? null : JsonSerializer.Serialize(details, _json),
            At = now,
        });

    /// <summary>Someone who loses the board with this change, and has to hear it all the same.</summary>
    public void AlsoTell(long userId) => _alsoTell.Add(userId);

    /// <summary>
    /// Has people hear about a card once this is committed. With no <paramref name="people"/> it is
    /// everyone on the card and everyone who watches it or its board.
    /// </summary>
    /// <param name="title">What happened, with <see cref="BoardNotices.Actor"/> for who did it.</param>
    public void Tell(string kind, Card card, string title, IReadOnlySet<long>? people = null, string? body = null) =>
        _notices.Add(new BoardNotice(kind, card.Id, title, body ?? $"On {Board.Name}", people));

    public async Task CommitAsync()
    {
        await db.SaveChangesAsync();
        var told = (await notices.AddAsync(Board, actorId, _notices)).ToList();
        if (Other is not null)
        {
            told.AddRange(await notices.AddAsync(Other.Board, actorId, Other._notices));
        }

        await transaction.CommitAsync();
        await feed.ChangedAsync(Board, Home, _alsoTell);
        if (Other is { } other)
        {
            await feed.ChangedAsync(other.Board, other.Home, other._alsoTell);
        }

        await notices.DeliverAsync(told);
    }

    // Disposing a transaction that was committed does nothing; one that was not is rolled back.
    public ValueTask DisposeAsync() => transaction.DisposeAsync();
}

/// <summary>A change that may begin, or the answer that says why not.</summary>
internal readonly record struct BoardBegin(BoardWrite? Write, ProblemHttpResult? Problem);

/// <summary>Opens a <see cref="BoardWrite"/> for someone who may make the change.</summary>
internal sealed class BoardWrites(AppDbContext db, BoardGrants grants, BoardFeed feed, BoardNotices notices, TimeProvider time)
{
    /// <param name="evenClosed">Opening a closed board again, or deleting it. Everything else is refused on one.</param>
    /// <param name="otherBoardId">A second board the change needs to write to as well.</param>
    public async Task<BoardBegin> BeginAsync(long userId, long boardId, BoardLevel needed, bool evenClosed = false, long? otherBoardId = null)
    {
        var (grant, problem) = await CheckAsync(userId, boardId, needed, evenClosed);
        if (grant is null)
        {
            return new BoardBegin(null, problem);
        }

        BoardGrant? other = null;
        if (otherBoardId is { } otherId && otherId != boardId)
        {
            (other, problem) = await CheckAsync(userId, otherId, BoardLevel.Write, evenClosed: false);
            if (other is null)
            {
                return new BoardBegin(null, problem);
            }
        }

        var transaction = await db.Database.BeginTransactionAsync();
        try
        {
            // In id order, so two changes that need the same two boards never wait for each other.
            var ids = other is null ? [boardId] : new[] { boardId, other.Board.Id };
            var locked = await db.Boards
                .FromSql($"SELECT * FROM \"Boards\" WHERE \"Id\" = ANY({ids}) ORDER BY \"Id\" FOR UPDATE")
                .AsTracking()
                .ToListAsync();

            // It may have been closed, hidden or deleted while this waited for the lock, or the caller taken off it.
            var mine = await RecheckAsync(userId, boardId, locked);
            var theirs = other is null ? null : await RecheckAsync(userId, other.Board.Id, locked);
            var refusal = Refusal(mine, needed, evenClosed) ?? (other is null ? null : Refusal(theirs, BoardLevel.Write, evenClosed: false));
            if (refusal is not null)
            {
                await transaction.DisposeAsync();
                return new BoardBegin(null, refusal);
            }

            var now = time.GetUtcNow();
            foreach (var board in locked)
            {
                board.Revision++;
            }

            var second = theirs is null ? null : new BoardWrite(db, feed, notices, transaction, theirs, userId, now);
            return new BoardBegin(new BoardWrite(db, feed, notices, transaction, mine!, userId, now) { Other = second }, null);
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    private async Task<(BoardGrant? Grant, ProblemHttpResult? Problem)> CheckAsync(long userId, long boardId, BoardLevel needed, bool evenClosed)
    {
        var grant = await grants.FindAsync(userId, boardId);
        return Refusal(grant, needed, evenClosed) is { } problem ? (null, problem) : (grant, null);
    }

    private static ProblemHttpResult? Refusal(BoardGrant? grant, BoardLevel needed, bool evenClosed) =>
        BoardProblems.Refusal(grant, needed) is { } refusal
            ? refusal
            : !evenClosed && grant!.Board.ClosedAt is not null
                ? ApiProblems.Of(ProblemTypes.Conflict, "This board is closed. Open it again to change it.")
                : null;

    private async Task<BoardGrant?> RecheckAsync(long userId, long boardId, List<Board> locked) =>
        locked.Find(b => b.Id == boardId) is { } board && await grants.FindAsync(userId, boardId) is { } grant ? grant with { Board = board } : null;
}

/// <summary>
/// Tells everyone who can open a board that it changed (E138). The message names the board and its
/// revision and nothing on it, so it can not leak a card to the wrong person.
/// </summary>
internal sealed partial class BoardFeed(BoardGrants grants, IHubContext<NotificationsHub, INotificationsClient> hub, ILogger<BoardFeed> logger)
{
    public async Task ChangedAsync(Board board, bool home, IReadOnlyCollection<long> alsoTell) =>
        await SendAsync(board, home, (await grants.ListenersAsync(board)).Union(alsoTell));

    // A message that gets lost costs nothing: a client reads the changes when it connects again.
    public async Task SendAsync(Board board, bool home, IEnumerable<long> userIds)
    {
        try
        {
            await hub.Clients.Users([.. userIds.Select(id => id.ToString(CultureInfo.InvariantCulture))])
                .BoardChanged(new BoardChangedDto(board.TeamId, board.Id, board.Revision, home));
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            LogSendFailed(logger, board.Id, e);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "A change to board {BoardId} could not be sent to its clients")]
    private static partial void LogSendFailed(ILogger logger, long boardId, Exception exception);
}
