namespace Runova.Website.Core.Boards;

/// <summary>What someone may do with a board. Each level includes the ones below it.</summary>
public enum BoardLevel
{
    /// <summary>The board is not there for them.</summary>
    None,

    /// <summary>They see that it exists, and can claim or delete it (a team Owner, on a private board).</summary>
    NameOnly,

    Read,

    Write,

    /// <summary>Change the board itself: its name, who is on it, its labels and lists' archive, and delete it.</summary>
    Manage,
}

public static class BoardVisibilities
{
    /// <summary>Everyone in the team, by their team role.</summary>
    public const string Team = "team";

    /// <summary>Only the people added to the board.</summary>
    public const string Private = "private";

    public static readonly IReadOnlyList<string> All = [Team, Private];
}

public static class BoardRoles
{
    public const string Admin = "admin";
    public const string Member = "member";
    public const string Viewer = "viewer";

    public static readonly IReadOnlyList<string> All = [Admin, Member, Viewer];
}

/// <summary>The one place that decides who may do what with a board (E138).</summary>
public static class BoardAccess
{
    // The team roles of Runova.Website.Data.Accounts.TeamRoles, which this project can not see.
    private const string TeamOwner = "owner";
    private const string TeamAdmin = "admin";
    private const string TeamMember = "member";
    private const string TeamViewer = "viewer";

    /// <param name="teamRole">The role in the board's team, or null when not in it.</param>
    /// <param name="visibility">One of <see cref="BoardVisibilities"/>.</param>
    /// <param name="boardRole">The role on the board itself, or null when not added to it.</param>
    public static BoardLevel For(string? teamRole, string visibility, string? boardRole)
    {
        if (teamRole is not (TeamOwner or TeamAdmin or TeamMember or TeamViewer))
        {
            return BoardLevel.None;
        }

        var level = visibility switch
        {
            BoardVisibilities.Team when teamRole is TeamOwner or TeamAdmin => BoardLevel.Manage,
            BoardVisibilities.Team => boardRole is null ? BoardLevel.Write : OfBoardRole(boardRole),
            BoardVisibilities.Private when boardRole is null => teamRole == TeamOwner ? BoardLevel.NameOnly : BoardLevel.None,
            BoardVisibilities.Private => OfBoardRole(boardRole),
            _ => BoardLevel.None,
        };

        return teamRole == TeamViewer && level > BoardLevel.Read ? BoardLevel.Read : level;
    }

    private static BoardLevel OfBoardRole(string role) => role switch
    {
        BoardRoles.Admin => BoardLevel.Manage,
        BoardRoles.Member => BoardLevel.Write,
        BoardRoles.Viewer => BoardLevel.Read,
        _ => BoardLevel.None,
    };
}
