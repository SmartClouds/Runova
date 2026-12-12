using Riok.Mapperly.Abstractions;
using Runova.Website.Core.Boards;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Between a board's rows and a <see cref="BoardBlueprint"/> (E140): to a blueprint for an export,
/// and onto new rows for a template or an import. Places, ids and times are the caller's.
/// </summary>
[Mapper(RequiredMappingStrategy = RequiredMappingStrategy.Target)]
internal static partial class BlueprintMapper
{
    public static partial BoardBlueprint ToBlueprint(
        Board board, IReadOnlyList<BlueprintLabel> labels, IReadOnlyList<BlueprintField> fields, IReadOnlyList<BlueprintList> lists);

    public static partial BlueprintLabel ToBlueprint(BoardLabel label);

    public static partial BlueprintField ToBlueprint(BoardField field);

    private static partial BlueprintOption ToBlueprint(BoardFieldOption option);

    [MapProperty(nameof(BoardList.ArchivedAt), nameof(BlueprintList.Archived), Use = nameof(IsSet))]
    [MapperIgnoreTarget(nameof(BlueprintList.Completes))]
    public static partial BlueprintList ToBlueprint(BoardList list, IReadOnlyList<BlueprintCard> cards);

    [MapProperty(nameof(Card.CompletedAt), nameof(BlueprintCard.Completed), Use = nameof(IsSet))]
    [MapProperty(nameof(Card.ArchivedAt), nameof(BlueprintCard.Archived), Use = nameof(IsSet))]
    [MapProperty(nameof(Card.IsTemplate), nameof(BlueprintCard.Template))]
    public static partial BlueprintCard ToBlueprint(
        Card card,
        IReadOnlyList<int> labels,
        IReadOnlyList<string> members,
        IReadOnlyList<BlueprintValue> fields,
        IReadOnlyList<BlueprintChecklist> checklists,
        IReadOnlyList<BlueprintLink> links,
        IReadOnlyList<BlueprintComment> comments);

    public static partial BlueprintChecklist ToBlueprint(Checklist checklist, IReadOnlyList<BlueprintItem> items);

    [MapProperty(nameof(ChecklistItem.DoneAt), nameof(BlueprintItem.Done), Use = nameof(IsSet))]
    public static partial BlueprintItem ToBlueprint(ChecklistItem item, string? assignee);

    /// <summary>Only for an attachment that is a link: a file has no address outside this server.</summary>
    public static partial BlueprintLink ToLink(BoardAttachment attachment);

    [MapProperty(nameof(CardComment.CreatedAt), nameof(BlueprintComment.At))]
    public static partial BlueprintComment ToBlueprint(CardComment comment, string author);

    [MapperIgnoreTarget(nameof(BoardLabel.Id))]
    [MapperIgnoreTarget(nameof(BoardLabel.Position))]
    [MapperIgnoreTarget(nameof(BoardLabel.Revision))]
    public static partial BoardLabel ToLabel(BlueprintLabel label, long boardId);

    [MapperIgnoreTarget(nameof(BoardField.Id))]
    [MapperIgnoreTarget(nameof(BoardField.Position))]
    [MapperIgnoreTarget(nameof(BoardField.Revision))]
    public static partial BoardField ToField(BlueprintField field, long boardId);

    [MapValue(nameof(BoardFieldOption.Id), Use = nameof(NewOptionId))]
    private static partial BoardFieldOption ToOption(BlueprintOption option);

    private static string FromImport() => CommentSources.Import;

    private static string NewOptionId() => BoardFieldEndpoints.NewOptionId();

    /// <summary>A list that is archived in the blueprint is so from now on.</summary>
    [MapperIgnoreTarget(nameof(BoardList.Id))]
    [MapperIgnoreTarget(nameof(BoardList.Position))]
    [MapperIgnoreTarget(nameof(BoardList.Revision))]
    [MapperIgnoreTarget(nameof(BoardList.ArchivedAt))]
    public static partial BoardList ToList(BlueprintList list, long boardId, DateTimeOffset createdAt);

    /// <summary>Onto a new card, which already has its place, number and times.</summary>
    [MapperIgnoreTarget(nameof(Card.Id))]
    [MapperIgnoreTarget(nameof(Card.BoardId))]
    [MapperIgnoreTarget(nameof(Card.ListId))]
    [MapperIgnoreTarget(nameof(Card.Number))]
    [MapperIgnoreTarget(nameof(Card.CoverFileId))]
    [MapperIgnoreTarget(nameof(Card.CompletedAt))]
    [MapperIgnoreTarget(nameof(Card.ArchivedAt))]
    [MapperIgnoreTarget(nameof(Card.RemindAt))]
    [MapperIgnoreTarget(nameof(Card.RepeatUnit))]
    [MapperIgnoreTarget(nameof(Card.RepeatEvery))]
    [MapperIgnoreTarget(nameof(Card.RepeatDay))]
    [MapperIgnoreTarget(nameof(Card.RepeatOffset))]
    [MapperIgnoreTarget(nameof(Card.RepeatListId))]
    [MapperIgnoreTarget(nameof(Card.Position))]
    [MapperIgnoreTarget(nameof(Card.CreatedBy))]
    [MapperIgnoreTarget(nameof(Card.CreatedAt))]
    [MapperIgnoreTarget(nameof(Card.UpdatedAt))]
    [MapperIgnoreTarget(nameof(Card.Revision))]
    [MapperIgnoreTarget(nameof(Card.ContentRevision))]
    [MapProperty(nameof(BlueprintCard.Template), nameof(Card.IsTemplate))]
    public static partial void Fill(BlueprintCard from, Card card);

    [MapperIgnoreTarget(nameof(Checklist.Id))]
    [MapperIgnoreTarget(nameof(Checklist.Position))]
    public static partial Checklist ToChecklist(BlueprintChecklist checklist, long cardId);

    [MapperIgnoreTarget(nameof(ChecklistItem.Id))]
    [MapperIgnoreTarget(nameof(ChecklistItem.Position))]
    public static partial ChecklistItem ToItem(BlueprintItem item, long checklistId, long cardId, long? assigneeId, DateTimeOffset? doneAt);

    [MapperIgnoreTarget(nameof(BoardAttachment.Id))]
    [MapperIgnoreTarget(nameof(BoardAttachment.Path))]
    [MapperIgnoreTarget(nameof(BoardAttachment.Size))]
    [MapperIgnoreTarget(nameof(BoardAttachment.PreviewPath))]
    [MapperIgnoreTarget(nameof(BoardAttachment.PreviewWidth))]
    [MapperIgnoreTarget(nameof(BoardAttachment.PreviewHeight))]
    public static partial BoardAttachment ToAttachment(BlueprintLink link, long boardId, long cardId, long? createdBy, DateTimeOffset createdAt);

    /// <summary>It stays by the name in the file: that person has no account here that could have written it.</summary>
    [MapperIgnoreTarget(nameof(CardComment.Id))]
    [MapperIgnoreTarget(nameof(CardComment.AuthorId))]
    [MapperIgnoreTarget(nameof(CardComment.EditedAt))]
    [MapValue(nameof(CardComment.Via), Use = nameof(FromImport))]
    [MapProperty(nameof(BlueprintComment.Author), nameof(CardComment.ByName))]
    [MapProperty(nameof(BlueprintComment.At), nameof(CardComment.CreatedAt))]
    public static partial CardComment ToComment(BlueprintComment comment, long cardId);

    [UserMapping(Default = false)]
    private static bool IsSet(DateTimeOffset? time) => time is not null;
}
