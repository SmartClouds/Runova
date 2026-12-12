using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public sealed class RuleConditionsTests
{
    private static readonly DateTimeOffset _now = new(2026, 12, 14, 12, 0, 0, TimeSpan.Zero);

    private static readonly CardFacts _card = new()
    {
        ListId = 1,
        Title = "Press kit",
        Description = "For the LAUNCH",
        LabelIds = new HashSet<long> { 10, 11 },
        MemberIds = new HashSet<long> { 100 },
        Fields = new Dictionary<long, string> { [5] = "3" },
        DueAt = _now.AddDays(3),
        UpdatedAt = _now.AddDays(-10),
        ChecklistItems = 2,
        ChecklistDone = 2,
    };

    private static bool Match(CardFacts card, params RulePart[] conditions) => RuleConditions.Match(conditions, card, _now);

    public static TheoryData<RulePart, bool> Each => new()
    {
        { new RulePart { Type = RuleConditions.List, ListId = 1 }, true },
        { new RulePart { Type = RuleConditions.List, ListId = 2 }, false },
        { new RulePart { Type = RuleConditions.Label, LabelId = 11 }, true },
        { new RulePart { Type = RuleConditions.Label, LabelId = 12 }, false },
        { new RulePart { Type = RuleConditions.Member, UserId = 100 }, true },
        { new RulePart { Type = RuleConditions.Member, UserId = 101 }, false },
        { new RulePart { Type = RuleConditions.Member }, true },
        { new RulePart { Type = RuleConditions.Text, Text = "launch" }, true },
        { new RulePart { Type = RuleConditions.Text, Text = "PRESS" }, true },
        { new RulePart { Type = RuleConditions.Text, Text = "sale" }, false },
        { new RulePart { Type = RuleConditions.Due, Value = "week" }, true },
        { new RulePart { Type = RuleConditions.Due, Value = "day" }, false },
        { new RulePart { Type = RuleConditions.Due, Value = "overdue" }, false },
        { new RulePart { Type = RuleConditions.Due, Value = "any" }, true },
        { new RulePart { Type = RuleConditions.Due, Value = "none" }, false },
        { new RulePart { Type = RuleConditions.Completed }, false },
        { new RulePart { Type = RuleConditions.Checklists }, true },
        { new RulePart { Type = RuleConditions.Field, FieldId = 5 }, true },
        { new RulePart { Type = RuleConditions.Field, FieldId = 5, Value = "3" }, true },
        { new RulePart { Type = RuleConditions.Field, FieldId = 5, Value = "4" }, false },
        { new RulePart { Type = RuleConditions.Idle, Days = 9 }, true },
        { new RulePart { Type = RuleConditions.Idle, Days = 11 }, false },
    };

    [Theory]
    [MemberData(nameof(Each))]
    public void A_condition_and_its_opposite(RulePart condition, bool expected)
    {
        Assert.Equal(expected, Match(_card, condition));
        Assert.Equal(!expected, Match(_card, condition with { Not = true }));
    }

    [Fact]
    public void Every_condition_has_to_hold()
    {
        Assert.True(Match(_card));
        Assert.False(Match(_card, new RulePart { Type = RuleConditions.List, ListId = 1 }, new RulePart { Type = RuleConditions.Completed }));
    }

    [Fact]
    public void A_completed_card_is_never_overdue_and_no_items_are_not_a_finished_checklist()
    {
        var late = _card with { DueAt = _now.AddDays(-1), ChecklistItems = 0, ChecklistDone = 0 };
        Assert.True(Match(late, new RulePart { Type = RuleConditions.Due, Value = "overdue" }));
        Assert.False(Match(late with { CompletedAt = _now }, new RulePart { Type = RuleConditions.Due, Value = "overdue" }));
        Assert.False(Match(late, new RulePart { Type = RuleConditions.Checklists }));
    }

    [Fact]
    public void A_trigger_hears_its_own_event_and_only_for_what_it_names()
    {
        var toDoing = new CardEvent(RuleTriggers.CardMoved, 2, FromId: 1);
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardMoved }, toDoing));
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardMoved, ListId = 2, FromListId = 1 }, toDoing));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardMoved, ListId = 3 }, toDoing));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardMoved, FromListId = 3 }, toDoing));
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardAdded, ListId = 2 }, toDoing));
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardAdded, ListId = 2 }, new CardEvent(RuleTriggers.CardCreated, 2)));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CardCreated }, toDoing));
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.LabelAdded, LabelId = 10 }, new CardEvent(RuleTriggers.LabelAdded, 10)));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.LabelAdded, LabelId = 11 }, new CardEvent(RuleTriggers.LabelAdded, 10)));
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CommentAdded, Text = "ship" }, new CardEvent(RuleTriggers.CommentAdded, Text: "SHIP it")));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.CommentAdded, Text = "wait" }, new CardEvent(RuleTriggers.CommentAdded, Text: "SHIP it")));
        Assert.True(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.FieldChanged, FieldId = 5, Value = "3" }, new CardEvent(RuleTriggers.FieldChanged, 5, Text: "3")));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.FieldChanged, FieldId = 5, Value = "4" }, new CardEvent(RuleTriggers.FieldChanged, 5, Text: "3")));
        Assert.False(RuleTriggers.Hears(new RulePart { Type = RuleTriggers.FieldChanged, FieldId = 5, Value = "4" }, new CardEvent(RuleTriggers.FieldChanged, 5)));
    }
}
