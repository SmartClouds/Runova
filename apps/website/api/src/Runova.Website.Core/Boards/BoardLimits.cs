namespace Runova.Website.Core.Boards;

/// <summary>
/// What boards may hold. The same for every account type: they keep one team from filling the
/// server or making a board no client can draw, and are not plan features.
/// </summary>
public static class BoardLimits
{
    public const int BoardsPerTeam = 500;
    public const int ListsPerBoard = 100;

    /// <summary>Cards on a board that are not archived.</summary>
    public const int CardsPerBoard = 5000;

    /// <summary>All of a board's cards, the archived ones too.</summary>
    public const int AllCardsPerBoard = 50_000;
    public const int LabelsPerBoard = 100;

    public const int BoardName = 120;
    public const int BoardDescription = 5000;
    public const int ListName = 120;
    public const int LabelName = 50;
    public const int CardTitle = 500;
    public const int CardDescription = 50_000;
    public const int MaxWipLimit = 999;
}
