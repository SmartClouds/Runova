using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// What can be done to a card, for a person at an endpoint and for a rule alike (E140): the change
/// itself, the activity, who hears of it, and the event that can set off rules. Each says whether
/// it changed anything. The caller stamps the card.
/// </summary>
internal sealed class CardActs(AppDbContext db, CardTransfer transfer)
{
    /// <summary>How much of a comment the activity and a notice show.</summary>
    private const int Excerpt = 200;

    /// <summary>Completes a card or opens it again. One that repeats makes the next card when it is completed.</summary>
    public async Task<bool> CompleteAsync(BoardWrite write, Card card, bool completed)
    {
        if (completed == card.CompletedAt is not null)
        {
            return false;
        }

        card.CompletedAt = completed ? write.Now : null;
        card.RemindAt = CardTransfer.RemindAt(card, write.Now);
        write.Log(completed ? BoardActions.CardCompleted : BoardActions.CardReopened, card.Id, new { card = card.Title });
        write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} {(completed ? "completed" : "reopened")} {card.Title}");
        write.Happened(card, completed ? RuleTriggers.CardCompleted : RuleTriggers.CardReopened);
        if (completed && await transfer.RepeatAsync(write, card) is { } next)
        {
            write.Log(BoardActions.CardRepeated, next.Id, new { card = next.Title, next.DueAt });
            write.Happened(next, RuleTriggers.CardCreated, next.ListId);
        }

