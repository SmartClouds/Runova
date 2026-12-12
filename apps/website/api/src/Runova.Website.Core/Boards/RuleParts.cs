using System.Globalization;

namespace Runova.Website.Core.Boards;

/// <summary>
/// A trigger, a condition or an action of a board's rule (E140): a type, and the fields that type
/// uses. <see cref="RuleParts"/> knows which those are, and the rest are always empty.
/// </summary>
public sealed record RulePart
{
    public string Type { get; init; } = "";

    /// <summary>Turns a condition around.</summary>
    public bool Not { get; init; }

    public long? ListId { get; init; }

    public long? FromListId { get; init; }

    public long? LabelId { get; init; }

    public long? UserId { get; init; }

    public long? FieldId { get; init; }

    /// <summary>A template card that a new card is a copy of.</summary>
    public long? CardId { get; init; }

    public string? Text { get; init; }

    public string? Value { get; init; }

    /// <summary><c>top</c> or <c>bottom</c>.</summary>
    public string? Place { get; init; }

    /// <summary>One of <see cref="BoardColors.Labels"/>.</summary>
    public string? Color { get; init; }

    /// <summary>One of <see cref="CardRepeat.Units"/> but the year.</summary>
    public string? Unit { get; init; }

    public int? Every { get; init; }

    /// <summary>The weekday, 0 for Sunday, or the day of the month.</summary>
    public int? Day { get; init; }

    public int? Days { get; init; }

    /// <summary>Minutes after midnight, or around the due date: before it when negative.</summary>
    public int? Minutes { get; init; }

    /// <summary>An IANA name, like <c>Europe/Berlin</c>.</summary>
    public string? TimeZone { get; init; }

    public IReadOnlyList<string>? Items { get; init; }
}

public sealed record RuleDefinition(RulePart Trigger, IReadOnlyList<RulePart> Conditions, IReadOnlyList<RulePart> Actions);

/// <summary>A field of the board, for checking a value against it.</summary>
public sealed record RuleField(string Type, IReadOnlyCollection<string> Options);

/// <summary>What there is on a board for a rule to name.</summary>
public sealed record RuleTargets
{
    public required IReadOnlySet<long> Lists { get; init; }

    public required IReadOnlySet<long> Labels { get; init; }

    public required IReadOnlySet<long> People { get; init; }

    /// <summary>The cards that are templates.</summary>
    public required IReadOnlySet<long> Templates { get; init; }

    public required IReadOnlyDictionary<long, RuleField> Fields { get; init; }
}

/// <summary>
/// Which fields each type of part has, and the one check of a rule: when it is saved, and again
/// when it is read, since a list or a person it names can be gone by then.
/// </summary>
public static class RuleParts
{
    /// <summary>The furthest from its due date a card can set off a rule: a year, in minutes.</summary>
    public const int MaxAroundDue = 365 * 24 * 60;

    public const int MaxDays = 3650;
    private const int MinutesPerDay = 24 * 60;

    // A question mark is for a field that may stay empty.
    private static readonly Dictionary<string, string> _triggers = new()
    {
        [RuleTriggers.CardCreated] = "listId?",
        [RuleTriggers.CardMoved] = "listId? fromListId?",
        [RuleTriggers.CardAdded] = "listId?",
        [RuleTriggers.CardCompleted] = "",
        [RuleTriggers.CardReopened] = "",
        [RuleTriggers.CardArchived] = "",
        [RuleTriggers.LabelAdded] = "labelId?",
        [RuleTriggers.LabelRemoved] = "labelId?",
        [RuleTriggers.MemberAdded] = "userId?",
        [RuleTriggers.MemberRemoved] = "userId?",
        [RuleTriggers.DatesChanged] = "",
        [RuleTriggers.ChecklistCompleted] = "text?",
        [RuleTriggers.CommentAdded] = "text?",
        [RuleTriggers.FieldChanged] = "fieldId value?",
        [RuleTriggers.Due] = "minutes",
        [RuleTriggers.Schedule] = "unit every? day? minutes timeZone",
        [RuleTriggers.CardButton] = "color?",
        [RuleTriggers.BoardButton] = "color?",
    };

    private static readonly Dictionary<string, string> _conditions = new()
    {
        [RuleConditions.List] = "not listId",
        [RuleConditions.Label] = "not labelId",
        [RuleConditions.Member] = "not userId?",
        [RuleConditions.Due] = "not value",
        [RuleConditions.Completed] = "not",
        [RuleConditions.Checklists] = "not",
        [RuleConditions.Text] = "not text",
        [RuleConditions.Field] = "not fieldId value?",
        [RuleConditions.Idle] = "not days",
    };

