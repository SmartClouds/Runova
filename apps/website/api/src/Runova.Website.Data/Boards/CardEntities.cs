using Runova.Website.Core.Boards;

namespace Runova.Website.Data.Boards;

/// <summary>A named list of things to tick off on a card (E139).</summary>
public class Checklist : IPlaced
{
    public long Id { get; set; }

    public long CardId { get; set; }

    public string Name { get; set; } = "";

    public double Position { get; set; }
}

public class ChecklistItem : IPlaced
{
    public long Id { get; set; }

    public long ChecklistId { get; set; }

    /// <summary>The checklist's card, so a board counts its items without reading the checklists.</summary>
    public long CardId { get; set; }

    public string Text { get; set; } = "";

    public double Position { get; set; }

    public DateTimeOffset? DoneAt { get; set; }

    public long? AssigneeId { get; set; }

    public DateTimeOffset? DueAt { get; set; }
}

public class CardComment
{
    public long Id { get; set; }

    public long CardId { get; set; }

    /// <summary>Who wrote it, or null once their account is deleted.</summary>
    public long? AuthorId { get; set; }

    /// <summary>Where a comment that no account here wrote is from: one of <see cref="CommentSources"/>, or null.</summary>
    public string? Via { get; set; }

    /// <summary>The name of the rule, or of the person in the file it was imported from.</summary>
    public string? ByName { get; set; }

    /// <summary>Markdown, with mentions as <see cref="BoardMentions"/> reads them.</summary>
    public string Text { get; set; } = "";

    public DateTimeOffset CreatedAt { get; set; }

    public DateTimeOffset? EditedAt { get; set; }
}

public class CommentReaction
{
    public long CommentId { get; set; }

    public long UserId { get; set; }

    /// <summary>One of <see cref="CommentReactions.All"/>.</summary>
    public string Name { get; set; } = "";
}

/// <summary>
/// A file or a link on a card, or the picture behind a board, which has no card. Copied cards have
/// rows of their own that name the same stored file; it is removed once no row names it.
/// </summary>
public class BoardAttachment
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    public long? CardId { get; set; }

    /// <summary>The file's name, or what the link is called.</summary>
    public string Name { get; set; } = "";

    /// <summary>The address of a link, or null for a file.</summary>
    public string? Url { get; set; }

    /// <summary>Where the file is, under the board files folder. Never returned by the API.</summary>
    public string? Path { get; set; }

    public long Size { get; set; }

    /// <summary>A small WebP of a picture, or null for a file that is not one.</summary>
    public string? PreviewPath { get; set; }

    public int? PreviewWidth { get; set; }

    public int? PreviewHeight { get; set; }

    public long? CreatedBy { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}

public class CardVote
{
    public long CardId { get; set; }

    public long UserId { get; set; }
}

/// <summary>Someone who wants to hear what happens on a card they are not on.</summary>
public class CardWatcher
{
    public long CardId { get; set; }

    public long UserId { get; set; }
}

/// <summary>That one card relates to another, or blocks it. Both belong to the same team.</summary>
public class CardRelation
{
    public long CardId { get; set; }

    public long OtherId { get; set; }

    /// <summary>One of <see cref="CardRelationKinds"/>.</summary>
    public string Kind { get; set; } = "";
}

/// <summary>A field the team added to a board's cards.</summary>
public class BoardField : IPlaced, IRevised
{
    public long Id { get; set; }

    public long BoardId { get; set; }

    public string Name { get; set; } = "";

    /// <summary>One of <see cref="BoardFieldTypes"/>. It never changes: the values are stored in its form.</summary>
    public string Type { get; set; } = "";

    /// <summary>What a select field offers. Empty for the others.</summary>
    public List<BoardFieldOption> Options { get; set; } = [];

    /// <summary>Whether a card on the board shows its value.</summary>
    public bool OnCard { get; set; }

    public double Position { get; set; }

    public long Revision { get; set; }
}

/// <summary>One choice of a select field. The id stays when the name changes, so the cards that have it keep it.</summary>
public class BoardFieldOption
{
    public string Id { get; set; } = "";

    public string Name { get; set; } = "";

    public string? Color { get; set; }
}

public class CardFieldValue
{
    public long CardId { get; set; }

    public long FieldId { get; set; }

    /// <summary>In the form <see cref="BoardFieldTypes.TryClean"/> gives it.</summary>
    public string Value { get; set; } = "";
}

/// <summary>A notice about a board that an email still has to bring, unless it is read first.</summary>
public class BoardNoticeEmail
{
    public long NotificationId { get; set; }

    public long UserId { get; set; }

    public long CardId { get; set; }

    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>How often someone gets emails about boards. No row means <see cref="BoardEmailFrequencies.Hourly"/>.</summary>
public class BoardEmailPreference
{
    public long UserId { get; set; }

    /// <summary>One of <see cref="BoardEmailFrequencies"/>.</summary>
    public string Frequency { get; set; } = "";
}
