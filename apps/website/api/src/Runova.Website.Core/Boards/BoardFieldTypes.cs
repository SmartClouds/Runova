using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Text.RegularExpressions;

namespace Runova.Website.Core.Boards;

/// <summary>
/// The types a board's own fields can have. A value is kept as text in one fixed form per type, so
/// every client reads the same thing, and null is an empty field.
/// </summary>
public static partial class BoardFieldTypes
{
    public const string Text = "text";
    public const string Number = "number";
    public const string Checkbox = "checkbox";
    public const string Date = "date";
    public const string Select = "select";

    public static IReadOnlyList<string> All { get; } = [Text, Number, Checkbox, Date, Select];

    /// <param name="options">The ids a <see cref="Select"/> field offers.</param>
    /// <param name="value">The value to store, or null to clear the field.</param>
    public static bool TryClean(string type, string? given, IReadOnlyCollection<string> options, out string? value, [NotNullWhen(false)] out string? error)
    {
        var text = BoardText.OneLine(given ?? "");
        error = type switch
        {
            _ when !All.Contains(type) => "There is no such type of field.",
            _ when text.Length == 0 => null,
            Text when text.Length > BoardLimits.FieldText => $"This is up to {BoardLimits.FieldText} characters.",
            Number when !NumberFormat().IsMatch(text) => "This is a number, like 12 or 12.5.",
            Checkbox when text is not ("true" or "false") => "This is true or false.",
            Date when !DateOnly.TryParseExact(text, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _) => "This is a date, like 2026-12-24.",
            Select when !options.Contains(text) => "This is the id of one of the field's options.",
            _ => null,
        };
        value = error is not null || text.Length == 0 || (type == Checkbox && text == "false") ? null : text;
        return error is null;
    }

    [GeneratedRegex(@"\A-?[0-9]{1,15}(\.[0-9]{1,6})?\z", RegexOptions.CultureInvariant)]
    private static partial Regex NumberFormat();
}