    private static readonly Dictionary<string, string> _actions = new()
    {
        [RuleActions.Move] = "listId place?",
        [RuleActions.Complete] = "",
        [RuleActions.Reopen] = "",
        [RuleActions.Archive] = "",
        [RuleActions.AddLabel] = "labelId",
        [RuleActions.RemoveLabel] = "labelId?",
        [RuleActions.AddMember] = "userId?",
        [RuleActions.RemoveMember] = "userId?",
        [RuleActions.SetDue] = "days minutes timeZone",
        [RuleActions.ClearDue] = "",
        [RuleActions.SetCover] = "color?",
        [RuleActions.SetField] = "fieldId value?",
        [RuleActions.AddChecklist] = "text items",
        [RuleActions.Comment] = "text",
        [RuleActions.Notify] = "text userId?",
        [RuleActions.CreateCard] = "listId text? cardId? place?",
        [RuleActions.SortList] = "listId value",
    };

    public static IReadOnlyCollection<string> Triggers => _triggers.Keys;

    public static IReadOnlyCollection<string> Conditions => _conditions.Keys;

    public static IReadOnlyCollection<string> Actions => _actions.Keys;

    /// <summary>The rule with only what it uses, cleaned, and what is wrong with it by <c>trigger</c>, <c>conditions[0]</c> or <c>actions[0]</c>.</summary>
    public static RuleDefinition Clean(RuleDefinition rule, RuleTargets board, out Dictionary<string, string[]> errors)
    {
        var found = new Dictionary<string, string[]>();
        var trigger = Part("trigger", rule.Trigger, _triggers);
        var conditions = Parts("conditions", rule.Conditions, _conditions);
        var actions = Parts("actions", rule.Actions, _actions);
        if (actions.Count == 0)
        {
            found.TryAdd("actions", ["Add something for the rule to do."]);
        }
        else if (conditions.Count == 0 && RuleTriggers.HasNoCard(trigger.Type) && actions.Any(a => !RuleActions.IsOnce(a.Type)))
        {
            found.TryAdd("conditions", ["Say which cards this is for. Without a condition it would change every card on the board."]);
        }

        errors = found;
        return new RuleDefinition(trigger, conditions, actions);

        List<RulePart> Parts(string name, IReadOnlyList<RulePart>? given, Dictionary<string, string> known)
        {
            if (given?.Count > BoardLimits.PartsPerRule)
            {
                found[name] = [string.Create(CultureInfo.InvariantCulture, $"A rule has up to {BoardLimits.PartsPerRule} of these.")];
                return [];
            }

            return [.. (given ?? []).Select((p, i) => Part(string.Create(CultureInfo.InvariantCulture, $"{name}[{i}]"), p, known))];
        }

        RulePart Part(string name, RulePart? given, Dictionary<string, string> known)
        {
            // A part from JSON can be null, and so can its type, whatever their types say.
            if (given is null || (given.Type as string) is not { } type || !known.TryGetValue(type, out var fields))
            {
                found[name] = [$"The type is one of {string.Join(", ", known.Keys)}."];
                return new RulePart();
            }

            var clean = OnlyFields(given, fields);
            if (Problem(clean, fields, board) is { } problem)
            {
                found[name] = [problem];
            }

            return clean;
        }
    }

    private static RulePart OnlyFields(RulePart given, string fields)
    {
        var used = fields.Split(' ').Select(f => f.TrimEnd('?')).ToHashSet();
        return new RulePart
        {
            Type = given.Type,
            Not = used.Contains("not") && given.Not,
            ListId = Of("listId", given.ListId),
            FromListId = Of("fromListId", given.FromListId),
            LabelId = Of("labelId", given.LabelId),
            UserId = Of("userId", given.UserId),
            FieldId = Of("fieldId", given.FieldId),
            CardId = Of("cardId", given.CardId),
            Text = used.Contains("text") ? BoardText.Block(given.Text)?.Trim() : null,
            Value = used.Contains("value") && BoardText.OneLine(given.Value ?? "") is { Length: > 0 } value ? value : null,
            Place = used.Contains("place") ? given.Place : null,
            Color = used.Contains("color") ? given.Color : null,
            Unit = used.Contains("unit") ? given.Unit : null,
            Every = Of("every", given.Every),
            Day = Of("day", given.Day),
            Days = Of("days", given.Days),
            Minutes = Of("minutes", given.Minutes),
            TimeZone = used.Contains("timeZone") ? given.TimeZone : null,
            Items = used.Contains("items") ? [.. (given.Items ?? []).Select(i => BoardText.OneLine(i ?? "")).Where(i => i.Length > 0)] : null,
        };

        T? Of<T>(string field, T? value)
            where T : struct => used.Contains(field) ? value : null;
    }

