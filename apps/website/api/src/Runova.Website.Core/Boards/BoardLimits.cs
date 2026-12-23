namespace Runova.Website.Core.Boards;

/// <summary>
/// What boards may hold. The same for every account type: they keep one team from filling the
/// server or making a board no client can draw, and are not plan features.
/// </summary>
public static class BoardLimits
{
    public const int BoardsPerTeam = 500;

    /// <summary>Boards named in one request to put them in another order.</summary>
    public const int BoardsPerOrder = 1000;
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

    public const int ChecklistsPerCard = 50;
    public const int ItemsPerChecklist = 200;
    public const int CommentsPerCard = 5000;
    public const int FilesPerCard = 100;
    public const int RelationsPerCard = 100;
    public const int FieldsPerBoard = 50;
    public const int OptionsPerField = 50;

    public const int ChecklistName = 120;
    public const int ItemText = 1000;
    public const int Comment = 10_000;
    public const int FieldName = 50;
    public const int FieldText = 1000;
    public const int FileName = 200;
    public const int LinkUrl = 2000;
    public const int Location = 300;

    /// <summary>The longest time before a card is due that a reminder can go out: four weeks, in minutes.</summary>
    public const int MaxReminder = 4 * 7 * 24 * 60;

    public const int RulesPerBoard = 100;

    /// <summary>Conditions, and actions, of one rule.</summary>
    public const int PartsPerRule = 10;

    public const int RuleName = 120;
    public const int RuleText = 2000;
    public const int ItemsPerRule = 50;
}
