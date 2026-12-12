using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Copies cards, and moves them between lists and boards. A card that gets to another board takes
/// its labels along by name and color, and keeps only the people who can open that board.
/// </summary>
internal sealed class CardTransfer(AppDbContext db, BoardGrants grants)
{
    /// <summary>The open cards of a list, in order, tracked.</summary>
    public Task<List<Card>> OpenCardsAsync(long listId) =>
        db.Cards.Where(c => c.ListId == listId && c.ArchivedAt == null).OrderBy(c => c.Position).ThenBy(c => c.Id).ToListAsync();

    /// <summary>Why a board can not take this many more cards, or null when it can.</summary>
    public async Task<string?> NoRoomAsync(long boardId, int more)
    {
        var open = await db.Cards.CountAsync(c => c.BoardId == boardId && c.ArchivedAt == null);
        var all = await db.Cards.CountAsync(c => c.BoardId == boardId);
        return open + more > BoardLimits.CardsPerBoard
            ? $"A board holds up to {BoardLimits.CardsPerBoard} open cards. Archive some first."
            : all + more > BoardLimits.AllCardsPerBoard
                ? $"A board holds up to {BoardLimits.AllCardsPerBoard} cards with the archived ones. Delete some of those first."
                : null;
    }

    /// <summary>
    /// Copies cards to the end of a list, or to a place in it when there is one card. The copies
    /// are saved when this returns, so they have ids.
    /// </summary>
    public async Task<IReadOnlyList<Card>> CopyAsync(BoardWrite to, IReadOnlyList<Card> cards, long toListId, string? title = null, Place? place = null)
    {
        var siblings = await OpenCardsAsync(toListId);
        var copies = new List<Card>();
        foreach (var card in cards)
        {
            var copy = new Card();
            BoardMapper.CopyTo(card, copy);
            copy.Title = title ?? card.Title;
            copy.BoardId = to.Board.Id;
            copy.ListId = toListId;
            copy.Number = ++to.Board.LastCardNumber;
            copy.CreatedBy = to.ActorId;
            copy.CreatedAt = copy.UpdatedAt = to.Now;
            copy.ContentRevision = to.Board.Revision;
            to.Stamp(copy);
            to.Stamp(Positions.Place(copy, siblings, place ?? Place.Bottom));
            siblings.Add(copy);
            copies.Add(copy);
            db.Cards.Add(copy);
        }

        await db.SaveChangesAsync();
        var ids = cards.Select(c => c.Id).ToList();
        var labels = (await db.CardLabels.AsNoTracking().Where(l => ids.Contains(l.CardId)).ToListAsync()).ToLookup(l => l.CardId, l => l.LabelId);
        var members = (await db.CardMembers.AsNoTracking().Where(m => ids.Contains(m.CardId)).ToListAsync()).ToLookup(m => m.CardId, m => m.UserId);
        var carried = await CarryLabelsAsync(to, cards, labels.SelectMany(l => l).ToHashSet());
        var readers = await grants.ReadersAsync(to.Board);
        for (var i = 0; i < cards.Count; i++)
        {
            foreach (var label in labels[cards[i].Id].Where(carried.ContainsKey).Select(l => carried[l]).Distinct())
            {
                db.CardLabels.Add(new CardLabel { CardId = copies[i].Id, LabelId = label });
            }

            foreach (var person in members[cards[i].Id].Where(readers.Contains))
            {
                db.CardMembers.Add(new CardMember { CardId = copies[i].Id, UserId = person, AssignedAt = to.Now });
            }
        }

        await db.SaveChangesAsync();
        return copies;
    }

    /// <summary>
    /// Takes cards off one board and puts them on another, in <paramref name="toListId"/>, or in
    /// the list they are in when that list moves with them.
    /// </summary>
    public async Task MoveToBoardAsync(BoardWrite from, BoardWrite to, IReadOnlyList<Card> cards, long? toListId = null, Place? place = null)
    {
        var ids = cards.Select(c => c.Id).ToList();
        var labels = await db.CardLabels.Where(l => ids.Contains(l.CardId)).ToListAsync();
        var carried = await CarryLabelsAsync(to, cards, labels.Select(l => l.LabelId).ToHashSet());
        var readers = await grants.ReadersAsync(to.Board);
        db.CardMembers.RemoveRange(await db.CardMembers.Where(m => ids.Contains(m.CardId) && !readers.Contains(m.UserId)).ToListAsync());
        db.CardLabels.RemoveRange(labels);
        await db.SaveChangesAsync();
        db.CardLabels.AddRange(labels
            .Where(l => carried.ContainsKey(l.LabelId))
            .Select(l => (l.CardId, LabelId: carried[l.LabelId])).Distinct()
            .Select(l => new CardLabel { CardId = l.CardId, LabelId = l.LabelId }));

        var siblings = toListId is { } listId ? await OpenCardsAsync(listId) : null;
        foreach (var card in cards)
        {
            await from.BuryAsync(BoardItemKinds.Card, card.Id);
            await to.UnburyAsync(BoardItemKinds.Card, card.Id);
            card.BoardId = to.Board.Id;
            card.Number = ++to.Board.LastCardNumber;
            card.UpdatedAt = to.Now;
            // Revisions count per board, so the old board's number would mean nothing here.
            card.ContentRevision = to.Board.Revision;
            to.Stamp(card);
            if (siblings is not null)
            {
                card.ListId = toListId!.Value;
                to.Stamp(Positions.Place(card, siblings, place ?? Place.Bottom));
                siblings.Add(card);
            }
        }
    }

    /// <summary>
    /// The labels of the target board that stand for these, by the old label's id: the same ones
    /// on the same board, or one with the same name and color, made when there is none.
    /// </summary>
    private async Task<Dictionary<long, long>> CarryLabelsAsync(BoardWrite to, IReadOnlyList<Card> cards, HashSet<long> labelIds)
    {
        if (labelIds.Count == 0)
        {
            return [];
        }

        var old = await db.BoardLabels.AsNoTracking().Where(l => labelIds.Contains(l.Id)).OrderBy(l => l.Position).ToListAsync();
        if (old.All(l => l.BoardId == to.Board.Id))
        {
            return old.ToDictionary(l => l.Id, l => l.Id);
        }

        var theirs = await db.BoardLabels.Where(l => l.BoardId == to.Board.Id).ToListAsync();
        var carried = new Dictionary<long, long>();
        foreach (var label in old)
        {
            var match = theirs.Find(l => l.Color == label.Color && string.Equals(l.Name, label.Name, StringComparison.OrdinalIgnoreCase));
            if (match is null)
            {
                if (theirs.Count >= BoardLimits.LabelsPerBoard)
                {
                    continue;
                }

                match = new BoardLabel { BoardId = to.Board.Id, Name = label.Name, Color = label.Color };
                to.Stamp(match);
                to.Stamp(Positions.Place(match, theirs, Place.Bottom));
                db.BoardLabels.Add(match);
                await db.SaveChangesAsync();
                theirs.Add(match);
            }

            carried[label.Id] = match.Id;
        }

        return carried;
    }
}
