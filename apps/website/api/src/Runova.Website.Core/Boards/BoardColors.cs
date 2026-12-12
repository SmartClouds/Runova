namespace Runova.Website.Core.Boards;

/// <summary>
/// The names of the colors a board, a list, a card's cover and a label can have. Each client draws
/// them from its own tokens, so a color here is a name and never a value.
/// </summary>
public static class BoardColors
{
    public static readonly IReadOnlyList<string> Labels =
        ["green", "yellow", "orange", "red", "purple", "blue", "sky", "lime", "pink", "gray"];

    public const string DefaultBackground = "slate";

    /// <summary>Plain colors first, then the gradients.</summary>
    public static readonly IReadOnlyList<string> Backgrounds =
    [
        DefaultBackground, "ocean", "forest", "plum", "ember", "sand",
        "dawn", "aurora", "dusk", "lagoon", "meadow", "nebula",
    ];

    public static bool IsLabel(string? color) => color is not null && Labels.Contains(color);

    public static bool IsBackground(string? background) => background is not null && Backgrounds.Contains(background);
}
