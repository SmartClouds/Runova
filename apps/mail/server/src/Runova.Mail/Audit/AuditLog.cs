using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.ServerCore.Security;

namespace Runova.Mail.Audit;

internal static class AuditResults
{
    public const string Success = "success";
    public const string Denied = "denied";
}

/// <summary>What happened, by whom, to what. Parameters are redacted before they are stored.</summary>
internal sealed record AuditEntry(
    string Action,
    string Result,
    Guid? ActorId = null,
    string? Target = null,
    IReadOnlyDictionary<string, string?>? Parameters = null);

internal sealed record AuditVerification(bool Intact, int Checked, long? BrokenAt);

/// <summary>
/// The append-only, hash-chained audit trail, as in the server core: each event's hash covers its
/// own fields and the hash before it, so an edit, a deletion or a reordering breaks verification
/// from that point on.
/// </summary>
internal sealed class AuditLog(IDbContextFactory<MailDbContext> contexts, TimeProvider time, Redactor redactor)
{
    public const string Genesis = "0000000000000000000000000000000000000000000000000000000000000000";

    public static readonly TimeSpan Keep = TimeSpan.FromDays(365);

    public async Task AppendAsync(AuditEntry entry, CancellationToken cancellationToken = default)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        var last = await db.AuditEvents.AsNoTracking()
            .OrderByDescending(e => e.Id)
            .Select(e => new { e.Id, e.Hash })
            .FirstOrDefaultAsync(cancellationToken);
        var anchor = last is null ? await db.AuditAnchors.AsNoTracking().SingleOrDefaultAsync(cancellationToken) : null;

        var stored = AuditMapper.ToEvent(
            entry,
            (last?.Id ?? anchor?.LastPrunedId ?? 0) + 1,
            time.GetUtcNow().ToUnixTimeMilliseconds(),
            redactor.Serialize(entry.Parameters),
            last?.Hash ?? anchor?.LastPrunedHash ?? Genesis);
        stored.Hash = HashOf(stored);
        db.AuditEvents.Add(stored);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    public async Task<AuditVerification> VerifyAsync(CancellationToken cancellationToken = default)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var anchor = await db.AuditAnchors.AsNoTracking().SingleOrDefaultAsync(cancellationToken);
        var expectedId = (anchor?.LastPrunedId ?? 0) + 1;
        var previous = anchor?.LastPrunedHash ?? Genesis;
        var count = 0;
        await foreach (var stored in db.AuditEvents.AsNoTracking().OrderBy(e => e.Id).AsAsyncEnumerable().WithCancellation(cancellationToken))
        {
            if (stored.Id != expectedId || stored.PrevHash != previous || stored.Hash != HashOf(stored))
            {
                return new AuditVerification(false, count, stored.Id);
            }

            previous = stored.Hash;
            expectedId++;
            count++;
        }

        return new AuditVerification(true, count, null);
    }

    /// <summary>Removes events older than a year and records where the chain continues, so what is left still verifies.</summary>
    public async Task<int> PruneAsync(CancellationToken cancellationToken = default)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        var cutoff = (time.GetUtcNow() - Keep).ToUnixTimeMilliseconds();
        var last = await db.AuditEvents.AsNoTracking()
            .Where(e => e.At < cutoff)
            .OrderByDescending(e => e.Id)
            .FirstOrDefaultAsync(cancellationToken);
        if (last is null)
        {
            return 0;
        }

        var anchor = await db.AuditAnchors.SingleOrDefaultAsync(cancellationToken);
        if (anchor is null)
        {
            anchor = new AuditAnchor { Id = 1 };
            db.AuditAnchors.Add(anchor);
        }

        anchor.LastPrunedId = last.Id;
        anchor.LastPrunedHash = last.Hash;
        await db.SaveChangesAsync(cancellationToken);
        var removed = await db.AuditEvents.Where(e => e.Id <= last.Id).ExecuteDeleteAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return removed;
    }

    /// <summary>SHA-256 over the fields as a JSON array, so no two field values can run together.</summary>
    internal static string HashOf(AuditEvent stored) => Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new[]
    {
        stored.PrevHash,
        stored.Id.ToString(CultureInfo.InvariantCulture),
        stored.At.ToString(CultureInfo.InvariantCulture),
        stored.ActorId?.ToString("D"),
        stored.Action,
        stored.Target,
        stored.Parameters,
        stored.Result,
    })));
}