    private static string? Problem(RulePart part, string fields, RuleTargets board)
    {
        foreach (var field in fields.Split(' ').Where(f => f.Length > 0 && !f.EndsWith('?')))
        {
            if (IsEmpty(part, field))
            {
                return $"{field} is missing.";
            }
        }

        return part switch
        {
            { ListId: { } list } when !board.Lists.Contains(list) => "The list it names is not on the board.",
            { FromListId: { } from } when !board.Lists.Contains(from) => "The list it names is not on the board.",
            { LabelId: { } label } when !board.Labels.Contains(label) => "The label it names is not on the board.",
            { UserId: { } user } when !board.People.Contains(user) => "The person it names can not open the board.",
            { CardId: { } card } when !board.Templates.Contains(card) => "The card it copies is not a template on the board.",
            { FieldId: { } field } when !board.Fields.ContainsKey(field) => "The field it names is not on the board.",
            { FieldId: { } field, Value: { } value } when !BoardFieldTypes.TryClean(board.Fields[field].Type, value, board.Fields[field].Options, out _, out var error) => error,
            { Text.Length: > BoardLimits.RuleText } => string.Create(CultureInfo.InvariantCulture, $"The text is up to {BoardLimits.RuleText} characters."),
            { Place: not (null or "top" or "bottom") } => "place is top or bottom.",
            { Color: { } color } when !BoardColors.IsLabel(color) => $"The color is one of {string.Join(", ", BoardColors.Labels)}.",
            { Days: < 0 or > MaxDays } => string.Create(CultureInfo.InvariantCulture, $"days is from 0 to {MaxDays}."),
            { TimeZone: { } zone } when RuleSchedule.Zone(zone) is null => "timeZone is the name of a time zone, like Europe/Berlin.",
            { Items.Count: > BoardLimits.ItemsPerRule } => string.Create(CultureInfo.InvariantCulture, $"A checklist a rule adds has up to {BoardLimits.ItemsPerRule} items."),
            { Items: { } items } when items.Any(i => i.Length > BoardLimits.ItemText) => string.Create(CultureInfo.InvariantCulture, $"An item is up to {BoardLimits.ItemText} characters."),
            { Type: RuleTriggers.Due, Minutes: < -MaxAroundDue or > MaxAroundDue } => "That is too far from the due date. It is a year at most.",
            { Type: not RuleTriggers.Due, Minutes: < 0 or >= MinutesPerDay } => "minutes is the time of day, from 0 to 1439.",
            { Type: RuleTriggers.Schedule } => RuleSchedule.Problem(part),
            { Type: RuleConditions.Due, Value: { } due } when !CardQuery.Dues.Contains(due) => $"value is one of {string.Join(", ", CardQuery.Dues)}.",
            { Type: RuleActions.SortList, Value: { } by } when !BoardSorts.All.Contains(by) => $"value is one of {string.Join(", ", BoardSorts.All)}.",
            { Type: RuleActions.CreateCard, Text: null, CardId: null } => "Give the new card a title, or a template to copy.",
            { Type: RuleActions.CreateCard or RuleActions.AddChecklist, Text: { } name } when name.Length > BoardLimits.ChecklistName => string.Create(CultureInfo.InvariantCulture, $"The name is up to {BoardLimits.ChecklistName} characters."),
            _ => null,
        };
    }

    private static bool IsEmpty(RulePart part, string field) => field switch
    {
        "listId" => part.ListId is null,
        "labelId" => part.LabelId is null,
        "fieldId" => part.FieldId is null,
        "text" => part.Text is null,
        "value" => part.Value is null,
        "unit" => part.Unit is null,
        "days" => part.Days is null,
        "minutes" => part.Minutes is null,
        "timeZone" => part.TimeZone is null,
        "items" => part.Items is null or { Count: 0 },
        _ => false,
    };
}

/// <summary>The ways to put a list's cards in order.</summary>
public static class BoardSorts
{
    public const string Title = "title";
    public const string Due = "due";
    public const string Created = "created";
    public const string Newest = "newest";

    public static IReadOnlyList<string> All { get; } = [Title, Due, Created, Newest];
}
