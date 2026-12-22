using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Copies cards, and moves them between lists and boards. A card that gets to another board takes
/// its labels along by name and color and its field values by name and type, and keeps only the
/// people who can open that board.
/// </summary>
internal sealed class CardTransfer(AppDbContext db, BoardGrants grants)
{
    /// <summary>The open cards of a list, in order, tracked.</summary>
    public Task<List<Card>> OpenCardsAsync(long listId) =>
        db.Cards.Where(c => c.ListId == listId && c.ArchivedAt == null).OrderBy(c => c.Position).ThenBy(c => c.Id).ToListAsync();

    /// <summary>The last open card of a list, tracked, or nothing. All that a card which goes to the bottom needs to find its place.</summary>
    public Task<List<Card>> LastCardAsync(long listId) =>
        db.Cards.Where(c => c.ListId == listId && c.ArchivedAt == null).OrderByDescending(c => c.Position).ThenByDescending(c => c.Id).Take(1).ToListAsync();

    /// <summary>Why a board can not take this many more cards, or null when it can.</summary>
    public async Task<string?> NoRoomAsync(long boardId, int more)
    {
        var held = await db.Cards.Where(c => c.BoardId == boardId)
            .GroupBy(c => c.BoardId).Select(g => new { All = g.Count(), Open = g.Count(c => c.ArchivedAt == null) })
            .SingleOrDefaultAsync();
        return (held?.Open ?? 0) + more > BoardLimits.CardsPerBoard
            ? $"A board holds up to {BoardLimits.CardsPerBoard} open cards. Archive some first."
            : (held?.All ?? 0) + more > BoardLimits.AllCardsPerBoard
                ? $"A board holds up to {BoardLimits.AllCardsPerBoard} cards with the archived ones. Delete some of those first."
                : null;
    }

    /// <summary>A card with a number of its own, which has no place in the list yet.</summary>
    public static Card NewCard(BoardWrite write, long listId, string title)
    {
        var card = new Card
        {
            BoardId = write.Board.Id,
            ListId = listId,
            Number = ++write.Board.LastCardNumber,
            Title = title,
            CreatedBy = write.Actor,
            CreatedAt = write.Now,
            UpdatedAt = write.Now,
            ContentRevision = write.Board.Revision,
        };
        write.Stamp(card);
        return card;
    }

    /// <param name="by">One of <see cref="BoardSorts"/>.</param>
    public async Task SortAsync(BoardWrite write, BoardList list, string by)
    {
        var cards = await OpenCardsAsync(list.Id);
        List<Card> sorted = by switch
        {
            BoardSorts.Title => [.. cards.OrderBy(c => c.Title, StringComparer.OrdinalIgnoreCase)],
            BoardSorts.Due => [.. cards.OrderBy(c => c.DueAt is null).ThenBy(c => c.DueAt)],
            BoardSorts.Created => [.. cards.OrderBy(c => c.CreatedAt).ThenBy(c => c.Id)],
            _ => [.. cards.OrderByDescending(c => c.CreatedAt).ThenByDescending(c => c.Id)],
        };
        Positions.Spread(sorted);
        write.Stamp(sorted);
        write.Log(BoardActions.ListSorted, details: new { list = list.Name, by });
    }

    /// <summary>When a card's reminder goes out, or null when it has none or that time is past.</summary>
    public static DateTimeOffset? RemindAt(Card card, DateTimeOffset now) =>
        card is { DueAt: { } due, RemindMinutes: { } minutes, CompletedAt: null, ArchivedAt: null, IsTemplate: false } && due.AddMinutes(-minutes) is var at && at > now ? at : null;

