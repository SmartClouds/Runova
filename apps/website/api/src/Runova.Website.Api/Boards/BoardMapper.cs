using System.Text.Json;
using Riok.Mapperly.Abstractions;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Boards;
using Runova.Website.Data.Identity;

namespace Runova.Website.Api.Boards;

/// <summary>A card with the ids a board draws on it.</summary>
internal sealed record CardRow
{
    public required Card Card { get; init; }

    public required bool HasDescription { get; init; }

    public required IReadOnlyList<long> LabelIds { get; init; }

    public required IReadOnlyList<long> MemberIds { get; init; }
}

/// <summary>A card read without its description, and whether it has one.</summary>
internal sealed record LightCard
{
    public required Card Card { get; init; }

    public required bool HasDescription { get; init; }
}

/// <summary>An activity entry with the name of who did it, or null when their account is gone.</summary>
internal sealed record BoardActivityRow
{
    public required BoardActivity Activity { get; init; }

    public required string? ActorName { get; init; }
}

// Deep cloning, or a card mapped to a card is the same object with its description still in it.
[Mapper(RequiredMappingStrategy = RequiredMappingStrategy.Target, UseDeepCloning = true)]
internal static partial class BoardMapper
{
    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    /// <summary>The team, the caller's access and what the caller keeps about the board come from other tables.</summary>
    public static partial BoardSummaryDto ToSummary(
        Board board, string teamName, BoardLevel access, bool starred, bool watching, DateTimeOffset? lastOpenedAt, int? openCards);

    [MapProperty(nameof(AppUser.Id), nameof(BoardPersonDto.UserId))]
    public static partial BoardPersonDto ToPerson(AppUser user, string teamRole, string? boardRole, BoardLevel access);

    public static partial BoardListDto ToDto(BoardList list);

    public static partial BoardLabelDto ToDto(BoardLabel label);

    /// <summary>What a copy of a card keeps. Its place, number, author and times are its own.</summary>
    [UserMapping(Default = false)]
    [MapperIgnoreTarget(nameof(Card.Id))]
    [MapperIgnoreTarget(nameof(Card.BoardId))]
    [MapperIgnoreTarget(nameof(Card.ListId))]
    [MapperIgnoreTarget(nameof(Card.Number))]
    [MapperIgnoreTarget(nameof(Card.Position))]
    [MapperIgnoreTarget(nameof(Card.CompletedAt))]
    [MapperIgnoreTarget(nameof(Card.ArchivedAt))]
    [MapperIgnoreTarget(nameof(Card.CreatedBy))]
    [MapperIgnoreTarget(nameof(Card.CreatedAt))]
    [MapperIgnoreTarget(nameof(Card.UpdatedAt))]
    [MapperIgnoreTarget(nameof(Card.Revision))]
    [MapperIgnoreTarget(nameof(Card.ContentRevision))]
    public static partial void CopyTo(Card card, Card copy);

    [MapNestedProperties(nameof(CardRow.Card))]
    public static partial CardDto ToDto(CardRow row);

    /// <summary>Leaves the description in the database, which a board of thousands of cards never needs.</summary>
    public static partial IQueryable<LightCard> ProjectToLight(this IQueryable<Card> cards);

    [MapPropertyFromSource(nameof(LightCard.Card), Use = nameof(WithoutDescription))]
    [MapPropertyFromSource(nameof(LightCard.HasDescription), Use = nameof(HasDescription))]
    private static partial LightCard ToLight(Card card);

    [UserMapping(Default = true)]
    [MapperIgnoreTarget(nameof(Card.Description))]
    private static partial Card WithoutDescription(Card card);

    [UserMapping(Default = false)]
    private static bool HasDescription(Card card) => card.Description != null;

    [MapProperty(nameof(BoardTombstone.ItemId), nameof(BoardDeletedDto.Id))]
    public static partial BoardDeletedDto ToDto(BoardTombstone tombstone);

    [MapNestedProperties(nameof(BoardActivityRow.Activity))]
    [MapProperty([nameof(BoardActivityRow.Activity), nameof(BoardActivity.Details)], [nameof(BoardActivityDto.Details)], Use = nameof(ToDetails))]
    public static partial BoardActivityDto ToDto(BoardActivityRow row);

    /// <summary>How the API says a level. Nobody is ever told about a board they have no access to.</summary>
    public static string ToWire(BoardLevel level) => level switch
    {
        BoardLevel.NameOnly => "name",
        BoardLevel.Read => "read",
        BoardLevel.Write => "write",
        BoardLevel.Manage => "manage",
        _ => "none",
    };

    private static Dictionary<string, object?>? ToDetails(string? json) =>
        json is null ? null : JsonSerializer.Deserialize<Dictionary<string, object?>>(json, _json);
}
