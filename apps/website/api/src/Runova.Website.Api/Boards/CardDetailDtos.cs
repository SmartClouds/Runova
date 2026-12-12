namespace Runova.Website.Api.Boards;

/// <summary>A card's value for one of its board's fields. A field without one is not listed.</summary>
public sealed record CardFieldDto(long FieldId, string Value);

public sealed record BoardFieldOptionDto(string Id, string Name, string? Color);

public sealed record BoardFieldDto(
    long Id,
    long BoardId,
    string Name,
    string Type,
    IReadOnlyList<BoardFieldOptionDto> Options,
    bool OnCard,
    double Position,
    long Revision);

public sealed record ChecklistItemDto(
    long Id, long ChecklistId, string Text, double Position, DateTimeOffset? CompletedAt, long? AssigneeId, DateTimeOffset? DueAt);

public sealed record ChecklistDto(long Id, long CardId, string Name, double Position, IReadOnlyList<ChecklistItemDto> Items);

/// <summary>A file, or a link when it has a <c>Url</c>. A picture has the size of its preview.</summary>
public sealed record BoardAttachmentDto(
    long Id,
    long? CardId,
    string Name,
    string? Url,
    long Size,
    int? PreviewWidth,
    int? PreviewHeight,
    long? CreatedBy,
    string? CreatedByName,
    DateTimeOffset CreatedAt);

/// <summary>Another card this one relates to. <c>Kind</c> is <c>relates</c>, <c>blocks</c> or <c>blocked-by</c>.</summary>
public sealed record CardRelationDto(
    long CardId,
    string Kind,
    string Title,
    int Number,
    long BoardId,
    string BoardName,
    string ListName,
    DateTimeOffset? CompletedAt,
    DateTimeOffset? ArchivedAt);

public sealed record CardRepeatDto(string Unit, int Every);

public sealed record CommentReactionDto(string Name, IReadOnlyList<long> UserIds);

public sealed record CardCommentDto(
    long Id,
    long CardId,
    long? AuthorId,
    string? AuthorName,
    string? Via,
    string Text,
    DateTimeOffset CreatedAt,
    DateTimeOffset? EditedAt,
    IReadOnlyList<CommentReactionDto> Reactions);

/// <summary>A card away from its board, with where it is.</summary>
public sealed record CardHitDto(CardDto Card, string BoardName, string Background, string ListName, long TeamId, string TeamName);

public sealed record AssignedItemDto(
    long Id, string Text, DateTimeOffset? DueAt, long CardId, string CardTitle, int CardNumber, long BoardId, string BoardName, string Background);

/// <summary>What one person has to do, across every board they can read, what is due first at the top.</summary>
public sealed record AssignmentsDto(IReadOnlyList<CardHitDto> Cards, IReadOnlyList<AssignedItemDto> Items);

/// <summary>How often emails about boards come: <c>off</c>, <c>hourly</c> or <c>instant</c>.</summary>
public sealed record BoardPreferencesDto(string Emails);

public sealed record ChecklistRequest(string? Name, long? CopyOfId, string? Place, long? AfterId);

public sealed record ChecklistPatch(string? Name);

public sealed record PlaceRequest(string? Place, long? AfterId);

public sealed record ChecklistItemRequest(string? Text, long? AssigneeId, DateTimeOffset? DueAt, string? Place, long? AfterId);

/// <summary>The fields a checklist item's merge patch may hold.</summary>
public sealed record ChecklistItemPatch(string? Text, bool? Completed, long? AssigneeId, DateTimeOffset? DueAt);

public sealed record ChecklistItemMoveRequest(long? ChecklistId, string? Place, long? AfterId);

public sealed record CardCommentRequest(string? Text);

public sealed record CardLinkRequest(string? Url, string? Name);

public sealed record CardAttachmentPatch(string? Name);

/// <summary>An option to add, or one to keep when it has the <c>Id</c> it got before.</summary>
public sealed record BoardFieldOptionRequest(string? Id, string? Name, string? Color);

public sealed record BoardFieldRequest(string? Name, string? Type, IReadOnlyList<BoardFieldOptionRequest>? Options, bool? OnCard);

/// <summary>The fields a board field's merge patch may hold. <c>Options</c> replaces them all.</summary>
public sealed record BoardFieldPatch(string? Name, IReadOnlyList<BoardFieldOptionRequest>? Options, bool? OnCard);

public sealed record CardFieldRequest(string? Value);

public sealed record CardRelationRequest(string? Kind);

/// <summary>How a card comes back. <c>OffsetMinutes</c> is the person's distance from UTC, for what counts as a weekday.</summary>
public sealed record CardRepeatRequest(string? Unit, int? Every, int? OffsetMinutes);
