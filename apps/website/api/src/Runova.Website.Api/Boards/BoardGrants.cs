using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>A board with what one person may do with it.</summary>
internal sealed record BoardGrant(Board Board, string TeamName, string TeamRole, string? BoardRole)
{
    public BoardLevel Level => BoardAccess.For(TeamRole, Board.Visibility, BoardRole);
}

/// <summary>
/// Who may see which boards. Every endpoint asks here; nothing else reads the membership tables to
/// decide access.
/// </summary>
internal sealed class BoardGrants(AppDbContext db)
{
    /// <summary>The caller's grant on a board, or null when it is not there for them at all.</summary>
    public async Task<BoardGrant?> FindAsync(long userId, long boardId, CancellationToken cancellationToken = default) =>
        await Grants(userId).SingleOrDefaultAsync(g => g.Board.Id == boardId, cancellationToken) is { } row && ToGrant(row) is { Level: > BoardLevel.None } grant
            ? grant
            : null;

    /// <summary>Whether the card is there and the person can read its board.</summary>
    public async Task<bool> ReadsCardAsync(long userId, long cardId, CancellationToken cancellationToken = default) =>
        await db.Cards.Where(c => c.Id == cardId).Select(c => (long?)c.BoardId).SingleOrDefaultAsync(cancellationToken) is { } boardId
        && await FindAsync(userId, boardId, cancellationToken) is { Level: >= BoardLevel.Read };

    /// <summary>Every board the person can see, the private ones a team Owner only knows by name too.</summary>
    public async Task<IReadOnlyList<BoardGrant>> ListAsync(long userId, bool closed, CancellationToken cancellationToken = default) =>
        [.. (await Grants(userId).Where(g => g.Board.ClosedAt != null == closed).ToListAsync(cancellationToken))
            .Select(ToGrant)
            .Where(g => g.Level > BoardLevel.None)
            .OrderBy(g => g.Board.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(g => g.Board.Id)];

    /// <summary>Everyone who can read the board, by name.</summary>
    public async Task<IReadOnlyList<BoardPersonDto>> PeopleAsync(Board board, CancellationToken cancellationToken = default)
    {
        var members = await (
            from member in db.TeamMembers.AsNoTracking()
            where member.TeamId == board.TeamId
            join user in db.Users.AsNoTracking() on member.UserId equals user.Id
            select new
            {
                User = user,
                TeamRole = member.Role,
                BoardRole = db.BoardMembers.Where(m => m.BoardId == board.Id && m.UserId == user.Id).Select(m => m.Role).SingleOrDefault(),
            }).ToListAsync(cancellationToken);
        return
        [
            .. members
                .Select(m => (m.User, m.TeamRole, m.BoardRole, Level: BoardAccess.For(m.TeamRole, board.Visibility, m.BoardRole)))
                .Where(m => m.Level >= BoardLevel.Read)
                .OrderBy(m => m.User.DisplayName, StringComparer.OrdinalIgnoreCase).ThenBy(m => m.User.Id)
                .Select(m => BoardMapper.ToPerson(m.User, m.TeamRole, m.BoardRole, m.Level)),
        ];
    }

    /// <summary>The ids of everyone who can read the board.</summary>
    public async Task<IReadOnlySet<long>> ReadersAsync(Board board, CancellationToken cancellationToken = default) =>
        (await PeopleAsync(board, cancellationToken)).Select(p => p.UserId).ToHashSet();

    /// <summary>Those who hear that the board is there: its readers, and the team's Owners, who see its name.</summary>
    public async Task<IReadOnlySet<long>> ListenersAsync(Board board, CancellationToken cancellationToken = default)
    {
        var listeners = (await ReadersAsync(board, cancellationToken)).ToHashSet();
        listeners.UnionWith(await db.TeamMembers.AsNoTracking()
            .Where(m => m.TeamId == board.TeamId && m.Role == Data.Accounts.TeamRoles.Owner)
            .Select(m => m.UserId).ToListAsync(cancellationToken));
        return listeners;
    }

    private static BoardGrant ToGrant(GrantRow row) => new(row.Board, row.TeamName, row.TeamRole, row.BoardRole);

    private IQueryable<GrantRow> Grants(long userId) =>
        from board in db.Boards.AsNoTracking()
        join member in db.TeamMembers on board.TeamId equals member.TeamId
        join team in db.Teams on board.TeamId equals team.Id
        where member.UserId == userId
        select new GrantRow
        {
            Board = board,
            TeamName = team.Name,
            TeamRole = member.Role,
            BoardRole = db.BoardMembers.Where(m => m.BoardId == board.Id && m.UserId == userId).Select(m => m.Role).SingleOrDefault(),
        };

    private sealed record GrantRow
    {
        public required Board Board { get; init; }

        public required string TeamName { get; init; }

        public required string TeamRole { get; init; }

        public required string? BoardRole { get; init; }
    }
}
