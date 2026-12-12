using Riok.Mapperly.Abstractions;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>A ready-made board to start from. <c>Key</c> is what a new board names as its <c>template</c>.</summary>
public sealed record BoardTemplateDto(string Key, string Name, string About, string Background, IReadOnlyList<string> Lists, int Cards);

public sealed record BoardTemplateListDto(IReadOnlyList<BoardTemplateDto> Items);

/// <summary>What an import made, and in <c>Notes</c> what did not come along.</summary>
public sealed record BoardImportDto(BoardSummaryDto Board, int Lists, int Cards, int Comments, IReadOnlyList<string> Notes);

public sealed record BoardCopyRequest(string? Name, long? TeamId, string? Visibility, bool? Cards);

/// <summary>The link anyone can read the board with. <c>Url</c> is null when the server lost the key to show it: turn it off and on for a new one.</summary>
public sealed record BoardShareDto(string? Url, DateTimeOffset CreatedAt, string? CreatedByName);

public sealed record SharedListDto(long Id, string Name, string? Color, double Position);

public sealed record SharedLabelDto(long Id, string Name, string Color, double Position);

public sealed record SharedFieldDto(long Id, string Name, string Type, IReadOnlyList<BoardFieldOptionDto> Options, bool OnCard, double Position);

/// <summary>A card as a stranger sees it: without the people on it, and without how many comments, votes and files it has.</summary>
public sealed record SharedCardDto(
    long Id,
    long ListId,
    int Number,
    string Title,
    bool HasDescription,
    string? CoverColor,
    long? CoverFileId,
    string? Location,
    DateTimeOffset? StartAt,
    DateTimeOffset? DueAt,
    DateTimeOffset? CompletedAt,
    IReadOnlyList<long> LabelIds,
    IReadOnlyList<CardFieldDto> Fields,
    int ChecklistItems,
    int ChecklistDone,
    double Position);

public sealed record SharedBoardDto(
    string Name,
    string? Description,
    string Background,
    bool HasPicture,
    long Revision,
    IReadOnlyList<SharedListDto> Lists,
    IReadOnlyList<SharedLabelDto> Labels,
    IReadOnlyList<SharedFieldDto> Fields,
    IReadOnlyList<SharedCardDto> Cards);

public sealed record SharedItemDto(string Text, bool Completed, DateTimeOffset? DueAt);

public sealed record SharedChecklistDto(string Name, IReadOnlyList<SharedItemDto> Items);

public sealed record SharedPictureDto(long Id, string Name, int? PreviewWidth, int? PreviewHeight);

public sealed record SharedLinkDto(string Name, string Url);

public sealed record SharedCardDetailDto(
    SharedCardDto Card,
    string? Description,
    IReadOnlyList<SharedChecklistDto> Checklists,
    IReadOnlyList<SharedPictureDto> Pictures,
    IReadOnlyList<SharedLinkDto> Links);

/// <summary>What of a board goes out through its share link (E140). Names of people are in none of it.</summary>
[Mapper(RequiredMappingStrategy = RequiredMappingStrategy.Target)]
internal static partial class SharedBoardMapper
{
    [MapProperty(nameof(Board.BackgroundFileId), nameof(SharedBoardDto.HasPicture), Use = nameof(IsSet))]
    public static partial SharedBoardDto ToShared(
        Board board,
        IReadOnlyList<SharedListDto> lists,
        IReadOnlyList<SharedLabelDto> labels,
        IReadOnlyList<SharedFieldDto> fields,
        IReadOnlyList<SharedCardDto> cards);

    public static partial SharedListDto ToShared(BoardList list);

    public static partial SharedLabelDto ToShared(BoardLabel label);

    public static partial SharedFieldDto ToShared(BoardField field);

    public static partial SharedCardDto ToShared(CardDto card);

    public static partial SharedChecklistDto ToShared(Checklist checklist, IReadOnlyList<SharedItemDto> items);

    [MapProperty(nameof(ChecklistItem.DoneAt), nameof(SharedItemDto.Completed), Use = nameof(IsDone))]
    public static partial SharedItemDto ToShared(ChecklistItem item);

    public static partial SharedPictureDto ToPicture(BoardAttachment attachment);

    public static partial SharedLinkDto ToLink(BoardAttachment attachment);

    [UserMapping(Default = false)]
    private static bool IsSet(long? id) => id is not null;

    [UserMapping(Default = false)]
    private static bool IsDone(DateTimeOffset? time) => time is not null;
}
