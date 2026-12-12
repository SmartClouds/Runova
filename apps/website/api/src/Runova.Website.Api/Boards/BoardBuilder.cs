using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>Fills a board that was just made (E140): from a blueprint, or as a copy of another board.</summary>
internal sealed class BoardBuilder(AppDbContext db, BoardGrants grants, CardTransfer transfer)
{
    /// <summary>Why this person can not make one more board in the team, or null when they can.</summary>
    public async Task<ProblemHttpResult?> RefusalAsync(long userId, long teamId) =>
        await db.TeamMembers.Where(m => m.TeamId == teamId && m.UserId == userId).Select(m => m.Role).SingleOrDefaultAsync() switch
        {
            null => ApiProblems.Of(ProblemTypes.NotFound, "There is no such team for this account."),
            var role when !TeamRoles.CanWrite(role) => ApiProblems.Of(ProblemTypes.Forbidden, "A Viewer can read the team's boards but not make one."),
            _ when await db.Boards.CountAsync(b => b.TeamId == teamId) >= BoardLimits.BoardsPerTeam =>
                ApiProblems.Of(ProblemTypes.Conflict, $"A team has up to {BoardLimits.BoardsPerTeam} boards. Delete some closed ones first."),
            _ => null,
        };

    /// <summary>Puts a blueprint's rows on the board. It has to be clean: see <see cref="BoardBlueprints.Clean"/>.</summary>
    public async Task FillAsync(BoardWrite write, BoardBlueprint from)
    {
        var board = write.Board;
        var labels = from.Labels.Select(l => BlueprintMapper.ToLabel(l, board.Id)).ToList();
        Positions.Spread(labels);
        write.Stamp(labels);
        db.BoardLabels.AddRange(labels);
        var fields = from.Fields.Select(f => BlueprintMapper.ToField(f, board.Id)).ToList();
        Positions.Spread(fields);
        write.Stamp(fields);
        db.BoardFields.AddRange(fields);
        var lists = from.Lists.Select(l => BlueprintMapper.ToList(l, board.Id, write.Now)).ToList();
        Positions.Spread(lists);
        write.Stamp(lists);
        foreach (var (list, plan) in lists.Zip(from.Lists))
        {
            list.ArchivedAt = plan.Archived ? write.Now : null;
        }

        db.BoardLists.AddRange(lists);
        await db.SaveChangesAsync();
        foreach (var (list, _) in lists.Zip(from.Lists).Where(l => l.Second.Completes))
        {
            AddRule(write, $"Complete cards in {list.Name}", new RuleDefinition(
                new RulePart { Type = RuleTriggers.CardAdded, ListId = list.Id }, [], [new RulePart { Type = RuleActions.Complete }]));
        }

        var cards = new List<(Card Card, BlueprintCard From)>();
        foreach (var (list, plan) in lists.Zip(from.Lists))
        {
            var made = plan.Cards.Select(c => (Card: CardTransfer.NewCard(write, list.Id, c.Title), From: c)).ToList();
            foreach (var (card, its) in made)
            {
                BlueprintMapper.Fill(its, card);
                card.CompletedAt = its.Completed ? write.Now : null;
                card.ArchivedAt = its.Archived ? write.Now : null;
                card.RemindAt = CardTransfer.RemindAt(card, write.Now);
            }

            Positions.Spread(made.Select(m => m.Card));
            cards.AddRange(made);
        }

        db.Cards.AddRange(cards.Select(c => c.Card));
        await db.SaveChangesAsync();

        var people = await PeopleByNameAsync(write.Board);
        foreach (var (card, its) in cards)
        {
            db.CardLabels.AddRange(its.Labels.Select(l => new CardLabel { CardId = card.Id, LabelId = labels[l].Id }));
            db.CardMembers.AddRange(its.Members.Where(people.ContainsKey).Select(m => people[m]).Distinct()
                .Select(p => new CardMember { CardId = card.Id, UserId = p, AssignedAt = write.Now }));
            db.CardFieldValues.AddRange(its.Fields.Select(v => (Field: fields[v.Field], v.Value))
                .Select(v => new CardFieldValue { CardId = card.Id, FieldId = v.Field.Id, Value = v.Field.Options.Find(o => o.Name == v.Value)?.Id ?? v.Value }));
            db.BoardAttachments.AddRange(its.Links.Select(l => BlueprintMapper.ToAttachment(l, board.Id, card.Id, write.Actor, write.Now)));
            db.CardComments.AddRange(its.Comments.Select(c => BlueprintMapper.ToComment(c, card.Id)));
        }

        var checklists = cards.SelectMany(c =>
        {
            var made = c.From.Checklists.Select(l => (Row: BlueprintMapper.ToChecklist(l, c.Card.Id), From: l)).ToList();
            Positions.Spread(made.Select(m => m.Row));
            return made;
        }).ToList();
        db.Checklists.AddRange(checklists.Select(c => c.Row));
        await db.SaveChangesAsync();
        foreach (var (checklist, its) in checklists)
        {
            var items = its.Items.Select(i => BlueprintMapper.ToItem(
                i, checklist.Id, checklist.CardId, i.Assignee is { } name && people.TryGetValue(name, out var person) ? person : null, i.Done ? write.Now : null)).ToList();
            Positions.Spread(items);
            db.ChecklistItems.AddRange(items);
        }

        await db.SaveChangesAsync();
    }

