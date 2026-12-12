using System.Globalization;
using System.Text.RegularExpressions;

namespace Runova.Website.Core.Boards;

/// <summary>
/// Something that happened to a card, for rules to hear. <paramref name="Id"/> is the list it is
/// in now, or the label, person or field it was about, and <paramref name="Text"/> is the
/// comment, the name of the checklist or the field's new value.
/// </summary>
public sealed record CardEvent(string Type, long? Id = null, long? FromId = null, string? Text = null);

/// <summary>What sets off a rule.</summary>
public static class RuleTriggers
{
    public const string CardCreated = "card-created";
    public const string CardMoved = "card-moved";

    /// <summary>Made in a list or moved to it: either way it is there now.</summary>
    public const string CardAdded = "card-added";
    public const string CardCompleted = "card-completed";
    public const string CardReopened = "card-reopened";
    public const string CardArchived = "card-archived";
    public const string LabelAdded = "label-added";
    public const string LabelRemoved = "label-removed";
    public const string MemberAdded = "member-added";
    public const string MemberRemoved = "member-removed";
    public const string DatesChanged = "dates-changed";
    public const string ChecklistCompleted = "checklist-completed";
    public const string CommentAdded = "comment-added";
    public const string FieldChanged = "field-changed";

    /// <summary>A while before or after a card's due date.</summary>
    public const string Due = "due";
    public const string Schedule = "schedule";
    public const string CardButton = "card-button";
    public const string BoardButton = "board-button";

    /// <summary>Those that a change to a card sets off, and not a clock or a person.</summary>
    public static IReadOnlyList<string> OnChange { get; } =
    [
        CardCreated, CardMoved, CardAdded, CardCompleted, CardReopened, CardArchived, LabelAdded, LabelRemoved,
        MemberAdded, MemberRemoved, DatesChanged, ChecklistCompleted, CommentAdded, FieldChanged,
    ];

    public static bool HasNoCard(string type) => type is Schedule or BoardButton;

    public static bool IsButton(string type) => type is CardButton or BoardButton;

    public static bool Hears(RulePart trigger, CardEvent happened)
    {
        var isType = trigger.Type == happened.Type || (trigger.Type == CardAdded && happened.Type is CardCreated or CardMoved);
        return isType
            && (trigger.ListId ?? trigger.LabelId ?? trigger.UserId ?? trigger.FieldId ?? happened.Id) == happened.Id
            && (trigger.FromListId ?? happened.FromId) == happened.FromId
            && (trigger.Value is null || trigger.Value == happened.Text)
            && (trigger.Text is null || happened.Text?.Contains(trigger.Text, StringComparison.OrdinalIgnoreCase) == true);
    }
}

/// <summary>What a rule does.</summary>
public static class RuleActions
{
    public const string Move = "move";
    public const string Complete = "complete";
    public const string Reopen = "reopen";
    public const string Archive = "archive";
    public const string AddLabel = "add-label";
    public const string RemoveLabel = "remove-label";

    /// <summary>With no person it is whoever set off the rule.</summary>
    public const string AddMember = "add-member";

    /// <summary>With no person it is everyone.</summary>
    public const string RemoveMember = "remove-member";
    public const string SetDue = "set-due";
    public const string ClearDue = "clear-due";
    public const string SetCover = "set-cover";
    public const string SetField = "set-field";
    public const string AddChecklist = "add-checklist";
    public const string Comment = "comment";

    /// <summary>With no person it is everyone on the card and everyone who watches it.</summary>
    public const string Notify = "notify";
    public const string CreateCard = "create-card";
    public const string SortList = "sort-list";

    /// <summary>Done once a run, where the others are done to each card.</summary>
    public static bool IsOnce(string type) => type is CreateCard or SortList;
}

/// <summary>A card as the conditions of a rule look at it.</summary>
public sealed record CardFacts
{
    public required long ListId { get; init; }

    public required string Title { get; init; }

    public string? Description { get; init; }

    public required IReadOnlySet<long> LabelIds { get; init; }

