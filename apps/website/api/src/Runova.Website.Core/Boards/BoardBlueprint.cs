using System.Globalization;

namespace Runova.Website.Core.Boards;

/// <summary>
/// A whole board as plain data (E140): what a template is, what an export writes and what an import
/// reads. Nothing in it has an id. Cards name their labels and fields by place, and people by name.
/// </summary>
public sealed record BoardBlueprint
{
    public string Name { get; init; } = "";

    public string? Description { get; init; }

    /// <summary>One of <see cref="BoardColors.Backgrounds"/>.</summary>
    public string Background { get; init; } = BoardColors.DefaultBackground;

    public IReadOnlyList<BlueprintLabel> Labels { get; init; } = [];

    public IReadOnlyList<BlueprintField> Fields { get; init; } = [];

    public IReadOnlyList<BlueprintList> Lists { get; init; } = [];
}

public sealed record BlueprintLabel(string Name, string Color);

public sealed record BlueprintField(string Name, string Type, bool OnCard, IReadOnlyList<BlueprintOption> Options);

/// <summary>A choice of a select field. Cards name it, so no two of a field have the same name.</summary>
public sealed record BlueprintOption(string Name, string? Color = null);

public sealed record BlueprintList
{
    public string Name { get; init; } = "";

    public string? Color { get; init; }

    public int? WipLimit { get; init; }

    public bool Archived { get; init; }

    /// <summary>The board gets a rule that completes the cards that are moved here.</summary>
    public bool Completes { get; init; }

    public IReadOnlyList<BlueprintCard> Cards { get; init; } = [];
}

public sealed record BlueprintCard
{
    public string Title { get; init; } = "";

    public string? Description { get; init; }

    public string? CoverColor { get; init; }

    public string? Location { get; init; }

    public DateTimeOffset? StartAt { get; init; }

    public DateTimeOffset? DueAt { get; init; }

    public int? RemindMinutes { get; init; }

    public bool Completed { get; init; }

    public bool Archived { get; init; }

    public bool Template { get; init; }

    /// <summary>Places in <see cref="BoardBlueprint.Labels"/>.</summary>
    public IReadOnlyList<int> Labels { get; init; } = [];

    /// <summary>Names, since an account here is nobody's account elsewhere.</summary>
    public IReadOnlyList<string> Members { get; init; } = [];

    public IReadOnlyList<BlueprintValue> Fields { get; init; } = [];

    public IReadOnlyList<BlueprintChecklist> Checklists { get; init; } = [];

    public IReadOnlyList<BlueprintLink> Links { get; init; } = [];

    public IReadOnlyList<BlueprintComment> Comments { get; init; } = [];
}

/// <param name="Field">A place in <see cref="BoardBlueprint.Fields"/>.</param>
/// <param name="Value">As <see cref="BoardFieldTypes"/> keeps it, but a choice by its name.</param>
public sealed record BlueprintValue(int Field, string Value);

public sealed record BlueprintChecklist(string Name, IReadOnlyList<BlueprintItem> Items);

public sealed record BlueprintItem(string Text, bool Done = false, DateTimeOffset? DueAt = null, string? Assignee = null);

public sealed record BlueprintLink(string Name, string Url);

public sealed record BlueprintComment(string Author, DateTimeOffset At, string Text);

/// <summary>Makes a blueprint from outside fit to become a board: the one gate between a file and the database.</summary>
public static class BoardBlueprints
{
    private const string Untitled = "Untitled";
    private const string NoColor = "gray";

