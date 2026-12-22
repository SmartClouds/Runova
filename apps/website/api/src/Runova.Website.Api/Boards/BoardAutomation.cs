using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Runs a board's rules (E140), inside the change that set them off and before it commits, so the
/// change and what the rules made of it are one revision. What a rule does can set off another,
/// but a rule runs once per card in one change, which is what ends two rules that undo each other.
/// </summary>
internal sealed class BoardAutomation(AppDbContext db, BoardGrants grants, CardActs acts, CardTransfer transfer)
{
    /// <summary>The most runs one change can set off, or one per rule for each card it changed itself when that is more.</summary>
    public const int MaxRuns = 200;

    /// <summary>The most cards a rule with no card of its own takes on in one run. The rest wait for the next.</summary>
    public const int MaxCards = 500;

    /// <summary>Everything on the board that a rule can name.</summary>
    public async Task<RuleTargets> TargetsAsync(Board board, CancellationToken cancellationToken = default) => new()
    {
        Lists = (await db.BoardLists.Where(l => l.BoardId == board.Id && l.ArchivedAt == null).Select(l => l.Id).ToListAsync(cancellationToken)).ToHashSet(),
        Labels = (await db.BoardLabels.Where(l => l.BoardId == board.Id).Select(l => l.Id).ToListAsync(cancellationToken)).ToHashSet(),
        Templates = (await db.Cards.Where(c => c.BoardId == board.Id && c.IsTemplate && c.ArchivedAt == null).Select(c => c.Id).ToListAsync(cancellationToken)).ToHashSet(),
        People = await grants.ReadersAsync(board, cancellationToken),
        Fields = (await db.BoardFields.AsNoTracking().Where(f => f.BoardId == board.Id).ToListAsync(cancellationToken))
            .ToDictionary(f => f.Id, f => new RuleField(f.Type, [.. f.Options.Select(o => o.Id)])),
    };

    /// <summary>Has the rules hear what happened in a change so far, and what they do themselves after that.</summary>
    public async Task RunAsync(BoardWrite write)
    {
        if (write.Events.Count == 0)
        {
            return;
        }

        var rules = await db.BoardRules.Where(r => r.BoardId == write.Board.Id && r.Enabled && RuleTriggers.OnChange.Contains(r.Trigger)).OrderBy(r => r.Id).ToListAsync();
        if (rules.Count == 0)
        {
            return;
        }

        // Nothing here goes on after a save that failed, the whole change is rolled back. So the two
        // trips to the database that a savepoint adds to every save buy nothing.
        var savepoints = db.Database.AutoSavepointsEnabled;
        db.Database.AutoSavepointsEnabled = false;
        try
        {
            await HearAsync(write, rules);
        }
        finally
        {
            db.Database.AutoSavepointsEnabled = savepoints;
        }
    }

    private async Task HearAsync(BoardWrite write, List<BoardRule> rules)
    {
        RuleTargets? targets = null;
        var ran = new HashSet<(long Rule, long Card)>();

        // Moving a whole long list is no loop. Rules that keep making cards are.
        var most = Math.Max(MaxRuns, write.Events.Count * rules.Count);

        // The list of events grows while the rules work, and those count too.
        for (var i = 0; i < write.Events.Count; i++)
        {
            var (card, happened) = write.Events[i];
            foreach (var rule in rules.Where(r => RuleTriggers.Hears(r.Definition.Trigger, happened)))
            {
                var gone = card.BoardId != write.Board.Id || card.IsTemplate || (card.ArchivedAt is not null && rule.Trigger != RuleTriggers.CardArchived);
                if (gone || !ran.Add((rule.Id, card.Id)))
                {
                    continue;
                }

                if (ran.Count > most)
                {
                    AddRun(write, rule, card, 0, "It did not run: this change set off too many rules at once.");
                    await db.SaveChangesAsync();
                    return;
                }

                await StartAsync(write, rule, card, targets ??= await TargetsAsync(write.Board));
            }
        }

        await db.SaveChangesAsync();
    }

