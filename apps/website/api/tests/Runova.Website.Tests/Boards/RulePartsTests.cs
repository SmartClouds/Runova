using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public sealed class RulePartsTests
{
    private static readonly RuleTargets _board = new()
    {
        Lists = new HashSet<long> { 1, 2 },
        Labels = new HashSet<long> { 10 },
        People = new HashSet<long> { 100 },
        Templates = new HashSet<long> { 1000 },
        Fields = new Dictionary<long, RuleField>
        {
            [5] = new(BoardFieldTypes.Number, []),
            [6] = new(BoardFieldTypes.Select, ["low", "high"]),
        },
    };

    private static RuleDefinition Rule(RulePart trigger, params RulePart[] actions) =>
        new(trigger, [new RulePart { Type = RuleConditions.List, ListId = 1 }], actions.Length > 0 ? actions : [new RulePart { Type = RuleActions.Complete }]);

    private static Dictionary<string, string[]> Errors(RuleDefinition rule)
    {
        _ = RuleParts.Clean(rule, _board, out var errors);
        return errors;
    }

    [Fact]
    public void A_part_keeps_only_the_fields_its_type_uses()
    {
        var rule = Rule(
            new RulePart { Type = RuleTriggers.CardMoved, ListId = 2, LabelId = 10, Text = "left over" },
            new RulePart { Type = RuleActions.Comment, Text = "  Done \0 ", UserId = 100 });

        var clean = RuleParts.Clean(rule, _board, out var errors);

        Assert.Empty(errors);
        Assert.Equal(new RulePart { Type = RuleTriggers.CardMoved, ListId = 2 }, clean.Trigger);
        Assert.Equal(new RulePart { Type = RuleActions.Comment, Text = "Done" }, Assert.Single(clean.Actions));
    }

    [Theory]
    [InlineData("card-exploded")]
    [InlineData("")]
    [InlineData(null)]
    public void An_unknown_type_is_named(string? type)
    {
        Assert.Contains("trigger", Errors(Rule(new RulePart { Type = type! })).Keys);
        Assert.Contains("actions[0]", Errors(Rule(new RulePart { Type = RuleTriggers.CardCreated }, new RulePart { Type = type! })).Keys);
    }

    [Fact]
    public void A_part_needs_the_fields_its_type_has_to_have()
    {
        Assert.Contains("actions[0]", Errors(Rule(new RulePart { Type = RuleTriggers.CardCreated }, new RulePart { Type = RuleActions.Move })).Keys);
        Assert.Contains("actions[0]", Errors(Rule(new RulePart { Type = RuleTriggers.CardCreated }, new RulePart { Type = RuleActions.Comment, Text = " " })).Keys);
        Assert.Contains("trigger", Errors(Rule(new RulePart { Type = RuleTriggers.Due })).Keys);
    }

    [Fact]
    public void What_is_not_on_the_board_is_refused()
    {
        var created = new RulePart { Type = RuleTriggers.CardCreated };
        foreach (var action in new[]
        {
            new RulePart { Type = RuleActions.Move, ListId = 3 },
            new RulePart { Type = RuleActions.AddLabel, LabelId = 11 },
            new RulePart { Type = RuleActions.AddMember, UserId = 101 },
            new RulePart { Type = RuleActions.SetField, FieldId = 7, Value = "1" },
            new RulePart { Type = RuleActions.SetField, FieldId = 5, Value = "lots" },
            new RulePart { Type = RuleActions.SetField, FieldId = 6, Value = "medium" },
            new RulePart { Type = RuleActions.CreateCard, ListId = 1, CardId = 1001 },
        })
        {
            Assert.Equal(["actions[0]"], Errors(Rule(created, action)).Keys);
        }

        Assert.Empty(Errors(Rule(created, new RulePart { Type = RuleActions.SetField, FieldId = 6, Value = "high" })));
        Assert.Empty(Errors(Rule(created, new RulePart { Type = RuleActions.SetField, FieldId = 5 })));
    }

    [Fact]
    public void A_rule_needs_an_action_and_holds_only_so_many()
    {
        var created = new RulePart { Type = RuleTriggers.CardCreated };
        Assert.Contains("actions", Errors(new RuleDefinition(created, [], [])).Keys);
        var many = Enumerable.Repeat(new RulePart { Type = RuleActions.Complete }, BoardLimits.PartsPerRule + 1).ToArray();
        Assert.Contains("actions", Errors(Rule(created, many)).Keys);
        Assert.Contains("conditions", Errors(new RuleDefinition(created, [null!], [new RulePart { Type = RuleActions.Complete }])).Keys.Select(k => k[..10]));
    }

    [Fact]
    public void A_rule_with_no_card_of_its_own_has_to_say_which_cards()
    {
        var button = new RulePart { Type = RuleTriggers.BoardButton };
        Assert.Contains("conditions", Errors(new RuleDefinition(button, [], [new RulePart { Type = RuleActions.Archive }])).Keys);
        Assert.Empty(Errors(new RuleDefinition(button, [], [new RulePart { Type = RuleActions.CreateCard, ListId = 1, Text = "Standup" }])));
        Assert.Empty(Errors(Rule(button, new RulePart { Type = RuleActions.Archive })));
    }

    [Fact]
    public void A_schedule_checks_its_day_time_and_zone()
    {
        static RulePart At(string unit, int? day, int minutes = 540, string zone = "Europe/Berlin") =>
            new() { Type = RuleTriggers.Schedule, Unit = unit, Day = day, Minutes = minutes, TimeZone = zone };

        Assert.Empty(Errors(Rule(At(CardRepeat.Weekly, 1))));
        Assert.Empty(Errors(Rule(At(CardRepeat.Monthly, 31))));
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Weekly, 7))).Keys);
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Weekly, null))).Keys);
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Monthly, 0))).Keys);
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Yearly, 1))).Keys);
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Daily, null, minutes: 1440))).Keys);
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Daily, null, zone: "Mars/Olympus"))).Keys);
        Assert.Contains("trigger", Errors(Rule(At(CardRepeat.Daily, null, zone: "../../etc/passwd"))).Keys);
    }

    [Fact]
    public void Placeholders_are_filled_once_and_the_rest_is_text()
    {
        var text = RuleText.Fill("{person} moved {card} ({number}) on {date}, {nobody}", new RuleNames("Pay {board}", 12, "Doing", "Launch", "Mia", new DateOnly(2026, 12, 14)));

        Assert.Equal("Mia moved Pay {board} (#12) on 2026-12-14, {nobody}", text);
    }
}
