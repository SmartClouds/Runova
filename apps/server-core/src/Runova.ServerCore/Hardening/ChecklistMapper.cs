using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.Hardening;

/// <summary>The Security checklist's ignores (T040), between the rows and the app. No row holds a secret.</summary>
[Mapper]
internal static partial class ChecklistMapper
{
    [MapProperty(nameof(ChecklistIgnoreRecord.CreatedAt), nameof(ChecklistIgnoreInfo.CreatedAtUnixMs))]
    public static partial ChecklistIgnoreInfo ToInfo(ChecklistIgnoreRecord row);

    /// <summary>An ignore as asked, with what the request does not hold: who and when. The caller checked the reason.</summary>
    [MapperIgnoreTarget(nameof(ChecklistIgnoreRecord.Id))]
    public static partial ChecklistIgnoreRecord ToRecord(IgnoreChecklistItemRequest request, string createdBy, long createdAt);
}
