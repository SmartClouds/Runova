using System.Globalization;
using System.Text.Json;

namespace Runova.Website.Core.Boards;

/// <summary>
/// Reads the JSON a Trello board exports as (Print, export and share, Export as JSON). Trello
/// promises nothing about the file, so a part that is missing or has another shape is skipped.
/// </summary>
internal static class TrelloExport
{
    private static readonly Dictionary<string, string> _backgrounds = new()
    {
        ["blue"] = "ocean",
        ["sky"] = "lagoon",
        ["green"] = "runova",
        ["lime"] = "meadow",
        ["purple"] = "plum",
        ["pink"] = "dusk",
        ["orange"] = "ember",
        ["red"] = "ember",
        ["grey"] = "slate",
    };

    /// <summary>Null when it is not an export of a Trello board.</summary>
    /// <param name="notes">Gets a line for each thing that does not come along.</param>
    public static BoardBlueprint? Read(JsonElement root, List<string> notes)
    {
        if (Get(root, "lists") is not { ValueKind: JsonValueKind.Array } || Get(root, "cards") is not { ValueKind: JsonValueKind.Array })
        {
            return null;
        }

        var members = Rows(root, "members").DistinctBy(Id).ToDictionary(Id, m => Text(m, "fullName") ?? Text(m, "username") ?? "");
        var labels = Rows(root, "labels").DistinctBy(Id).ToList();
        var fields = InOrder(Rows(root, "customFields")).DistinctBy(Id).ToList();
        var comments = Rows(root, "actions")
            .Where(a => Text(a, "type") == "commentCard")
            .Select(a => (Card: Text(Get(Get(a, "data"), "card"), "id"), Comment: new BlueprintComment(
                Text(Get(a, "memberCreator"), "fullName") ?? "", Time(a, "date") ?? DateTimeOffset.UnixEpoch, Text(Get(a, "data"), "text") ?? "")))
            .OrderBy(c => c.Comment.At)
            .ToLookup(c => c.Card ?? "", c => c.Comment);
        var checklists = InOrder(Rows(root, "checklists")).ToLookup(c => Text(c, "idCard") ?? "", Checklist);
        var lists = InOrder(Rows(root, "lists")).DistinctBy(Id).ToList();
        var cards = InOrder(Rows(root, "cards")).ToLookup(c => Text(c, "idList") ?? "");
        var uploads = 0;

        var board = new BoardBlueprint
        {
            Name = Text(root, "name") ?? "",
            Description = Text(root, "desc"),
            Background = _backgrounds.GetValueOrDefault(Text(Get(root, "prefs"), "background") ?? "", BoardColors.DefaultBackground),
            Labels = labels.ConvertAll(l => new BlueprintLabel(Text(l, "name") ?? "", Color(Text(l, "color")) ?? "gray")),
            Fields = fields.ConvertAll(f => new BlueprintField(
                Text(f, "name") ?? "",
                Text(f, "type") is "list" ? BoardFieldTypes.Select : Text(f, "type") ?? "",
                Flag(Get(f, "display"), "cardFront"),
                [.. InOrder(Rows(f, "options")).Select(o => new BlueprintOption(Text(Get(o, "value"), "text") ?? "", Color(Text(o, "color"))))])),
            Lists = lists.ConvertAll(l => new BlueprintList
            {
                Name = Text(l, "name") ?? "",
                Color = Color(Text(l, "color")),
                WipLimit = Number(l, "softLimit"),
                Archived = Flag(l, "closed"),
                Cards = [.. cards[Id(l)].Select(Card)],
            }),
        };

        var known = lists.Select(Id).ToHashSet();
        var lost = cards.Where(c => !known.Contains(c.Key)).Sum(c => c.Count());
        if (lost > 0)
        {
            notes.Add(string.Create(CultureInfo.InvariantCulture, $"{lost} card{(lost == 1 ? " was" : "s were")} left out: the file does not say which list."));
        }

        if (uploads > 0)
        {
            notes.Add(string.Create(CultureInfo.InvariantCulture, $"{uploads} file{(uploads == 1 ? " is" : "s are")} still at Trello. The cards have links to them, and Trello asks you to sign in to open one."));
        }

        return board;

        BlueprintCard Card(JsonElement card) => new()
        {
            Title = Text(card, "name") ?? "",
            Description = Text(card, "desc"),
            CoverColor = Color(Text(Get(card, "cover"), "color")),
            Location = string.Join(", ", new[] { Text(card, "locationName"), Text(card, "address") }.Where(p => !string.IsNullOrWhiteSpace(p)).Distinct()),
            StartAt = Time(card, "start"),
            DueAt = Time(card, "due"),
            RemindMinutes = Number(card, "dueReminder"),
            Completed = Flag(card, "dueComplete"),
            Archived = Flag(card, "closed"),
            Template = Flag(card, "isTemplate"),
            Labels = [.. Ids(card, "idLabels").Select(id => labels.FindIndex(l => Id(l) == id)).Where(i => i >= 0)],
            Members = [.. Ids(card, "idMembers").Select(id => members.GetValueOrDefault(id, "")).Where(m => m.Length > 0)],
            Fields = [.. Rows(card, "customFieldItems").Select(Value).OfType<BlueprintValue>()],
            Checklists = [.. checklists[Id(card)]],
            Links = [.. Rows(card, "attachments").Select(Link)],
            Comments = [.. comments[Id(card)]],
        };

        BlueprintLink Link(JsonElement attachment)
        {
            uploads += Flag(attachment, "isUpload") ? 1 : 0;
            return new BlueprintLink(Text(attachment, "name") ?? "", Text(attachment, "url") ?? "");
        }

        BlueprintChecklist Checklist(JsonElement checklist) => new(
            Text(checklist, "name") ?? "",
            [.. InOrder(Rows(checklist, "checkItems")).Select(i => new BlueprintItem(
                Text(i, "name") ?? "",
                Text(i, "state") == "complete",
                Time(i, "due"),
                members.GetValueOrDefault(Text(i, "idMember") ?? "")))]);

        BlueprintValue? Value(JsonElement item)
        {
            var at = fields.FindIndex(f => Id(f) == Text(item, "idCustomField"));
            if (at < 0)
            {
                return null;
            }

            var value = Get(item, "value");
            var text = Text(fields[at], "type") switch
            {
                "list" => Text(Get(Rows(fields[at], "options").FirstOrDefault(o => Id(o) == Text(item, "idValue")), "value"), "text"),
                "checkbox" => Text(value, "checked"),
                "date" => Time(value, "date")?.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                var type => Text(value, type ?? ""),
            };
            return text is null ? null : new BlueprintValue(at, text);
        }
    }