    /// <summary>
    /// Copies another board: its open lists, labels, fields, picture and rules, and its open cards
    /// with what is on them if they are wanted. Comments, votes and activity are not copied, and
    /// a rule that names something that stays behind is not either.
    /// </summary>
    public async Task CopyAsync(BoardWrite to, Board from, bool withCards)
    {
        var board = to.Board;
        if (from.BackgroundFileId is { } pictureId && await db.BoardAttachments.AsNoTracking().SingleOrDefaultAsync(a => a.Id == pictureId) is { } picture)
        {
            var copy = new BoardAttachment { BoardId = board.Id };
            BoardMapper.CopyTo(picture, copy);
            db.BoardAttachments.Add(copy);
            await db.SaveChangesAsync();
            board.BackgroundFileId = copy.Id;
        }

        var oldLabels = await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == from.Id).OrderBy(l => l.Position).ToListAsync();
        var labels = oldLabels.ConvertAll(l => BoardMapper.ToCopy(l, board.Id, board.Revision));
        db.BoardLabels.AddRange(labels);
        var oldFields = await db.BoardFields.AsNoTracking().Where(f => f.BoardId == from.Id).OrderBy(f => f.Position).ToListAsync();
        var fields = oldFields.ConvertAll(f => BoardMapper.ToCopy(f, board.Id, board.Revision));
        db.BoardFields.AddRange(fields);
        var oldLists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == from.Id && l.ArchivedAt == null).OrderBy(l => l.Position).ToListAsync();
        var lists = oldLists.ConvertAll(l => BoardMapper.ToCopy(l, board.Id, board.Revision, to.Now));
        db.BoardLists.AddRange(lists);
        await db.SaveChangesAsync();

        var copies = new BoardCopy(
            oldLists.Zip(lists).ToDictionary(p => p.First.Id, p => p.Second.Id),
            oldLabels.Zip(labels).ToDictionary(p => p.First.Id, p => p.Second.Id),
            oldFields.Zip(fields).ToDictionary(p => p.First.Id, p => p.Second.Id),
            []);
        if (withCards)
        {
            foreach (var list in oldLists)
            {
                var cards = await transfer.OpenCardsAsync(list.Id);
                var made = await transfer.CopyAsync(to, cards, copies.Lists[list.Id], within: copies);
                foreach (var (old, copy) in cards.Zip(made))
                {
                    copies.Cards[old.Id] = copy.Id;
                }
            }
        }

        foreach (var rule in await db.BoardRules.AsNoTracking().Where(r => r.BoardId == from.Id).OrderBy(r => r.Id).ToListAsync())
        {
            if (copies.Of(rule.Definition) is { } definition)
            {
                AddRule(to, rule.Name, definition, rule.Enabled);
            }
        }

        await db.SaveChangesAsync();
    }

    private void AddRule(BoardWrite write, string name, RuleDefinition definition, bool enabled = true)
    {
        var rule = new BoardRule { BoardId = write.Board.Id, Name = name.Length <= BoardLimits.RuleName ? name : name[..BoardLimits.RuleName], CreatedBy = write.Actor, CreatedAt = write.Now };
        BoardRuleEndpoints.Set(rule, definition, enabled, write.Now);
        db.BoardRules.Add(rule);
    }

    /// <summary>Those who can read the board, by name. Two people with one name are left out: giving the work to the wrong one is worse than to nobody.</summary>
    private async Task<Dictionary<string, long>> PeopleByNameAsync(Board board) =>
        (await grants.PeopleAsync(board)).GroupBy(p => p.DisplayName, StringComparer.OrdinalIgnoreCase)
            .Where(g => g.Count() == 1)
            .ToDictionary(g => g.Key, g => g.Single().UserId, StringComparer.OrdinalIgnoreCase);
}

/// <summary>What each row of a board became on the copy of it, by the old row's id.</summary>
internal sealed record BoardCopy(Dictionary<long, long> Lists, Dictionary<long, long> Labels, Dictionary<long, long> Fields, Dictionary<long, long> Cards)
{
    /// <summary>The rule with the copy's rows in it, or null when it names something that was not copied.</summary>
    public RuleDefinition? Of(RuleDefinition rule)
    {
        List<RulePart?> trigger = [Of(rule.Trigger)];
        var conditions = rule.Conditions.Select(Of).ToList();
        var actions = rule.Actions.Select(Of).ToList();
        return trigger.Concat(conditions).Concat(actions).Any(p => p is null)
            ? null
            : new RuleDefinition(trigger[0]!, [.. conditions.OfType<RulePart>()], [.. actions.OfType<RulePart>()]);
    }

    private RulePart? Of(RulePart part)
    {
        var there = Has(Lists, part.ListId) && Has(Lists, part.FromListId) && Has(Labels, part.LabelId) && Has(Fields, part.FieldId) && Has(Cards, part.CardId);
        return !there ? null : part with
        {
            ListId = To(Lists, part.ListId),
            FromListId = To(Lists, part.FromListId),
            LabelId = To(Labels, part.LabelId),
            FieldId = To(Fields, part.FieldId),
            CardId = To(Cards, part.CardId),
        };
    }

    private static bool Has(Dictionary<long, long> ids, long? id) => id is not { } known || ids.ContainsKey(known);

    private static long? To(Dictionary<long, long> ids, long? id) => id is { } known ? ids[known] : null;
}
