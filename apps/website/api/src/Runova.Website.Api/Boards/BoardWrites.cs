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

    /// <summary>For anything asked of a share link: what is missing is never said.</summary>
    public static ProblemHttpResult NoSharedBoard() => ApiProblems.Of(ProblemTypes.NotFound, "There is nothing at this link. It may have been turned off.");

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
internal sealed class BoardWrite(BoardWriteServices services, IDbContextTransaction transaction, Board board, BoardGrant? grant, long? actor, DateTimeOffset now)
    : IAsyncDisposable
{
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private readonly HashSet<long> _alsoTell = [];
    private readonly List<BoardNotice> _notices = [];
    private readonly List<BoardActivity> _logged = [];
    private readonly List<(Card Card, CardEvent Event)> _events = [];
    private readonly AppDbContext _db = services.Db;

    /// <summary>What the person who makes the change may do. A change by a clock has none.</summary>
    public BoardGrant Grant => grant ?? throw new InvalidOperationException("Nobody asked for this change, so there is no grant.");

    /// <summary>The locked row, tracked.</summary>
    public Board Board => board;

    /// <summary>Who makes the change, for an endpoint, where there always is someone.</summary>
    public long ActorId => actor ?? throw new InvalidOperationException("Nobody asked for this change, so there is no actor.");

    /// <summary>Who makes the change, or null when a clock does.</summary>
    public long? Actor => actor;

    /// <summary>The rule that is at work now, which the activity and notices then name.</summary>
    public string? Rule { get; set; }

    /// <summary>What happened to cards so far, for the board's rules to hear.</summary>
    public IReadOnlyList<(Card Card, CardEvent Event)> Events => _events;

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
        _db.BoardTombstones.Add(new BoardTombstone { BoardId = Board.Id, Kind = kind, ItemId = id, Revision = Board.Revision });
    }

    /// <summary>Forgets that a row was gone, when it comes back from another board.</summary>
    public Task UnburyAsync(string kind, long id) =>
        _db.BoardTombstones.Where(t => t.BoardId == Board.Id && t.Kind == kind && t.ItemId == id).ExecuteDeleteAsync();

    public void Log(string action, long? cardId = null, object? details = null)
    {
        var activity = new BoardActivity
        {
            BoardId = Board.Id,
            CardId = cardId,
            ActorId = actor,
            Rule = Rule,
            Action = action,
            Details = details is null ? null : JsonSerializer.Serialize(details, _json),
            At = now,
        };
        _db.BoardActivities.Add(activity);
        _logged.Add(activity);
    }

    /// <summary>Stops tracking the activity so far, which has to be saved. For a change with so much of it that tracking it is slow.</summary>
    public void ForgetLogged()
    {
        foreach (var activity in _logged)
        {
            _db.Entry(activity).State = EntityState.Detached;
        }

        _logged.Clear();
    }

    /// <summary>Lets the board's rules know, which run when this is committed.</summary>
    public void Happened(Card card, string type, long? id = null, long? fromId = null, string? text = null) =>
        _events.Add((card, new CardEvent(type, id, fromId, text)));

    /// <summary>Someone who loses the board with this change, and has to hear it all the same.</summary>
    public void AlsoTell(long userId) => _alsoTell.Add(userId);

    /// <summary>
    /// Has people hear about a card once this is committed. With no <paramref name="people"/> it is
    /// everyone on the card and everyone who watches it or its board.
    /// </summary>
    /// <param name="title">What happened, with <see cref="BoardNotices.Actor"/> for who did it.</param>
    /// <param name="first">Ahead of the others: people get one notice per card and change, and this is the one to get.</param>
    public void Tell(string kind, Card card, string title, IReadOnlySet<long>? people = null, string? body = null, bool first = false) =>
        _notices.Insert(first ? 0 : _notices.Count, new BoardNotice(kind, card.Id, title, body ?? $"On {Board.Name}", people, Rule is null ? null : $"The rule \"{Rule}\""));

    public async Task CommitAsync()
    {
        await _db.SaveChangesAsync();
        await services.Rules.RunAsync(this);
        var told = (await services.Notices.AddAsync(Board, actor, _notices)).ToList();
        if (Other is not null)
        {
            await services.Rules.RunAsync(Other);
            told.AddRange(await services.Notices.AddAsync(Other.Board, actor, Other._notices));
        }

        await transaction.CommitAsync();
        await services.Feed.ChangedAsync(Board, Home, _alsoTell);
        if (Other is { } other)
        {
            await services.Feed.ChangedAsync(other.Board, other.Home, other._alsoTell);
        }

        await services.Notices.DeliverAsync(told);
    }

    // Disposing a transaction that was committed does nothing; one that was not is rolled back.
    public ValueTask DisposeAsync() => transaction.DisposeAsync();
}

/// <summary>What a change to a board works with.</summary>
internal sealed record BoardWriteServices(AppDbContext Db, BoardFeed Feed, BoardNotices Notices, BoardAutomation Rules);

/// <summary>A change that may begin, or the answer that says why not.</summary>
internal readonly record struct BoardBegin(BoardWrite? Write, ProblemHttpResult? Problem);

/// <summary>Opens a <see cref="BoardWrite"/> for someone who may make the change.</summary>
internal sealed class BoardWrites(BoardWriteServices services, BoardGrants grants, TimeProvider time)
{
    private readonly AppDbContext _db = services.Db;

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

        var transaction = await _db.Database.BeginTransactionAsync();
        try
        {
            // In id order, so two changes that need the same two boards never wait for each other.
            var ids = other is null ? [boardId] : new[] { boardId, other.Board.Id };
            var locked = await _db.Boards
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

            var second = theirs is null ? null : new BoardWrite(services, transaction, theirs.Board, theirs, userId, now);
            return new BoardBegin(new BoardWrite(services, transaction, mine!.Board, mine, userId, now) { Other = second }, null);
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    /// <summary>A change a clock makes, for a rule on a schedule. Null when the board is closed or gone, or a template, where nothing happens by itself.</summary>
    public async Task<BoardWrite?> BeginForClockAsync(long boardId, CancellationToken cancellationToken)
    {
        var transaction = await _db.Database.BeginTransactionAsync(cancellationToken);
        try
        {
            var board = await _db.Boards.FromSql($"SELECT * FROM \"Boards\" WHERE \"Id\" = {boardId} FOR UPDATE").AsTracking().SingleOrDefaultAsync(cancellationToken);
            if (board is not { ClosedAt: null, IsTemplate: false })
            {
                await transaction.DisposeAsync();
                return null;
            }

            board.Revision++;
            return new BoardWrite(services, transaction, board, grant: null, actor: null, time.GetUtcNow());
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    /// <summary>
    /// Makes a board and the change that fills it. Whoever makes it is its admin, whatever their
    /// role in the team. The caller has checked that they may, and that the team has room.
    /// </summary>
    public async Task<BoardWrite> BeginNewAsync(long userId, Board board)
    {
        var transaction = await _db.Database.BeginTransactionAsync();
        try
        {
            var now = time.GetUtcNow();
            board.Revision = board.RulesRevision = 1;
            board.CreatedBy = userId;
            board.CreatedAt = now;
            _db.Boards.Add(board);
            await _db.SaveChangesAsync();
            _db.BoardMembers.Add(new BoardMember { BoardId = board.Id, UserId = userId, Role = BoardRoles.Admin, AddedAt = now });
            await _db.SaveChangesAsync();
            return new BoardWrite(services, transaction, board, await grants.FindAsync(userId, board.Id), userId, now) { Home = true };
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