    /// <summary>
    /// Makes the next card of one that repeats and was just completed: in the list it was set to
    /// repeat in, with its dates moved on and nothing ticked. The old card stops repeating, so
    /// completing it again makes no second one. Null when there is no room for another card.
    /// </summary>
    public async Task<Card?> RepeatAsync(BoardWrite write, Card card)
    {
        if (card is not { RepeatUnit: { } unit, DueAt: { } due } || await NoRoomAsync(card.BoardId, 1) is not null)
        {
            return null;
        }

        var listId = await db.BoardLists.Where(l => l.Id == card.RepeatListId && l.BoardId == card.BoardId && l.ArchivedAt == null)
            .Select(l => (long?)l.Id).SingleOrDefaultAsync() ?? card.ListId;
        var moved = new CardRepeat(unit, card.RepeatEvery, card.RepeatDay, card.RepeatOffset).Next(due, write.Now) - due;
        var next = (await CopyAsync(write, [card], listId, repeats: true))[0];
        next.DueAt = due + moved;
        next.StartAt += moved;
        next.RepeatListId = listId;
        next.RemindAt = RemindAt(next, write.Now);
        foreach (var item in await db.ChecklistItems.Where(i => i.CardId == next.Id).ToListAsync())
        {
            item.DoneAt = null;
            item.DueAt += moved;
        }

        card.RepeatUnit = null;
        card.RepeatListId = null;
        return next;
    }

    /// <summary>
    /// Copies cards to the end of a list, or to a place in it when there is one card. The copies
    /// are saved when this returns, so they have ids.
    /// </summary>
    /// <param name="within">When the whole board is copied: what its rows became. The cards stay what they are then, templates too.</param>
    /// <param name="repeats">Whether a copy repeats as its card does. Two cards that each make the next one are rarely what people want.</param>
    public async Task<IReadOnlyList<Card>> CopyAsync(BoardWrite to, IReadOnlyList<Card> cards, long toListId, string? title = null, Place? place = null, bool repeats = false, BoardCopy? within = null)
    {
        var siblings = await OpenCardsAsync(toListId);
        var copies = new List<Card>();
        foreach (var card in cards)
        {
            var copy = NewCard(to, toListId, card.Title);
            BoardMapper.CopyTo(card, copy);
            copy.Title = title ?? card.Title;
            copy.IsTemplate = within is not null && card.IsTemplate;
            copy.RemindAt = RemindAt(copy, to.Now);
            if (within is not null)
            {
                copy.RepeatListId = card.RepeatListId is { } again && within.Lists.TryGetValue(again, out var there) ? there : null;
            }
            else if (!repeats)
            {
                copy.RepeatUnit = null;
                copy.RepeatListId = null;
            }

            to.Stamp(Positions.Place(copy, siblings, place ?? Place.Bottom));
            siblings.Add(copy);
            copies.Add(copy);
            db.Cards.Add(copy);
        }

        await db.SaveChangesAsync();
        var ids = cards.Select(c => c.Id).ToList();
        var labels = (await db.CardLabels.AsNoTracking().Where(l => ids.Contains(l.CardId)).ToListAsync()).ToLookup(l => l.CardId, l => l.LabelId);
        var members = (await db.CardMembers.AsNoTracking().Where(m => ids.Contains(m.CardId)).ToListAsync()).ToLookup(m => m.CardId, m => m.UserId);
        var carried = within?.Labels ?? await CarryLabelsAsync(to, cards, labels.SelectMany(l => l).ToHashSet());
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

        var copyOf = cards.Zip(copies).ToDictionary(c => c.First.Id, c => c.Second);
        await CopyContentsAsync(to, ids, copyOf, readers, within);
        foreach (var card in cards.Where(c => c.CoverFileId is not null))
        {
            copyOf[card.Id].CoverFileId = card.CoverFileId;
        }

        await CopyAttachmentsAsync(to, ids, copyOf);
        await db.SaveChangesAsync();
        return copies;
    }