    /// <summary>Trello has a light and a dark one of each color, and a few names of its own.</summary>
    private static string? Color(string? color) => color?.Split('_')[0] switch
    {
        null or "none" => null,
        "black" => "gray",
        var name when BoardColors.IsLabel(name) => name,
        _ => null,
    };

    private static JsonElement? Get(JsonElement? from, string name) =>
        from is { ValueKind: JsonValueKind.Object } row && row.TryGetProperty(name, out var value) ? value : null;

    private static string? Text(JsonElement? from, string name) => Get(from, name) is { ValueKind: JsonValueKind.String } value ? value.GetString() : null;

    private static bool Flag(JsonElement? from, string name) => Get(from, name) is { ValueKind: JsonValueKind.True };

    private static int? Number(JsonElement? from, string name) =>
        Get(from, name) is { ValueKind: JsonValueKind.Number } value && value.TryGetInt32(out var number) ? number : null;

    private static DateTimeOffset? Time(JsonElement? from, string name) =>
        Get(from, name) is { ValueKind: JsonValueKind.String } value && value.TryGetDateTimeOffset(out var time) ? time : null;

    private static string Id(JsonElement row) => Text(row, "id") ?? "";

    private static IEnumerable<JsonElement> Rows(JsonElement? from, string name) =>
        Get(from, name) is { ValueKind: JsonValueKind.Array } rows ? rows.EnumerateArray().Where(r => r.ValueKind == JsonValueKind.Object) : [];

    private static IEnumerable<string> Ids(JsonElement from, string name) =>
        Get(from, name) is { ValueKind: JsonValueKind.Array } ids ? ids.EnumerateArray().Where(i => i.ValueKind == JsonValueKind.String).Select(i => i.GetString()!) : [];

    private static IEnumerable<JsonElement> InOrder(IEnumerable<JsonElement> rows) =>
        rows.OrderBy(r => Get(r, "pos") is { ValueKind: JsonValueKind.Number } pos && pos.TryGetDouble(out var at) ? at : double.MaxValue);
}
