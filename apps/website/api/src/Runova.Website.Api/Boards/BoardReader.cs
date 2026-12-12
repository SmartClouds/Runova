using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Reads boards for someone whose access was checked. The grant's board was read first, so its
/// revision is never newer than the rows here: a change made meanwhile comes again with the next
/// changes, and is never missed.
/// </summary>
internal sealed class BoardReader(AppDbContext db, BoardGrants grants)
{
    /// <summary>More changed cards than this, and reading the board again is the shorter way.</summary>
    public const int MaxChanges = 1000;

    public async Task<BoardSummaryDto> SummaryAsync(long userId, BoardGrant grant, CancellationToken cancellationToken = default) =>
        (await SummariesAsync(userId, [grant], cancellationToken))[0];

    public async Task<IReadOnlyList<BoardSummaryDto>> SummariesAsync(long userId, IReadOnlyList<BoardGrant> mine, CancellationToken cancellationToken = default)
    {
        var ids = mine.Select(g => g.Board.Id).ToList();
        var states = await db.BoardUserStates.AsNoTracking()
            .Where(s => s.UserId == userId && ids.Contains(s.BoardId))
            .ToDictionaryAsync(s => s.BoardId, cancellationToken);
        var open = await OpenCards().Where(c => ids.Contains(c.BoardId))
            .GroupBy(c => c.BoardId).Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.Key, g => g.Count, cancellationToken);
        return [.. mine.Select(g => ToSummary(g, states.GetValueOrDefault(g.Board.Id), open.GetValueOrDefault(g.Board.Id)))];
    }

    public async Task<BoardDto> BoardAsync(long userId, BoardGrant grant, CancellationToken cancellationToken = default)
    {
        var id = grant.Board.Id;
        var lists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == id && l.ArchivedAt == null).OrderBy(l => l.Position).ToListAsync(cancellationToken);
        var labels = await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == id).OrderBy(l => l.Position).ToListAsync(cancellationToken);
        var cards = await CardsAsync(OpenCards().Where(c => c.BoardId == id).OrderBy(c => c.Position), cancellationToken);
        return new BoardDto(
            await SummaryAsync(userId, grant, cancellationToken),
            [.. lists.Select(BoardMapper.ToDto)],
            [.. labels.Select(BoardMapper.ToDto)],
            await grants.PeopleAsync(grant.Board, cancellationToken),
            cards);
    }

    public async Task<BoardChangesDto> ChangesAsync(long userId, BoardGrant grant, long since, CancellationToken cancellationToken = default)
    {
        var id = grant.Board.Id;
        var summary = await SummaryAsync(userId, grant, cancellationToken);
        var people = await grants.PeopleAsync(grant.Board, cancellationToken);
        var changed = db.Cards.AsNoTracking().Where(c => c.BoardId == id && c.Revision > since);

        // A revision the board never had means the client holds another database's board.
        if (since > grant.Board.Revision || await changed.Take(MaxChanges + 1).CountAsync(cancellationToken) > MaxChanges)
        {
            return new BoardChangesDto(grant.Board.Revision, Reload: true, summary, people, [], [], [], []);
        }

        var lists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == id && l.Revision > since).ToListAsync(cancellationToken);
        var labels = await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == id && l.Revision > since).ToListAsync(cancellationToken);
        var deleted = await db.BoardTombstones.AsNoTracking().Where(t => t.BoardId == id && t.Revision > since).OrderBy(t => t.Revision).ToListAsync(cancellationToken);
        return new BoardChangesDto(
            grant.Board.Revision,
            Reload: false,
            summary,
            people,
            [.. lists.Select(BoardMapper.ToDto)],
            [.. labels.Select(BoardMapper.ToDto)],
            await CardsAsync(changed, cancellationToken),
            [.. deleted.Select(BoardMapper.ToDto)]);
    }

    public async Task<CardDto> CardAsync(long cardId, CancellationToken cancellationToken = default) =>
        (await CardsAsync(db.Cards.AsNoTracking().Where(c => c.Id == cardId), cancellationToken)).Single();

    public async Task<CardDetailDto> CardDetailAsync(Card card, CancellationToken cancellationToken = default) =>
        new(
            await CardAsync(card.Id, cancellationToken),
            card.Description,
            card.CreatedBy,
            await db.Users.AsNoTracking().Where(u => u.Id == card.CreatedBy).Select(u => u.DisplayName).SingleOrDefaultAsync(cancellationToken),
            card.ContentRevision.ToString(CultureInfo.InvariantCulture));

    /// <summary>
    /// The cards a query picks, in its order, each with its labels and members. A description can
    /// be long, so a board is only told whether there is one.
    /// </summary>
    public async Task<IReadOnlyList<CardDto>> CardsAsync(IQueryable<Card> query, CancellationToken cancellationToken = default)
    {
        var cards = await query.ProjectToLight().ToListAsync(cancellationToken);
        if (cards.Count == 0)
        {
            return [];
        }

        var ids = cards.ConvertAll(c => c.Card.Id);
        var labels = (await db.CardLabels.AsNoTracking().Where(l => ids.Contains(l.CardId)).OrderBy(l => l.LabelId).ToListAsync(cancellationToken))
            .ToLookup(l => l.CardId, l => l.LabelId);
        var members = (await db.CardMembers.AsNoTracking().Where(m => ids.Contains(m.CardId)).OrderBy(m => m.AssignedAt).ThenBy(m => m.UserId).ToListAsync(cancellationToken))
            .ToLookup(m => m.CardId, m => m.UserId);
        return
        [
            .. cards.Select(c => BoardMapper.ToDto(new CardRow
            {
                Card = c.Card,
                HasDescription = c.HasDescription,
                LabelIds = [.. labels[c.Card.Id]],
                MemberIds = [.. members[c.Card.Id]],
            })),
        ];
    }

    /// <summary>Cards people see on a board: not archived, and in a list that is not archived either.</summary>
    private IQueryable<Card> OpenCards() =>
        db.Cards.AsNoTracking().Where(c => c.ArchivedAt == null && db.BoardLists.Any(l => l.Id == c.ListId && l.ArchivedAt == null));

    private static BoardSummaryDto ToSummary(BoardGrant grant, BoardUserState? state, int openCards)
    {
        var known = grant.Level > BoardLevel.NameOnly;
        var summary = BoardMapper.ToSummary(
            grant.Board, grant.TeamName, grant.Level, state?.StarredAt is not null, state?.Watching ?? false, state?.LastOpenedAt, known ? openCards : null);

        // Someone who may only know that the board is there gets its name and nothing it says.
        return known ? summary : summary with { Description = null };
    }
}
