using Microsoft.EntityFrameworkCore;

namespace Runova.ServerCore.Data;

/// <summary>
/// A Security checklist item, or one container of a container item, that an Admin chose to
/// ignore, with why (T040). The item is shown faded and left out of the score; a container item is
/// ignored a container at a time, so a new risky container still shows.
/// </summary>
internal sealed class ChecklistIgnoreRecord
{
    public long Id { get; set; }

    public required string ItemId { get; set; }

    /// <summary>Empty for the whole item, else the container's project/service or name.</summary>
    public required string Subject { get; set; }

    public required string Reason { get; set; }

    public required string CreatedBy { get; set; }

    public long CreatedAt { get; set; }
}

internal static class ChecklistModel
{
    public const int MaxReason = 200;

    public const int MaxItemId = 64;

    /// <summary>A compose project (63) and service (63) with the slash, or a container name (128).</summary>
    public const int MaxSubject = 200;

    public static void Configure(ModelBuilder builder) =>
        builder.Entity<ChecklistIgnoreRecord>(ignore =>
        {
            ignore.HasKey(i => i.Id);
            ignore.Property(i => i.ItemId).HasMaxLength(MaxItemId);
            ignore.Property(i => i.Subject).HasMaxLength(MaxSubject);
            ignore.Property(i => i.Reason).HasMaxLength(MaxReason);
            ignore.Property(i => i.CreatedBy).HasMaxLength(256);
            ignore.HasIndex(i => new { i.ItemId, i.Subject }).IsUnique();
        });
}
