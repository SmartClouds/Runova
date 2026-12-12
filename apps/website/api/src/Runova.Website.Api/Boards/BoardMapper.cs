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

    public required IReadOnlyList<CardFieldDto> Fields { get; init; }

    public required int ChecklistItems { get; init; }

    public required int ChecklistDone { get; init; }

    public required int Comments { get; init; }

    public required int Attachments { get; init; }

    public required int Votes { get; init; }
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
        Board board, string teamName, BoardLevel access, bool starred, bool watching, DateTimeOffset? lastOpenedAt, int? openCards, bool shared);

    [MapProperty(nameof(AppUser.Id), nameof(BoardPersonDto.UserId))]
    public static partial BoardPersonDto ToPerson(AppUser user, string teamRole, string? boardRole, BoardLevel access);

    public static partial BoardListDto ToDto(BoardList list);

    public static partial BoardLabelDto ToDto(BoardLabel label);

    /// <summary>
    /// What a copy of a card keeps. Its place, number, author and times are its own. Its cover
    /// picture is a row of its own too, and the caller sets when its reminder goes out.
    /// </summary>
    [UserMapping(Default = false)]
    [MapperIgnoreTarget(nameof(Card.Id))]
    [MapperIgnoreTarget(nameof(Card.BoardId))]
    [MapperIgnoreTarget(nameof(Card.ListId))]
    [MapperIgnoreTarget(nameof(Card.Number))]
    [MapperIgnoreTarget(nameof(Card.Position))]
    [MapperIgnoreTarget(nameof(Card.CoverFileId))]
    [MapperIgnoreTarget(nameof(Card.CompletedAt))]
    [MapperIgnoreTarget(nameof(Card.IsTemplate))]
    [MapperIgnoreTarget(nameof(Card.RemindAt))]
    [MapperIgnoreTarget(nameof(Card.ArchivedAt))]
    [MapperIgnoreTarget(nameof(Card.CreatedBy))]
    [MapperIgnoreTarget(nameof(Card.CreatedAt))]
    [MapperIgnoreTarget(nameof(Card.UpdatedAt))]
    [MapperIgnoreTarget(nameof(Card.Revision))]
    [MapperIgnoreTarget(nameof(Card.ContentRevision))]
    public static partial void CopyTo(Card card, Card copy);

    [MapNestedProperties(nameof(CardRow.Card))]
    [MapProperty([nameof(CardRow.Card), nameof(Card.RepeatUnit)], [nameof(CardDto.Repeats)], Use = nameof(IsSet))]
    public static partial CardDto ToDto(CardRow row);

    [UserMapping(Default = false)]
    private static bool IsSet(string? value) => value is not null;

    [MapProperty(nameof(Card.RepeatUnit), nameof(CardRepeatDto.Unit))]
    [MapProperty(nameof(Card.RepeatEvery), nameof(CardRepeatDto.Every))]
    private static partial CardRepeatDto ToRepeatOf(Card card);

    /// <summary>How the card comes back, or null for one that does not.</summary>
    public static CardRepeatDto? ToRepeat(Card card) => card.RepeatUnit is null ? null : ToRepeatOf(card);

    public static partial ChecklistDto ToDto(Checklist checklist, IReadOnlyList<ChecklistItemDto> items);

    [MapProperty(nameof(ChecklistItem.DoneAt), nameof(ChecklistItemDto.CompletedAt))]
    public static partial ChecklistItemDto ToDto(ChecklistItem item);

    public static partial AssignedItemDto ToAssigned(
        ChecklistItem item, string cardTitle, int cardNumber, long boardId, string boardName, string background);

    /// <summary>The name of who wrote it is null when their account is gone.</summary>
    public static partial CardCommentDto ToDto(CardComment comment, string? authorName, IReadOnlyList<CommentReactionDto> reactions);

    /// <summary>Where the file is stored stays out of it.</summary>
    public static partial BoardAttachmentDto ToDto(BoardAttachment attachment, string? createdByName);

    /// <summary>The same label on a copy of its board, in the same place.</summary>
    [MapperIgnoreTarget(nameof(BoardLabel.Id))]
    public static partial BoardLabel ToCopy(BoardLabel label, long boardId, long revision);

    /// <summary>A choice keeps its id, so the values of copied cards still name it.</summary>
    [MapperIgnoreTarget(nameof(BoardField.Id))]
    public static partial BoardField ToCopy(BoardField field, long boardId, long revision);

    [MapperIgnoreTarget(nameof(BoardList.Id))]
    public static partial BoardList ToCopy(BoardList list, long boardId, long revision, DateTimeOffset createdAt);

    /// <summary>A copy's own row for the same stored file.</summary>
    [UserMapping(Default = false)]
    [MapperIgnoreTarget(nameof(BoardAttachment.Id))]
    [MapperIgnoreTarget(nameof(BoardAttachment.BoardId))]
    [MapperIgnoreTarget(nameof(BoardAttachment.CardId))]
    public static partial void CopyTo(BoardAttachment attachment, BoardAttachment copy);

    [UserMapping(Default = false)]
    [MapperIgnoreTarget(nameof(ChecklistItem.Id))]
    [MapperIgnoreTarget(nameof(ChecklistItem.ChecklistId))]
    [MapperIgnoreTarget(nameof(ChecklistItem.CardId))]
    public static partial void CopyTo(ChecklistItem item, ChecklistItem copy);

    public static partial BoardFieldDto ToDto(BoardField field);

    /// <summary>The card as the conditions of a rule see it.</summary>
    public static partial CardFacts ToFacts(
        Card card, IReadOnlySet<long> labelIds, IReadOnlySet<long> memberIds, IReadOnlyDictionary<long, string> fields, int checklistItems, int checklistDone);

    /// <param name="problem">What is wrong with the rule now, or null.</param>
    [MapProperty([nameof(BoardRule.Definition), nameof(RuleDefinition.Trigger)], [nameof(BoardRuleDto.Trigger)])]
    [MapProperty([nameof(BoardRule.Definition), nameof(RuleDefinition.Conditions)], [nameof(BoardRuleDto.Conditions)])]
    [MapProperty([nameof(BoardRule.Definition), nameof(RuleDefinition.Actions)], [nameof(BoardRuleDto.Actions)])]
    public static partial BoardRuleDto ToDto(BoardRule rule, string? createdByName, string? problem);

    [MapProperty([nameof(BoardRule.Definition), nameof(RuleDefinition.Trigger), nameof(RulePart.Color)], [nameof(BoardButtonDto.Color)])]
    public static partial BoardButtonDto ToButton(BoardRule rule);

    public static partial BoardRuleRunDto ToDto(BoardRuleRun run, string? actorName);

    [MapProperty(nameof(Card.Id), nameof(CardRelationDto.CardId))]
    public static partial CardRelationDto ToRelation(Card card, string kind, string boardName, string listName);

    [MapProperty(nameof(Board.Name), nameof(CardHitDto.BoardName))]
    public static partial CardHitDto ToHit(Board board, CardDto card, string listName, string teamName);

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