    /// <summary>Copies checklists and field values. People who can not open the board are not given an item.</summary>
    private async Task CopyContentsAsync(BoardWrite to, List<long> ids, Dictionary<long, Card> copyOf, IReadOnlySet<long> readers, BoardCopy? within)
    {
        var checklists = await db.Checklists.AsNoTracking().Where(c => ids.Contains(c.CardId)).ToListAsync();
        var copies = checklists.ConvertAll(c => new Checklist { CardId = copyOf[c.CardId].Id, Name = c.Name, Position = c.Position });
        db.Checklists.AddRange(copies);
        await db.SaveChangesAsync();
        var listOf = checklists.Zip(copies).ToDictionary(c => c.First.Id, c => c.Second);
        foreach (var item in await db.ChecklistItems.AsNoTracking().Where(i => ids.Contains(i.CardId)).OrderBy(i => i.Id).ToListAsync())
        {
            var copy = new ChecklistItem { ChecklistId = listOf[item.ChecklistId].Id, CardId = copyOf[item.CardId].Id };
            BoardMapper.CopyTo(item, copy);
            copy.AssigneeId = item.AssigneeId is { } person && readers.Contains(person) ? person : null;
            db.ChecklistItems.Add(copy);
        }

        var values = await db.CardFieldValues.AsNoTracking().Where(v => ids.Contains(v.CardId)).ToListAsync();
        var carried = within is null
            ? await CarryValuesAsync(to, values)
            : [.. values.Where(v => within.Fields.ContainsKey(v.FieldId)).Select(v => (v.CardId, within.Fields[v.FieldId], v.Value))];
        foreach (var (cardId, fieldId, value) in carried)
        {
            db.CardFieldValues.Add(new CardFieldValue { CardId = copyOf[cardId].Id, FieldId = fieldId, Value = value });
        }
    }