    /// <summary>
    /// The board with every text cut to its limit, unknown colors and broken links gone, and no more
    /// rows than a board holds. Never fails: anything in it can be null or nonsense.
    /// </summary>
    /// <param name="notes">What was left out, in words for whoever imports it.</param>
    public static BoardBlueprint Clean(BoardBlueprint board, out IReadOnlyList<string> notes)
    {
        var left = new Dictionary<string, int>();
        var labels = Some(board.Labels, BoardLimits.LabelsPerBoard, "label").ConvertAll(Label);

        // A field can be dropped, so the cards' places are looked up and not counted on.
        var fields = new List<BlueprintField>();
        var fieldAt = new Dictionary<int, int>();
        foreach (var (field, at) in (board.Fields ?? []).Select((f, i) => (f, i)))
        {
            if (Field(field) is not { } clean)
            {
                continue;
            }

            if (fields.Count >= BoardLimits.FieldsPerBoard)
            {
                Leave("field", 1);
                continue;
            }

            fieldAt[at] = fields.Count;
            fields.Add(clean);
        }

        var open = BoardLimits.CardsPerBoard;
        var all = BoardLimits.AllCardsPerBoard;
        var lists = Some(board.Lists, BoardLimits.ListsPerBoard, "list").ConvertAll(List);
        notes = [.. left.Select(l => string.Create(CultureInfo.InvariantCulture, $"{l.Value} {l.Key}{(l.Value == 1 ? " was" : "s were")} left out: a board does not hold that many."))];
        return new BoardBlueprint
        {
            Name = Line(board.Name, BoardLimits.BoardName) is { Length: > 0 } name ? name : "Imported board",
            Description = Text(board.Description, BoardLimits.BoardDescription),
            Background = BoardColors.IsBackground(board.Background) ? board.Background : BoardColors.DefaultBackground,
            Labels = labels,
            Fields = fields,
            Lists = lists,
        };

        BlueprintList List(BlueprintList list)
        {
            var cards = new List<BlueprintCard>();
            foreach (var card in (list.Cards ?? []).OfType<BlueprintCard>())
            {
                if (all == 0 || (!card.Archived && open == 0))
                {
                    Leave("card", 1);
                    continue;
                }

                all--;
                open -= card.Archived ? 0 : 1;
                cards.Add(Card(card));
            }

            return new BlueprintList
            {
                Name = Title(list.Name, BoardLimits.ListName),
                Color = BoardColors.IsLabel(list.Color) ? list.Color : null,
                WipLimit = list.WipLimit is >= 1 and <= BoardLimits.MaxWipLimit ? list.WipLimit : null,
                Archived = list.Archived,
                Completes = list.Completes,
                Cards = cards,
            };
        }

        BlueprintCard Card(BlueprintCard card) => new()
        {
            Title = Title(card.Title, BoardLimits.CardTitle),
            Description = Text(card.Description, BoardLimits.CardDescription),
            CoverColor = BoardColors.IsLabel(card.CoverColor) ? card.CoverColor : null,
            Location = Line(card.Location, BoardLimits.Location) is { Length: > 0 } location ? location : null,
            StartAt = card.StartAt > card.DueAt ? null : card.StartAt?.ToUniversalTime(),
            DueAt = card.DueAt?.ToUniversalTime(),
            RemindMinutes = card.DueAt is not null && card.RemindMinutes is >= 0 and <= BoardLimits.MaxReminder ? card.RemindMinutes : null,
            Completed = card.Completed,
            Archived = card.Archived,
            Template = card.Template,
            Labels = [.. (card.Labels ?? []).Where(l => l >= 0 && l < labels.Count).Distinct()],
            Members = [.. (card.Members ?? []).Select(m => Line(m, BoardLimits.BoardName)).Where(m => m.Length > 0).Distinct()],
            Fields = [.. (card.Fields ?? []).OfType<BlueprintValue>().Select(Value).OfType<BlueprintValue>().DistinctBy(v => v.Field)],
            Checklists = Some(card.Checklists, BoardLimits.ChecklistsPerCard, "checklist").ConvertAll(Checklist),
            Links = [.. (card.Links ?? []).OfType<BlueprintLink>().Select(Link).OfType<BlueprintLink>().Take(BoardLimits.FilesPerCard)],
            Comments = Some([.. (card.Comments ?? []).OfType<BlueprintComment>().Where(c => Text(c.Text, 1) is not null)], BoardLimits.CommentsPerCard, "comment").ConvertAll(Comment),
        };

        BlueprintValue? Value(BlueprintValue value)
        {
            if (!fieldAt.TryGetValue(value.Field, out var at))
            {
                return null;
            }

            var field = fields[at];
            var names = field.Options.Select(o => o.Name).ToList();
            return BoardFieldTypes.TryClean(field.Type, value.Value, names, out var clean, out _) && clean is not null ? new BlueprintValue(at, clean) : null;
        }

        BlueprintChecklist Checklist(BlueprintChecklist checklist) => new(
            Title(checklist.Name, BoardLimits.ChecklistName),
            Some([.. (checklist.Items ?? []).OfType<BlueprintItem>().Where(i => Line(i.Text, 1).Length > 0)], BoardLimits.ItemsPerChecklist, "checklist item").ConvertAll(i =>
                new BlueprintItem(Line(i.Text, BoardLimits.ItemText), i.Done, i.DueAt?.ToUniversalTime(), Line(i.Assignee, BoardLimits.BoardName) is { Length: > 0 } person ? person : null)));

        List<T> Some<T>(IReadOnlyList<T>? rows, int limit, string what)
            where T : class
        {
            var there = (rows ?? []).OfType<T>().ToList();
            Leave(what, there.Count - limit);
            return there.Count > limit ? there.GetRange(0, limit) : there;
        }

        void Leave(string what, int count)
        {
            if (count > 0)
            {
                left[what] = left.GetValueOrDefault(what) + count;
            }
        }
    }