        return true;
    }

    /// <summary>Archives a card or brings it back to the end of its list.</summary>
    /// <returns>Why it can not come back, or null.</returns>
    public async Task<string?> ArchiveAsync(BoardWrite write, Card card, bool archived)
    {
        if (archived == card.ArchivedAt is not null)
        {
            return null;
        }

        if (!archived)
        {
            if (await transfer.NoRoomAsync(card.BoardId, 0) is { } full)
            {
                return full;
            }

            write.Stamp(Positions.Place(card, await transfer.OpenCardsAsync(card.ListId), Place.Bottom));
        }

        card.ArchivedAt = archived ? write.Now : null;
        card.RemindAt = CardTransfer.RemindAt(card, write.Now);
        write.Log(archived ? BoardActions.CardArchived : BoardActions.CardRestored, card.Id, new { card = card.Title });
        write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} {(archived ? "archived" : "restored")} {card.Title}");
        if (archived)
        {
            write.Happened(card, RuleTriggers.CardArchived);
        }

        return null;
    }

    /// <summary>Moves a card within its board. Only another list is worth telling anyone.</summary>
    public async Task MoveAsync(BoardWrite write, Card card, BoardList to, Place place)
    {
        var from = card.ListId;
        write.Stamp(Positions.Place(card, await transfer.OpenCardsAsync(to.Id), place));
        card.ListId = to.Id;
        if (from == to.Id)
        {
            return;
        }

        var was = await db.BoardLists.Where(l => l.Id == from).Select(l => l.Name).SingleAsync();
        write.Log(BoardActions.CardMoved, card.Id, new { card = card.Title, from = was, to = to.Name });
        write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} moved {card.Title} to {to.Name}");
        write.Happened(card, RuleTriggers.CardMoved, to.Id, from);
    }

    /// <summary>Sets both dates. A card that loses its due date no longer repeats, and one that gets another repeats on that day.</summary>
    public static bool SetDates(BoardWrite write, Card card, DateTimeOffset? startAt, DateTimeOffset? dueAt)
    {
        if (startAt == card.StartAt && dueAt == card.DueAt)
        {
            return false;
        }

        (card.StartAt, card.DueAt) = (startAt, dueAt);
        KeepRepeat(card);
        card.RemindAt = CardTransfer.RemindAt(card, write.Now);
        write.Log(BoardActions.CardDatesChanged, card.Id, new { card = card.Title, startAt, dueAt });
        write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} changed the dates of {card.Title}");
        write.Happened(card, RuleTriggers.DatesChanged);
        return true;
    }

    /// <summary>Makes how a card repeats fit its due date.</summary>
    public static void KeepRepeat(Card card)
    {
        if (card.DueAt is not { } due)
        {
            card.RepeatUnit = null;
            card.RepeatListId = null;
        }
        else if (card.RepeatUnit is not null)
        {
            card.RepeatDay = due.ToOffset(TimeSpan.FromMinutes(card.RepeatOffset)).Day;
        }
    }

    public async Task<bool> AddLabelAsync(BoardWrite write, Card card, BoardLabel label)
    {
        if (await db.CardLabels.AnyAsync(l => l.CardId == card.Id && l.LabelId == label.Id))
        {
            return false;
        }

        db.CardLabels.Add(new CardLabel { CardId = card.Id, LabelId = label.Id });
        write.Log(BoardActions.CardLabelled, card.Id, new { card = card.Title, label = label.Name, color = label.Color });
        write.Happened(card, RuleTriggers.LabelAdded, label.Id);
        return true;
    }

    /// <param name="labelId">The label to take off, or null for all of them.</param>
    public async Task<bool> RemoveLabelAsync(BoardWrite write, Card card, long? labelId)
    {
        var links = await db.CardLabels.Where(l => l.CardId == card.Id && (labelId == null || l.LabelId == labelId)).ToListAsync();
        foreach (var link in links)
        {
            var label = await db.BoardLabels.SingleAsync(l => l.Id == link.LabelId);
            db.CardLabels.Remove(link);
            write.Log(BoardActions.CardUnlabelled, card.Id, new { card = card.Title, label = label.Name, color = label.Color });
            write.Happened(card, RuleTriggers.LabelRemoved, label.Id);
        }

        return links.Count > 0;
    }

    /// <summary>Puts someone on a card. The caller has checked that they can open the board.</summary>
    public async Task<bool> AssignAsync(BoardWrite write, Card card, long userId, string name)
    {
        if (await db.CardMembers.AnyAsync(m => m.CardId == card.Id && m.UserId == userId))
        {
            return false;
        }

        db.CardMembers.Add(new CardMember { CardId = card.Id, UserId = userId, AssignedAt = write.Now });
        write.Log(BoardActions.CardAssigned, card.Id, new { card = card.Title, userId, name });
        TellAssigned(write, card, [userId]);
        write.Happened(card, RuleTriggers.MemberAdded, userId);
        return true;
    }

    public static void TellAssigned(BoardWrite write, Card card, IEnumerable<long> people) =>
        write.Tell(BoardNotices.Assigned, card, $"{BoardNotices.Actor} put you on {card.Title}", people.ToHashSet());

    /// <param name="userId">Who to take off, or null for everyone.</param>
    public async Task<bool> UnassignAsync(BoardWrite write, Card card, long? userId)
    {
        var members = await db.CardMembers.Where(m => m.CardId == card.Id && (userId == null || m.UserId == userId)).ToListAsync();
        foreach (var member in members)
        {
            var name = await db.Users.Where(u => u.Id == member.UserId).Select(u => u.DisplayName).SingleAsync();
            db.CardMembers.Remove(member);
            write.Log(BoardActions.CardUnassigned, card.Id, new { card = card.Title, userId = member.UserId, name });
            write.Happened(card, RuleTriggers.MemberRemoved, member.UserId);
        }

        return members.Count > 0;
    }

    /// <param name="value">As <see cref="BoardFieldTypes.TryClean"/> gives it: null clears the field.</param>
    public async Task<bool> SetFieldAsync(BoardWrite write, Card card, BoardField field, string? value)
    {
        var row = await db.CardFieldValues.SingleOrDefaultAsync(v => v.CardId == card.Id && v.FieldId == field.Id);
        if (row?.Value == value)
        {
            return false;
        }

        if (value is null)
        {
            db.CardFieldValues.Remove(row!);
        }
        else if (row is null)
        {
            db.CardFieldValues.Add(new CardFieldValue { CardId = card.Id, FieldId = field.Id, Value = value });
        }
        else
        {
            row.Value = value;
        }

        write.Log(BoardActions.FieldSet, card.Id, new { card = card.Title, field = field.Name, value = field.Options.Find(o => o.Id == value)?.Name ?? value });
        write.Happened(card, RuleTriggers.FieldChanged, field.Id, text: value);
        return true;
    }

    /// <summary>Adds a checklist at the end of the card's, with these to tick off. Both are saved. False when the card is full.</summary>
    public async Task<(Checklist Checklist, List<ChecklistItem> Items)?> AddChecklistAsync(BoardWrite write, Card card, string name, Place place, IEnumerable<string> items)
    {
        var siblings = await db.Checklists.Where(c => c.CardId == card.Id).ToListAsync();
        if (siblings.Count >= BoardLimits.ChecklistsPerCard)
        {
            return null;
        }

        var checklist = new Checklist { CardId = card.Id, Name = name };
        Positions.Place(checklist, siblings, place);
        db.Checklists.Add(checklist);
        await db.SaveChangesAsync();
        var rows = items.Select(i => new ChecklistItem { ChecklistId = checklist.Id, CardId = card.Id, Text = i }).ToList();
        Positions.Spread(rows);
        db.ChecklistItems.AddRange(rows);
        write.Log(BoardActions.ChecklistAdded, card.Id, new { card = card.Title, checklist = name });
        await db.SaveChangesAsync();
        return (checklist, rows);
    }

    /// <summary>Adds a comment, by whoever makes the change or by a rule, and saves it. Null when the card is full.</summary>
    public async Task<CardComment?> CommentAsync(BoardWrite write, Card card, string text, BoardRule? rule = null)
    {
        if (await db.CardComments.CountAsync(c => c.CardId == card.Id) >= BoardLimits.CommentsPerCard)
        {
            return null;
        }

        var comment = new CardComment
        {
            CardId = card.Id,
            AuthorId = rule is null ? write.ActorId : null,
            Via = rule is null ? null : CommentSources.Rule,
            ByName = rule?.Name,
            Text = text,
            CreatedAt = write.Now,
        };
        db.CardComments.Add(comment);
        await db.SaveChangesAsync();
        var excerpt = BoardMentions.Plain(text, Excerpt);
        write.Log(BoardActions.CommentAdded, card.Id, new { card = card.Title, commentId = comment.Id, text = excerpt });
        await TellMentionedAsync(write, card, text, new HashSet<long>());
        write.Tell(BoardNotices.Commented, card, $"{BoardNotices.Actor} commented on {card.Title}", body: excerpt);

        // What a rule writes is no news to the rules.
        if (rule is null)
        {
            write.Happened(card, RuleTriggers.CommentAdded, text: text);
        }

        return comment;
    }

    /// <summary>Tells the people a comment names, except those it already named before it was edited.</summary>
    public async Task TellMentionedAsync(BoardWrite write, Card card, string text, IReadOnlySet<long> before, bool everyoneBefore = false)
    {
        var mentioned = BoardMentions.In(text);
        var people = mentioned.UserIds.Except(before).ToHashSet();
        if (mentioned.Everyone && !everyoneBefore)
        {
            people.UnionWith(await db.TeamMembers.Where(m => m.TeamId == write.Board.TeamId).Select(m => m.UserId).ToListAsync());
        }

        if (people.Count > 0)
        {
            write.Tell(BoardNotices.Mentioned, card, $"{BoardNotices.Actor} mentioned you on {card.Title}", people, BoardMentions.Plain(text, Excerpt));
        }
    }
}