    /// <summary>
    /// Runs one rule, for a card or, with none, for every open card that meets its conditions. It
    /// reads cards from the database, so what was done to them before this has to be saved. What
    /// the rule does itself is saved when this returns.
    /// </summary>
    /// <returns>The run, or null when the card does not meet the conditions and nothing happened.</returns>
    public async Task<BoardRuleRun?> StartAsync(BoardWrite write, BoardRule rule, Card? card, RuleTargets? targets = null)
    {
        var definition = RuleParts.Clean(rule.Definition, targets ?? await TargetsAsync(write.Board), out var errors);
        if (errors.Count > 0)
        {
            return AddRun(write, rule, card, 0, errors.Values.First()[0]);
        }

        var asked = card is not null ? [card] : definition.Actions.All(a => RuleActions.IsOnce(a.Type)) ? [] : await OpenCardsAsync(write.Board.Id);
        var cards = (await FittingAsync(asked, definition.Conditions, write.Now)).Take(MaxCards).ToList();
        if (card is not null && cards.Count == 0)
        {
            return null;
        }

        write.Rule = rule.Name;
        try
        {
            string? problem = null;
            foreach (var action in definition.Actions)
            {
                problem = RuleActions.IsOnce(action.Type) ? await ActOnceAsync(write, rule, card, action) : await ActOnAllAsync(write, rule, cards, action);
                if (problem is not null)
                {
                    break;
                }
            }

            foreach (var changed in cards)
            {
                changed.UpdatedAt = write.Now;
                write.Stamp(changed);
            }

            // Saved with what the rule did: one change can set off hundreds of runs, and each trip to the database counts.
            var run = AddRun(write, rule, card, cards.Count, problem);
            await db.SaveChangesAsync();

            // Every save looks through every tracked row, and these are done with.
            db.Entry(run).State = EntityState.Detached;
            write.ForgetLogged();
            return run;
        }
        finally
        {
            write.Rule = null;
        }
    }

    private BoardRuleRun AddRun(BoardWrite write, BoardRule rule, Card? card, int cards, string? problem)
    {
        rule.LastRunAt = write.Now;
        rule.RunCount++;
        var run = new BoardRuleRun
        {
            RuleId = rule.Id,
            CardId = card?.Id,
            CardTitle = card?.Title,
            Cards = cards,
            Problem = problem,
            ActorId = write.Actor,
            At = write.Now,
        };
        db.BoardRuleRuns.Add(run);
        return run;
    }

    private Task<List<Card>> OpenCardsAsync(long boardId) =>
        db.Cards.Where(c => c.BoardId == boardId && c.ArchivedAt == null && !c.IsTemplate && db.BoardLists.Any(l => l.Id == c.ListId && l.ArchivedAt == null))
            .OrderBy(c => c.Position).ThenBy(c => c.Id).ToListAsync();

    /// <summary>The cards that meet the conditions. With no conditions that is all of them, and nothing has to be read.</summary>
    private async Task<IEnumerable<Card>> FittingAsync(IReadOnlyList<Card> cards, IReadOnlyCollection<RulePart> conditions, DateTimeOffset now)
    {
        if (conditions.Count == 0)
        {
            return cards;
        }

        var facts = await FactsAsync(cards);
        return cards.Where(c => RuleConditions.Match(conditions, facts[c.Id], now));
    }

    private async Task<Dictionary<long, CardFacts>> FactsAsync(IReadOnlyList<Card> cards)
    {
        var ids = cards.Select(c => c.Id).ToList();
        var labels = (await db.CardLabels.AsNoTracking().Where(l => ids.Contains(l.CardId)).ToListAsync()).ToLookup(l => l.CardId, l => l.LabelId);
        var members = (await db.CardMembers.AsNoTracking().Where(m => ids.Contains(m.CardId)).ToListAsync()).ToLookup(m => m.CardId, m => m.UserId);
        var fields = (await db.CardFieldValues.AsNoTracking().Where(v => ids.Contains(v.CardId)).ToListAsync()).ToLookup(v => v.CardId);
        var items = await db.ChecklistItems.Where(i => ids.Contains(i.CardId))
            .GroupBy(i => i.CardId).Select(g => new { g.Key, All = g.Count(), Done = g.Count(i => i.DoneAt != null) })
            .ToDictionaryAsync(g => g.Key, g => (g.All, g.Done));
        return cards.ToDictionary(c => c.Id, c => BoardMapper.ToFacts(
            c,
            labels[c.Id].ToHashSet(),
            members[c.Id].ToHashSet(),
            fields[c.Id].ToDictionary(v => v.FieldId, v => v.Value),
            items.GetValueOrDefault(c.Id).All,
            items.GetValueOrDefault(c.Id).Done));
    }

    private async Task<string?> ActOnAllAsync(BoardWrite write, BoardRule rule, List<Card> cards, RulePart action)
    {
        foreach (var card in cards)
        {
            if (await ActAsync(write, rule, card, action) is { } problem)
            {
                return problem;
            }

            await db.SaveChangesAsync();
        }

        return null;
    }