    /// <summary>Gives each copy rows of its own for the same files and links, and its own cover among them.</summary>
    private async Task CopyAttachmentsAsync(BoardWrite to, List<long> ids, Dictionary<long, Card> copyOf)
    {
        var attachments = await db.BoardAttachments.AsNoTracking().Where(a => a.CardId != null && ids.Contains(a.CardId.Value)).OrderBy(a => a.Id).ToListAsync();
        var copies = attachments.ConvertAll(a =>
        {
            var copy = new BoardAttachment { BoardId = to.Board.Id, CardId = copyOf[a.CardId!.Value].Id };
            BoardMapper.CopyTo(a, copy);
            return copy;
        });
        db.BoardAttachments.AddRange(copies);
        await db.SaveChangesAsync();
        foreach (var (attachment, copy) in attachments.Zip(copies))
        {
            var card = copyOf[attachment.CardId!.Value];
            card.CoverFileId = card.CoverFileId == attachment.Id ? copy.Id : card.CoverFileId;
        }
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
        await DropUnreadableAsync(to, ids, [.. readers]);
        var values = await db.CardFieldValues.Where(v => ids.Contains(v.CardId)).ToListAsync();
        db.CardFieldValues.RemoveRange(values);
        db.CardLabels.RemoveRange(labels);
        await db.SaveChangesAsync();
        db.CardLabels.AddRange(labels
            .Where(l => carried.ContainsKey(l.LabelId))
            .Select(l => (l.CardId, LabelId: carried[l.LabelId])).Distinct()
            .Select(l => new CardLabel { CardId = l.CardId, LabelId = l.LabelId }));
        db.CardFieldValues.AddRange((await CarryValuesAsync(to, values))
            .Select(v => new CardFieldValue { CardId = v.CardId, FieldId = v.FieldId, Value = v.Value }));
        await db.BoardAttachments.Where(a => a.CardId != null && ids.Contains(a.CardId.Value))
            .ExecuteUpdateAsync(a => a.SetProperty(x => x.BoardId, to.Board.Id));

        var siblings = toListId is { } listId ? await OpenCardsAsync(listId) : null;
        foreach (var card in cards)
        {
            await from.BuryAsync(BoardItemKinds.Card, card.Id);
            await to.UnburyAsync(BoardItemKinds.Card, card.Id);
            card.BoardId = to.Board.Id;
            card.Number = ++to.Board.LastCardNumber;
            card.RepeatListId = null;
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
    /// Takes checklist items and watches from people who can not open the board a card moves to,
    /// and relations to cards of a team that is not the new board's.
    /// </summary>
    private async Task DropUnreadableAsync(BoardWrite to, List<long> ids, List<long> readers)
    {
        await db.ChecklistItems.Where(i => ids.Contains(i.CardId) && i.AssigneeId != null && !readers.Contains(i.AssigneeId.Value))
            .ExecuteUpdateAsync(i => i.SetProperty(x => x.AssigneeId, (long?)null));
        await db.CardWatchers.Where(w => ids.Contains(w.CardId) && !readers.Contains(w.UserId)).ExecuteDeleteAsync();
        var theirs = db.Cards.Where(c => ids.Contains(c.Id) || db.Boards.Any(b => b.Id == c.BoardId && b.TeamId == to.Board.TeamId)).Select(c => c.Id);
        await db.CardRelations
            .Where(r => (ids.Contains(r.CardId) && !theirs.Contains(r.OtherId)) || (ids.Contains(r.OtherId) && !theirs.Contains(r.CardId)))
            .ExecuteDeleteAsync();
    }

    /// <summary>
    /// Field values as they are on the target board: in the same field on the same board, or in one
    /// with the same name and type, made when there is none. A choice goes by its name too.
    /// </summary>
    private async Task<List<(long CardId, long FieldId, string Value)>> CarryValuesAsync(BoardWrite to, List<CardFieldValue> values)
    {
        if (values.Count == 0)
        {
            return [];
        }

        var ids = values.Select(v => v.FieldId).ToHashSet();
        var old = await db.BoardFields.AsNoTracking().Where(f => ids.Contains(f.Id)).OrderBy(f => f.Position).ToListAsync();
        if (old.All(f => f.BoardId == to.Board.Id))
        {
            return values.ConvertAll(v => (v.CardId, v.FieldId, v.Value));
        }

        var theirs = await db.BoardFields.Where(f => f.BoardId == to.Board.Id).ToListAsync();
        var carried = new Dictionary<(long FieldId, string Value), (long FieldId, string Value)>();
        var taken = new HashSet<BoardField>();
        foreach (var field in old)
        {
            // Two fields can have the same name, and then each needs one of its own to go to.
            var match = theirs.Find(f => !taken.Contains(f) && f.Type == field.Type && string.Equals(f.Name, field.Name, StringComparison.OrdinalIgnoreCase));
            if (match is null)
            {
                if (theirs.Count >= BoardLimits.FieldsPerBoard)
                {
                    continue;
                }

                match = new BoardField { BoardId = to.Board.Id, Name = field.Name, Type = field.Type, OnCard = field.OnCard };
                to.Stamp(match);
                to.Stamp(Positions.Place(match, theirs, Place.Bottom));
                db.BoardFields.Add(match);
                theirs.Add(match);
            }

            taken.Add(match);
            foreach (var value in values.Where(v => v.FieldId == field.Id).Select(v => v.Value).Distinct())
            {
                if (OnBoard(to, match, field, value) is { } same)
                {
                    await db.SaveChangesAsync();
                    carried[(field.Id, value)] = (match.Id, same);
                }
            }
        }

        return
        [
            .. from value in values
               where carried.ContainsKey((value.FieldId, value.Value))
               let there = carried[(value.FieldId, value.Value)]
               select (value.CardId, there.FieldId, there.Value),
        ];
    }

    /// <summary>The value as the field on the other board has it. A choice it does not offer yet is added to it, while there is room.</summary>
    private static string? OnBoard(BoardWrite to, BoardField match, BoardField field, string value)
    {
        if (field.Type != BoardFieldTypes.Select)
        {
            return value;
        }

        if (field.Options.Find(o => o.Id == value) is not { } option)
        {
            return null;
        }

        if (match.Options.Find(o => string.Equals(o.Name, option.Name, StringComparison.OrdinalIgnoreCase)) is { } same)
        {
            return same.Id;
        }

        if (match.Options.Count >= BoardLimits.OptionsPerField)
        {
            return null;
        }

        // Its id is free on the other field, or it would be one of the choices of a field this one was copied from.
        var added = new BoardFieldOption { Id = match.Options.Any(o => o.Id == option.Id) ? BoardFieldEndpoints.NewOptionId() : option.Id, Name = option.Name, Color = option.Color };
        match.Options = [.. match.Options, added];
        to.Stamp(match);
        return added.Id;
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
