namespace Runova.Website.Core.Boards;

/// <summary>The kinds of thing on a board that can be deleted, as a change names them.</summary>
public static class BoardItemKinds
{
    public const string List = "list";
    public const string Card = "card";
    public const string Label = "label";
    public const string Field = "field";
}

/// <summary>What a board activity entry records. The contract lists them.</summary>
public static class BoardActions
{
    public const string BoardCreated = "board-created";
    public const string BoardUpdated = "board-updated";
    public const string BoardClosed = "board-closed";
    public const string BoardReopened = "board-reopened";
    public const string BoardClaimed = "board-claimed";
    public const string MemberSet = "member-set";
    public const string MemberRemoved = "member-removed";
    public const string ListCreated = "list-created";
    public const string ListUpdated = "list-updated";
    public const string ListMoved = "list-moved";
    public const string ListCopied = "list-copied";
    public const string ListSorted = "list-sorted";
    public const string ListArchived = "list-archived";
    public const string ListRestored = "list-restored";
    public const string ListDeleted = "list-deleted";
    public const string CardsMoved = "cards-moved";
    public const string CardsArchived = "cards-archived";
    public const string CardCreated = "card-created";
    public const string CardUpdated = "card-updated";
    public const string CardMoved = "card-moved";
    public const string CardCopied = "card-copied";
    public const string CardArchived = "card-archived";
    public const string CardRestored = "card-restored";
    public const string CardDeleted = "card-deleted";
    public const string CardCompleted = "card-completed";
    public const string CardReopened = "card-reopened";
    public const string CardDatesChanged = "card-dates-changed";
    public const string CardAssigned = "card-assigned";
    public const string CardUnassigned = "card-unassigned";
    public const string CardLabelled = "card-labelled";
    public const string CardUnlabelled = "card-unlabelled";
    public const string CardRepeated = "card-repeated";
    public const string ChecklistAdded = "checklist-added";
    public const string ChecklistRemoved = "checklist-removed";
    public const string ItemCompleted = "item-completed";
    public const string ItemReopened = "item-reopened";
    public const string CommentAdded = "comment-added";
    public const string CommentDeleted = "comment-deleted";
    public const string FileAdded = "file-added";
    public const string LinkAdded = "link-added";
    public const string AttachmentRemoved = "attachment-removed";
    public const string FieldCreated = "field-created";
    public const string FieldDeleted = "field-deleted";
    public const string FieldSet = "field-set";
    public const string BoardTemplated = "board-templated";
    public const string BoardCopied = "board-copied";
    public const string BoardImported = "board-imported";
    public const string BoardShared = "board-shared";
    public const string BoardUnshared = "board-unshared";
    public const string RuleCreated = "rule-created";
    public const string RuleUpdated = "rule-updated";
    public const string RuleDeleted = "rule-deleted";
    public const string CardRelated = "card-related";
    public const string CardUnrelated = "card-unrelated";
}