    /// <returns>Why it could not be done, or null.</returns>
    private async Task<string?> ActAsync(BoardWrite write, BoardRule rule, Card card, RulePart action)
    {
        switch (action.Type)
        {
            case RuleActions.Move:
                await acts.MoveAsync(write, card, await db.BoardLists.SingleAsync(l => l.Id == action.ListId), PlaceOf(action));
                return null;
            case RuleActions.Complete or RuleActions.Reopen:
                await acts.CompleteAsync(write, card, action.Type == RuleActions.Complete);
                return null;
            case RuleActions.Archive:
                return await acts.ArchiveAsync(write, card, archived: true);
            case RuleActions.AddLabel:
                await acts.AddLabelAsync(write, card, await db.BoardLabels.SingleAsync(l => l.Id == action.LabelId));
                return null;
            case RuleActions.RemoveLabel:
                await acts.RemoveLabelAsync(write, card, action.LabelId);
                return null;
            case RuleActions.AddMember:
                if ((action.UserId ?? write.Actor) is not { } person)
                {
                    return "Nobody set off this rule, so there is nobody to put on the card. Name someone in it.";
                }

                await acts.AssignAsync(write, card, person, await NameAsync(person) ?? "");
                return null;
            case RuleActions.RemoveMember:
                await acts.UnassignAsync(write, card, action.UserId);
                return null;
            case RuleActions.SetDue:
                var due = RuleSchedule.AtTime(RuleSchedule.Today(write.Now, action.TimeZone).AddDays(action.Days ?? 0), action.Minutes ?? 0, action.TimeZone);
                CardActs.SetDates(write, card, card.StartAt > due ? null : card.StartAt, due);
                return null;
            case RuleActions.ClearDue:
                CardActs.SetDates(write, card, card.StartAt, null);
                return null;
            case RuleActions.SetCover:
                card.CoverColor = action.Color;
                card.CoverFileId = null;
                return null;
            case RuleActions.SetField:
                var field = await db.BoardFields.AsNoTracking().SingleAsync(f => f.Id == action.FieldId);
                BoardFieldTypes.TryClean(field.Type, action.Value, [.. field.Options.Select(o => o.Id)], out var value, out _);
                await acts.SetFieldAsync(write, card, field, value);
                return null;
            case RuleActions.AddChecklist:
                return await acts.AddChecklistAsync(write, card, Line(action.Text!, BoardLimits.ChecklistName), Place.Bottom, action.Items!) is null
                    ? string.Create(CultureInfo.InvariantCulture, $"A card holds up to {BoardLimits.ChecklistsPerCard} checklists.")
                    : null;
            case RuleActions.Comment:
                return await acts.CommentAsync(write, card, await FillAsync(write, card, action.Text!), rule) is null
                    ? string.Create(CultureInfo.InvariantCulture, $"A card holds up to {BoardLimits.CommentsPerCard} comments.")
                    : null;
            case RuleActions.Notify:
                var people = action.UserId is { } told ? new HashSet<long> { told } : null;
                write.Tell(BoardNotices.Changed, card, await FillAsync(write, card, action.Text!), people, $"{card.Title}, on {write.Board.Name}", first: true);
                return null;
            default:
                return $"There is no action {action.Type}.";
        }
    }

    private async Task<string?> ActOnceAsync(BoardWrite write, BoardRule rule, Card? card, RulePart action)
    {
        // Find, because a rule that runs again and again in one change has its list at hand already.
        var list = await db.BoardLists.FindAsync(action.ListId) ?? throw new InvalidOperationException("The rule names a list that is gone.");
        if (action.Type == RuleActions.SortList)
        {
            await transfer.SortAsync(write, list, action.Value!);

            // The next action may ask the database which card is last.
            await db.SaveChangesAsync();
            return null;
        }

        if (await transfer.NoRoomAsync(write.Board.Id, 1) is { } full)
        {
            return full;
        }

        var title = action.Text is null ? null : Line(await FillAsync(write, card, action.Text), BoardLimits.CardTitle) is { Length: > 0 } filled ? filled : rule.Name;
        Card made;
        if (action.CardId is { } templateId)
        {
            made = (await transfer.CopyAsync(write, [await db.Cards.SingleAsync(c => c.Id == templateId)], list.Id, title, PlaceOf(action)))[0];
        }
        else
        {
            made = CardTransfer.NewCard(write, list.Id, title!);
            var place = PlaceOf(action);
            write.Stamp(Positions.Place(made, place == Place.Bottom ? await transfer.LastCardAsync(list.Id) : await transfer.OpenCardsAsync(list.Id), place));
            db.Cards.Add(made);
            await db.SaveChangesAsync();
        }

        write.Log(BoardActions.CardCreated, made.Id, new { card = made.Title, list = list.Name });
        write.Happened(made, RuleTriggers.CardCreated, list.Id);
        return null;
    }

    private static Place PlaceOf(RulePart action) => action.Place == "top" ? Place.Top : Place.Bottom;

    private async Task<string> FillAsync(BoardWrite write, Card? card, string text) => !text.Contains('{', StringComparison.Ordinal)
        ? text
        : RuleText.Fill(text, new RuleNames(
            card?.Title,
            card?.Number,
            card is null ? null : await db.BoardLists.Where(l => l.Id == card.ListId).Select(l => l.Name).SingleAsync(),
            write.Board.Name,
            write.Actor is { } actor ? await NameAsync(actor) : null,
            DateOnly.FromDateTime(write.Now.UtcDateTime)));

    private Task<string?> NameAsync(long userId) => db.Users.Where(u => u.Id == userId).Select(u => (string?)u.DisplayName).SingleOrDefaultAsync();

    private static string Line(string text, int max) => BoardText.OneLine(text) is var line && line.Length > max ? line[..max].TrimEnd() : line;
}
