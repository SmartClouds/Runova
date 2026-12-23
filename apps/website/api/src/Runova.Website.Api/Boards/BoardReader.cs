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

    /// <summary>The boards in the order the person put them in, and those they never placed after them.</summary>
    public async Task<IReadOnlyList<BoardSummaryDto>> SummariesAsync(long userId, IReadOnlyList<BoardGrant> mine, CancellationToken cancellationToken = default)
    {
        var ids = mine.Select(g => g.Board.Id).ToList();
        var states = await db.BoardUserStates.AsNoTracking()
            .Where(s => s.UserId == userId && ids.Contains(s.BoardId))
            .ToDictionaryAsync(s => s.BoardId, cancellationToken);
        var open = await OpenCards().Where(c => ids.Contains(c.BoardId))
            .GroupBy(c => c.BoardId).Select(g => new { g.Key, Count = g.Count() })
            .ToDictionaryAsync(g => g.Key, g => g.Count, cancellationToken);
        var shared = (await db.BoardShares.Where(s => ids.Contains(s.BoardId)).Select(s => s.BoardId).ToListAsync(cancellationToken)).ToHashSet();
        return [.. BoardOrder.InPlace(mine, g => states.GetValueOrDefault(g.Board.Id)?.Place).Select(g => ToSummary(g, states.GetValueOrDefault(g.Board.Id), open.GetValueOrDefault(g.Board.Id), shared.Contains(g.Board.Id)))];
    }

    private async Task<IReadOnlyList<BoardButtonDto>> ButtonsAsync(long boardId, CancellationToken cancellationToken) =>
    [
        .. (await db.BoardRules.AsNoTracking()
            .Where(r => r.BoardId == boardId && r.Enabled && (r.Trigger == RuleTriggers.CardButton || r.Trigger == RuleTriggers.BoardButton))
            .OrderBy(r => r.Id).ToListAsync(cancellationToken)).Select(BoardMapper.ToButton),
    ];

    public async Task<BoardDto> BoardAsync(long userId, BoardGrant grant, CancellationToken cancellationToken = default)
    {
        var id = grant.Board.Id;
        var lists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == id && l.ArchivedAt == null).OrderBy(l => l.Position).ToListAsync(cancellationToken);
        var labels = await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == id).OrderBy(l => l.Position).ToListAsync(cancellationToken);
        var fields = await db.BoardFields.AsNoTracking().Where(f => f.BoardId == id).OrderBy(f => f.Position).ToListAsync(cancellationToken);
        var cards = await CardsAsync(OpenCards().Where(c => c.BoardId == id).OrderBy(c => c.Position), cancellationToken);
        return new BoardDto(
            await SummaryAsync(userId, grant, cancellationToken),
            [.. lists.Select(BoardMapper.ToDto)],
            [.. labels.Select(BoardMapper.ToDto)],
            [.. fields.Select(BoardMapper.ToDto)],
            await grants.PeopleAsync(grant.Board, cancellationToken),
            await ButtonsAsync(id, cancellationToken),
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
            return new BoardChangesDto(grant.Board.Revision, Reload: true, summary, people, [], [], [], null, [], []);
        }

        var lists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == id && l.Revision > since).ToListAsync(cancellationToken);
        var labels = await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == id && l.Revision > since).ToListAsync(cancellationToken);
        var fields = await db.BoardFields.AsNoTracking().Where(f => f.BoardId == id && f.Revision > since).ToListAsync(cancellationToken);
        var deleted = await db.BoardTombstones.AsNoTracking().Where(t => t.BoardId == id && t.Revision > since).OrderBy(t => t.Revision).ToListAsync(cancellationToken);
        return new BoardChangesDto(
            grant.Board.Revision,
            Reload: false,
            summary,
            people,
            [.. lists.Select(BoardMapper.ToDto)],
            [.. labels.Select(BoardMapper.ToDto)],
            [.. fields.Select(BoardMapper.ToDto)],
            grant.Board.RulesRevision > since ? await ButtonsAsync(id, cancellationToken) : null,
            await CardsAsync(changed, cancellationToken),
            [.. deleted.Select(BoardMapper.ToDto)]);
    }

    public async Task<CardDto> CardAsync(long cardId, CancellationToken cancellationToken = default) =>
        (await CardsAsync(db.Cards.AsNoTracking().Where(c => c.Id == cardId), cancellationToken)).Single();

    /// <param name="userId">Who reads it: whether they watch it, and which related cards they can see, is theirs.</param>
    public async Task<CardDetailDto> CardDetailAsync(long userId, Card card, CancellationToken cancellationToken = default)
    {
        var checklists = await db.Checklists.AsNoTracking().Where(c => c.CardId == card.Id).OrderBy(c => c.Position).ToListAsync(cancellationToken);
        var items = (await db.ChecklistItems.AsNoTracking().Where(i => i.CardId == card.Id).OrderBy(i => i.Position).ToListAsync(cancellationToken)).ToLookup(i => i.ChecklistId);
        var attachments = await db.BoardAttachments.AsNoTracking().Where(a => a.CardId == card.Id).OrderByDescending(a => a.Id).ToListAsync(cancellationToken);
        var people = attachments.Select(a => a.CreatedBy).Append(card.CreatedBy).OfType<long>().Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => people.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancellationToken);
        string? NameOf(long? id) => id is { } known ? names.GetValueOrDefault(known) : null;
        return new CardDetailDto(
            await CardAsync(card.Id, cancellationToken),
            card.Description,
            card.CreatedBy,
            NameOf(card.CreatedBy),
            card.ContentRevision.ToString(CultureInfo.InvariantCulture),
            [.. checklists.Select(c => BoardMapper.ToDto(c, [.. items[c.Id].Select(BoardMapper.ToDto)]))],
            [.. attachments.Select(a => BoardMapper.ToDto(a, NameOf(a.CreatedBy)))],
            await RelationsAsync(userId, card.Id, cancellationToken),
            await db.CardVotes.Where(v => v.CardId == card.Id).OrderBy(v => v.UserId).Select(v => v.UserId).ToListAsync(cancellationToken),
            await db.CardWatchers.AnyAsync(w => w.CardId == card.Id && w.UserId == userId, cancellationToken),
            card.RemindMinutes,
            BoardMapper.ToRepeat(card));
    }

    /// <summary>The cards this one relates to, either way round, that the person can read.</summary>
    private async Task<List<CardRelationDto>> RelationsAsync(long userId, long cardId, CancellationToken cancellationToken)
    {
        var relations = await db.CardRelations.AsNoTracking().Where(r => r.CardId == cardId || r.OtherId == cardId).ToListAsync(cancellationToken);
        var ids = relations.ConvertAll(r => r.CardId == cardId ? r.OtherId : r.CardId);
        var others = await (
            from card in db.Cards.AsNoTracking()
            where ids.Contains(card.Id)
            join list in db.BoardLists on card.ListId equals list.Id
            orderby card.Id
            select new { Card = card, ListName = list.Name }).ToListAsync(cancellationToken);
        var boards = new Dictionary<long, BoardGrant?>();
        foreach (var board in others.Select(o => o.Card.BoardId).Distinct())
        {
            boards[board] = await grants.FindAsync(userId, board, cancellationToken) is { Level: >= BoardLevel.Read } grant ? grant : null;
        }

        return
        [
            .. from other in others
               let board = boards[other.Card.BoardId]?.Board
               where board is not null
               let relation = relations.Find(r => r.CardId == other.Card.Id || r.OtherId == other.Card.Id)
               let kind = relation.Kind == CardRelationKinds.Blocks && relation.OtherId == cardId ? CardRelationKinds.BlockedBy : relation.Kind
               select BoardMapper.ToRelation(other.Card, kind, board.Name, other.ListName),
        ];
    }

    /// <summary>
    /// The cards a query picks, in its order, each with what a board draws on it. A description can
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
        var fields = (await db.CardFieldValues.AsNoTracking().Where(v => ids.Contains(v.CardId)).OrderBy(v => v.FieldId).ToListAsync(cancellationToken))
            .ToLookup(v => v.CardId, v => new CardFieldDto(v.FieldId, v.Value));
        var items = await db.ChecklistItems.Where(i => ids.Contains(i.CardId))
            .GroupBy(i => i.CardId).Select(g => new { g.Key, All = g.Count(), Done = g.Count(i => i.DoneAt != null) })
            .ToDictionaryAsync(g => g.Key, g => (g.All, g.Done), cancellationToken);
        var comments = await CountAsync(db.CardComments.Where(c => ids.Contains(c.CardId)).Select(c => c.CardId), cancellationToken);
        var attachments = await CountAsync(db.BoardAttachments.Where(a => a.CardId != null && ids.Contains(a.CardId.Value)).Select(a => a.CardId!.Value), cancellationToken);
        var votes = await CountAsync(db.CardVotes.Where(v => ids.Contains(v.CardId)).Select(v => v.CardId), cancellationToken);
        return
        [
            .. cards.Select(c => BoardMapper.ToDto(new CardRow
            {
                Card = c.Card,
                HasDescription = c.HasDescription,
                LabelIds = [.. labels[c.Card.Id]],
                MemberIds = [.. members[c.Card.Id]],
                Fields = [.. fields[c.Card.Id]],
                ChecklistItems = items.GetValueOrDefault(c.Card.Id).All,
                ChecklistDone = items.GetValueOrDefault(c.Card.Id).Done,
                Comments = comments.GetValueOrDefault(c.Card.Id),
                Attachments = attachments.GetValueOrDefault(c.Card.Id),
                Votes = votes.GetValueOrDefault(c.Card.Id),
            })),
        ];
    }

    private static Task<Dictionary<long, int>> CountAsync(IQueryable<long> cardIds, CancellationToken cancellationToken) =>
        cardIds.GroupBy(c => c).Select(g => new { g.Key, Count = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.Count, cancellationToken);

    public IQueryable<Card> ArchivedCards() => db.Cards.AsNoTracking().Where(c => c.ArchivedAt != null);

    /// <summary>Cards people see on a board: not archived, and in a list that is not archived either.</summary>
    public IQueryable<Card> OpenCards() =>
        db.Cards.AsNoTracking().Where(c => c.ArchivedAt == null && db.BoardLists.Any(l => l.Id == c.ListId && l.ArchivedAt == null));

    private static BoardSummaryDto ToSummary(BoardGrant grant, BoardUserState? state, int openCards, bool shared)
    {
        var known = grant.Level > BoardLevel.NameOnly;
        var summary = BoardMapper.ToSummary(
            grant.Board, grant.TeamName, grant.Level, state?.StarredAt is not null, state?.Watching ?? false, state?.LastOpenedAt, known ? openCards : null, known && shared);

        // Someone who may only know that the board is there gets its name and nothing it says.
        return known ? summary : summary with { Description = null, BackgroundFileId = null };
    }
}
