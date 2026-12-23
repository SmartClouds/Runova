using Runova.Website.Core.Boards;

namespace Runova.Website.Data.Boards;

/// <summary>A row that clients follow by the board revision of its last change.</summary>
public interface IRevised
{
    long Id { get; }

    long BoardId { get; }

    long Revision { get; set; }
}

/// <summary>
/// A team's board (E138). Every write to anything on it takes the next <see cref="Revision"/> under
/// this row's lock, so writes to one board run one after another and revisions never repeat.
/// </summary>
public class Board
{
    public long Id { get; set; }

    public long TeamId { get; set; }

    public string Name { get; set; } = "";

    public string? Description { get; set; }

    /// <summary>One of <see cref="BoardColors.Backgrounds"/>.</summary>
    public string Background { get; set; } = BoardColors.DefaultBackground;

    /// <summary>A picture to draw behind the board in place of <see cref="Background"/>, or null.</summary>
    public long? BackgroundFileId { get; set; }

    /// <summary>One of <see cref="BoardVisibilities"/>.</summary>
    public string Visibility { get; set; } = BoardVisibilities.Team;

    public long Revision { get; set; }

    /// <summary>The revision that last changed a rule, so a client knows when to read the board's buttons again.</summary>
    public long RulesRevision { get; set; }

    /// <summary>A board people copy to start from. It works as any other.</summary>
    public bool IsTemplate { get; set; }

    /// <summary>The number the last card made on the board got, as people say it: "#12".</summary>
    public int LastCardNumber { get; set; }

    public long? CreatedBy { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    /// <summary>When it was closed. A closed board is kept, readable and unchangeable until it is opened again.</summary>
    public DateTimeOffset? ClosedAt { get; set; }
}

/// <summary>Someone added to a board, with a role of their own there. Always a member of its team.</summary>
public class BoardMember
{
    public long BoardId { get; set; }

    public long UserId { get; set; }

    /// <summary>One of <see cref="BoardRoles"/>.</summary>
    public string Role { get; set; } = "";

    public DateTimeOffset AddedAt { get; set; }
}

/// <summary>What one person keeps about a board for themselves. Nobody else sees it.</summary>
public class BoardUserState
{
    public long BoardId { get; set; }

    public long UserId { get; set; }

    public DateTimeOffset? StarredAt { get; set; }

    public DateTimeOffset? LastOpenedAt { get; set; }

    public bool Watching { get; set; }

    /// <summary>Where the board is among the person's boards, or null while they never put it anywhere.</summary>
    public int? Place { get; set; }
}

public class BoardList : IPlaced, IRevised
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    public string Name { get; set; } = "";

    /// <summary>One of <see cref="BoardColors.Labels"/>, or null.</summary>
    public string? Color { get; set; }

    public double Position { get; set; }

    /// <summary>How many cards the team wants in it at most. Going over shows, and is never refused.</summary>
    public int? WipLimit { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset? ArchivedAt { get; set; }

    public long Revision { get; set; }
}

public class BoardLabel : IPlaced, IRevised
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    /// <summary>May be empty: a label can be a color alone.</summary>
    public string Name { get; set; } = "";

    public string Color { get; set; } = "";

    public double Position { get; set; }

    public long Revision { get; set; }
}

public class Card : IPlaced, IRevised
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    public long ListId { get; set; }

    /// <summary>Counts up per board, and is how people name a card: "#12".</summary>
    public int Number { get; set; }

    public string Title { get; set; } = "";

    /// <summary>Markdown.</summary>
    public string? Description { get; set; }

    /// <summary>One of <see cref="BoardColors.Labels"/>, or null for no cover.</summary>
    public string? CoverColor { get; set; }

    /// <summary>A card people copy to start from. Rules, reminders and lists of work leave it alone.</summary>
    public bool IsTemplate { get; set; }

    /// <summary>One of the card's own pictures to draw as its cover, or null.</summary>
    public long? CoverFileId { get; set; }

    /// <summary>Where it is about: an address or a place, as people typed it.</summary>
    public string? Location { get; set; }

    public DateTimeOffset? StartAt { get; set; }

    public DateTimeOffset? DueAt { get; set; }

    public DateTimeOffset? CompletedAt { get; set; }

    /// <summary>How long before <see cref="DueAt"/> a reminder goes out, or null for none.</summary>
    public int? RemindMinutes { get; set; }

    /// <summary>When the reminder goes out, or null when there is none or it went out already.</summary>
    public DateTimeOffset? RemindAt { get; set; }

    /// <summary>One of <see cref="CardRepeat.Units"/>, or null for a card that does not repeat. The rest is as <see cref="CardRepeat"/> says.</summary>
    public string? RepeatUnit { get; set; }

    public int RepeatEvery { get; set; }

    public int RepeatDay { get; set; }

    public int RepeatOffset { get; set; }

    /// <summary>The list the next card goes to: the one this card was in when it was set to repeat.</summary>
    public long? RepeatListId { get; set; }

    public double Position { get; set; }

    public long? CreatedBy { get; set; }

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset UpdatedAt { get; set; }

    public DateTimeOffset? ArchivedAt { get; set; }

    public long Revision { get; set; }

    /// <summary>The revision that last changed the title or the description: the card's ETag.</summary>
    public long ContentRevision { get; set; }
}

public class CardLabel
{
    public long CardId { get; set; }

    public long LabelId { get; set; }
}

public class CardMember
{
    public long CardId { get; set; }

    public long UserId { get; set; }

    public DateTimeOffset AssignedAt { get; set; }
}

/// <summary>Something that was deleted, so a client that still shows it learns that it is gone.</summary>
public class BoardTombstone
{
    public long BoardId { get; set; }

    /// <summary>One of <see cref="BoardItemKinds"/>.</summary>
    public string Kind { get; set; } = "";

    public long ItemId { get; set; }

    public long Revision { get; set; }
}

/// <summary>What happened on a board, in order. Names in it are as they were then.</summary>
public class BoardActivity
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    /// <summary>The card it was about. Kept when the card is deleted, so it has no foreign key.</summary>
    public long? CardId { get; set; }

    /// <summary>Who did it, or null once their account is deleted.</summary>
    public long? ActorId { get; set; }

    /// <summary>The name of the rule that did it, or null when a person did. The actor is then whoever set it off, if anyone.</summary>
    public string? Rule { get; set; }

    /// <summary>One of <see cref="BoardActions"/>.</summary>
    public string Action { get; set; } = "";

    /// <summary>A small JSON object of names and values.</summary>
    public string? Details { get; set; }

    public DateTimeOffset At { get; set; }
}
