using System.Globalization;
using System.Text;

namespace Runova.Website.Core.Boards;

/// <summary>Rows for a spreadsheet, as RFC 4180 writes them.</summary>
public static class Csv
{
    private static readonly char[] _quoted = [',', '"', '\n', '\r'];

    /// <summary>
    /// One row with its line end. A cell that a spreadsheet would run as a formula gets an
    /// apostrophe in front, which makes it text: a card's title must not open a page or send a cell.
    /// </summary>
    public static string Row(IEnumerable<string?> cells)
    {
        var row = new StringBuilder();
        foreach (var cell in cells)
        {
            var text = cell ?? "";
            text = IsFormula(text) ? "'" + text : text;
            row.Append(row.Length == 0 ? "" : ",")
                .Append(text.IndexOfAny(_quoted) < 0 ? text : $"\"{text.Replace("\"", "\"\"", StringComparison.Ordinal)}\"");
        }

        return row.Append("\r\n").ToString();
    }

    private static bool IsFormula(string cell) =>
        cell.TrimStart() is [('=' or '+' or '-' or '@'), ..] && !decimal.TryParse(cell, NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out _);
}