    private static BlueprintLabel Label(BlueprintLabel label) =>
        new(Line(label.Name, BoardLimits.LabelName), BoardColors.IsLabel(label.Color) ? label.Color : NoColor);

    private static BlueprintField? Field(BlueprintField? field)
    {
        if (field is null || !BoardFieldTypes.All.Contains(field.Type) || Line(field.Name, BoardLimits.FieldName) is not { Length: > 0 } name)
        {
            return null;
        }

        var options = field.Type != BoardFieldTypes.Select ? [] : (field.Options ?? []).OfType<BlueprintOption>()
            .Select(o => new BlueprintOption(Line(o.Name, BoardLimits.FieldName), BoardColors.IsLabel(o.Color) ? o.Color : null))
            .Where(o => o.Name.Length > 0).DistinctBy(o => o.Name).Take(BoardLimits.OptionsPerField).ToList();
        return field.Type == BoardFieldTypes.Select && options.Count == 0 ? null : new BlueprintField(name, field.Type, field.OnCard, options);
    }

    private static BlueprintLink? Link(BlueprintLink link) =>
        BoardFiles.CleanUrl(link.Url) is { } url ? new BlueprintLink(Line(link.Name, BoardLimits.FileName) is { Length: > 0 } name ? name : new Uri(url).Host, url) : null;

    private static BlueprintComment Comment(BlueprintComment comment) =>
        new(Line(comment.Author, BoardLimits.BoardName) is { Length: > 0 } author ? author : "Someone", comment.At.ToUniversalTime(), Text(comment.Text, BoardLimits.Comment)!);

    private static string Title(string? text, int max) => Line(text, max) is { Length: > 0 } line ? line : Untitled;

    private static string Line(string? text, int max) => Cut(BoardText.OneLine(text ?? ""), max).TrimEnd();

    private static string? Text(string? text, int max) => BoardText.Block(text) is { } block ? Cut(block, max) : null;

    /// <summary>Never between the two halves of an emoji, which PostgreSQL would refuse.</summary>
    private static string Cut(string text, int max) =>
        text.Length <= max ? text : text[..(char.IsHighSurrogate(text[max - 1]) ? max - 1 : max)];
}
