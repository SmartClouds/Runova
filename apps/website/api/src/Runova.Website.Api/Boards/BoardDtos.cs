namespace Runova.Website.Api.Boards;

/// <summary>A board as the home page lists it. <c>Access</c> is <c>name</c>, <c>read</c>, <c>write</c> or <c>manage</c>.</summary>
public sealed record BoardSummaryDto(
    long Id,
    long TeamId,
    string TeamName,
    string Name,
    string? Description,
    string Background,
    long? BackgroundFileId,
    string Visibility,
    string Access,
    bool Starred,
    bool Watching,
    DateTimeOffset? LastOpenedAt,
    int? OpenCards,
    bool IsTemplate,
    bool Shared,
    DateTimeOffset CreatedAt,
    DateTimeOffset? ClosedAt,
    long Revision);

public sealed record BoardSummaryListDto(IReadOnlyList<BoardSummaryDto> Items);

/// <summary>Boards in the order the caller wants them, all of them or those of one group.</summary>
public sealed record BoardOrderRequest(IReadOnlyList<long>? BoardIds);

/// <summary>Someone who can open the board. Cards can be given to them.</summary>
public sealed record BoardPersonDto(long UserId, string DisplayName, string TeamRole, string? BoardRole, string Access);

public sealed record BoardListDto(
    long Id,
    long BoardId,
    string Name,
    string? Color,
    double Position,
    int? WipLimit,
    DateTimeOffset? ArchivedAt,
    long Revision);

public sealed record BoardLabelDto(long Id, long BoardId, string Name, string Color, double Position, long Revision);

/// <summary>A card as a board shows it, without its description.</summary>
public sealed record CardDto(
    long Id,
    long BoardId,
    long ListId,
    int Number,
    string Title,
    bool HasDescription,
    bool IsTemplate,
    string? CoverColor,
    long? CoverFileId,
    string? Location,
    DateTimeOffset? StartAt,
    DateTimeOffset? DueAt,
    DateTimeOffset? CompletedAt,
    bool Repeats,
    IReadOnlyList<long> LabelIds,
    IReadOnlyList<long> MemberIds,
    IReadOnlyList<CardFieldDto> Fields,
    int ChecklistItems,
    int ChecklistDone,
    int Comments,
    int Attachments,
    int Votes,
    double Position,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    DateTimeOffset? ArchivedAt,
    long Revision);

/// <summary>An open card. <c>Version</c> is its ETag without the quotes, for clients that can not read headers.</summary>
public sealed record CardDetailDto(
    CardDto Card,
    string? Description,
    long? CreatedBy,
    string? CreatedByName,
    string Version,
    IReadOnlyList<ChecklistDto> Checklists,
    IReadOnlyList<BoardAttachmentDto> Attachments,
    IReadOnlyList<CardRelationDto> Relations,
    IReadOnlyList<long> VoterIds,
    bool Watching,
    int? RemindMinutes,
    CardRepeatDto? Repeat);

/// <summary>A whole board: its open lists and their open cards.</summary>
public sealed record BoardDto(
    BoardSummaryDto Board,
    IReadOnlyList<BoardListDto> Lists,
    IReadOnlyList<BoardLabelDto> Labels,
    IReadOnlyList<BoardFieldDto> Fields,
    IReadOnlyList<BoardPersonDto> People,
    IReadOnlyList<BoardButtonDto> Buttons,
    IReadOnlyList<CardDto> Cards);

public sealed record BoardDeletedDto(string Kind, long Id);

/// <summary>
/// What changed on a board after a revision. An archived list or card comes with its
/// <c>archivedAt</c>. <c>Reload</c> means too much changed to list: read the board again.
/// <c>Buttons</c> is all of them when a rule changed, and null when none did.
/// </summary>
public sealed record BoardChangesDto(
    long Revision,
    bool Reload,
    BoardSummaryDto Board,
    IReadOnlyList<BoardPersonDto> People,
    IReadOnlyList<BoardListDto> Lists,
    IReadOnlyList<BoardLabelDto> Labels,
    IReadOnlyList<BoardFieldDto> Fields,
    IReadOnlyList<BoardButtonDto>? Buttons,
    IReadOnlyList<CardDto> Cards,
    IReadOnlyList<BoardDeletedDto> Deleted);

public sealed record BoardActivityDto(
    long Id,
    long? CardId,
    long? ActorId,
    string? ActorName,
    string? Rule,
    string Action,
    DateTimeOffset At,
    Dictionary<string, object?>? Details);

/// <summary>
/// The hub's word that a board changed: read its changes. <c>Home</c> says the list of boards
/// changed too. It never carries what changed.
/// </summary>
public sealed record BoardChangedDto(long TeamId, long BoardId, long Revision, bool Home);

public sealed record BoardRequest(
    long TeamId, string? Name, string? Description, string? Background, string? Visibility, IReadOnlyList<string>? Lists, string? Template);

/// <summary>The fields a board's merge patch may hold.</summary>
public sealed record BoardPatch(string? Name, string? Description, string? Background, string? Visibility, bool? Closed, bool? IsTemplate);

public sealed record BoardMemberRequest(string? Role);

/// <summary>Where a row goes: <c>top</c> or <c>bottom</c> (the default), or right after another row.</summary>
public sealed record BoardListRequest(string? Name, string? Color, string? Place, long? AfterId);

public sealed record BoardListPatch(string? Name, string? Color, int? WipLimit, bool? Archived);

public sealed record BoardListMoveRequest(string? Place, long? AfterId, long? BoardId);

public sealed record BoardListCopyRequest(string? Name);

public sealed record BoardListSortRequest(string? By);

public sealed record BoardListCardMoveRequest(long ToListId);

public sealed record BoardLabelRequest(string? Name, string? Color);

public sealed record CardRequest(
    string? Title,
    string? Description,
    string? CoverColor,
    DateTimeOffset? StartAt,
    DateTimeOffset? DueAt,
    IReadOnlyList<long>? LabelIds,
    IReadOnlyList<long>? MemberIds,
    string? Place,
    long? AfterId);

public sealed record CardPatch(
    string? Title,
    string? Description,
    string? CoverColor,
    long? CoverFileId,
    string? Location,
    DateTimeOffset? StartAt,
    DateTimeOffset? DueAt,
    int? RemindMinutes,
    CardRepeatRequest? Repeat,
    bool? Completed,
    bool? Archived,
    bool? IsTemplate);

public sealed record CardMoveRequest(long ListId, string? Place, long? AfterId);

public sealed record CardCopyRequest(long? ListId, string? Title, string? Place, long? AfterId);