    public required IReadOnlySet<long> MemberIds { get; init; }

    public required IReadOnlyDictionary<long, string> Fields { get; init; }

    public DateTimeOffset? DueAt { get; init; }

    public DateTimeOffset? CompletedAt { get; init; }

    public required DateTimeOffset UpdatedAt { get; init; }

    public int ChecklistItems { get; init; }

    public int ChecklistDone { get; init; }
}

/// <summary>What a card has to be like for a rule to act on it.</summary>
public static class RuleConditions
{
    public const string List = "list";
    public const string Label = "label";

    /// <summary>With no person it is anyone at all.</summary>
    public const string Member = "member";

    /// <summary>One of <see cref="CardQuery.Dues"/>, as a search means them.</summary>
    public const string Due = "due";
    public const string Completed = "completed";

    /// <summary>It has checklist items and every one is ticked.</summary>
    public const string Checklists = "checklists";
    public const string Text = "text";
    public const string Field = "field";

    /// <summary>Nothing on it changed for this many days.</summary>
    public const string Idle = "idle";

    public static bool Match(IEnumerable<RulePart> conditions, CardFacts card, DateTimeOffset now) =>
        conditions.All(c => Holds(c, card, now) != c.Not);

    private static bool Holds(RulePart condition, CardFacts card, DateTimeOffset now) => condition.Type switch
    {
        List => card.ListId == condition.ListId,
        Label => card.LabelIds.Contains(condition.LabelId ?? 0),
        Member => condition.UserId is { } person ? card.MemberIds.Contains(person) : card.MemberIds.Count > 0,
        Due => IsDue(condition.Value, card, now),
        Completed => card.CompletedAt is not null,
        Checklists => card.ChecklistItems > 0 && card.ChecklistDone == card.ChecklistItems,
        Text => Says(card.Title, condition.Text) || Says(card.Description, condition.Text),
        Field => card.Fields.TryGetValue(condition.FieldId ?? 0, out var value) && (condition.Value ?? value) == value,
        Idle => card.UpdatedAt.AddDays(condition.Days ?? 0) <= now,
        _ => false,
    };

    private static bool Says(string? text, string? wanted) => wanted is not null && text?.Contains(wanted, StringComparison.OrdinalIgnoreCase) == true;

    private static bool IsDue(string? when, CardFacts card, DateTimeOffset now) => (when, card.DueAt) switch
    {
        ("none", var due) => due is null,
        (_, null) => false,
        ("any", _) => true,
        ("overdue", { } due) => due < now && card.CompletedAt is null,
        ("day", { } due) => due >= now && due < now.AddDays(1),
        ("week", { } due) => due >= now && due < now.AddDays(7),
        ("month", { } due) => due >= now && due < now.AddDays(30),
        _ => false,
    };
}

/// <summary>What the names in a rule's text stand for.</summary>
/// <param name="Person">Whoever set off the rule, or null when a clock did.</param>
public sealed record RuleNames(string? Card, int? Number, string? List, string Board, string? Person, DateOnly Date);

/// <summary>The text a rule writes, with <c>{card}</c>, <c>{number}</c>, <c>{list}</c>, <c>{board}</c>, <c>{person}</c> and <c>{date}</c> filled in.</summary>
public static partial class RuleText
{
    /// <summary>In one go, so a card that is called "{board}" is written as that. A name it does not know stays as it is.</summary>
    public static string Fill(string text, RuleNames names) => Placeholder().Replace(text, match => match.Groups[1].Value switch
    {
        "card" => names.Card ?? "",
        "number" => names.Number is { } number ? string.Create(CultureInfo.InvariantCulture, $"#{number}") : "",
        "list" => names.List ?? "",
        "board" => names.Board,
        "person" => names.Person ?? "",
        "date" => names.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
        _ => match.Value,
    });

    [GeneratedRegex(@"\{([a-z]+)\}", RegexOptions.CultureInvariant)]
    private static partial Regex Placeholder();
}
