using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;
using Runova.Mail.Security;

namespace Runova.Mail.Audit;

/// <summary>One thing somebody did. <c>Parameters</c> is a JSON object with every secret masked.</summary>
internal sealed record AuditEventDto(long Id, long At, string? Actor, string Action, string? Target, string? Parameters, string Result);

/// <summary><c>Next</c> is the <c>before</c> of the next page, or null on the last one.</summary>
internal sealed record AuditPageDto(IReadOnlyList<AuditEventDto> Items, long? Next);

[Mapper]
internal static partial class AuditMapper
{
    /// <summary>An event as an admin reads it, with the person's address as it is now. The hashes stay here.</summary>
    public static partial AuditEventDto ToDto(AuditEvent auditEvent, string? actor);

    /// <summary>
    /// An entry as the next link of the chain. The caller picks its id, time and previous hash, passes
    /// the parameters already redacted, and fills in the hash once the row is complete.
    /// </summary>
    [MapperIgnoreSource(nameof(AuditEntry.Parameters))]
    [MapValue(nameof(AuditEvent.Hash), "")]
    public static partial AuditEvent ToEvent(AuditEntry entry, long id, long at, string? parameters, string prevHash);
}

internal static class AuditEndpoints
{
    private const int MaxPage = 100;

    public static void MapAudit(this RouteGroupBuilder api) =>
        api.MapGet("/audit", ListAsync).RequireAuthorization(MailPolicies.Admin).WithTags("Audit");

    private static async Task<Ok<AuditPageDto>> ListAsync(MailDbContext db, CancellationToken cancellationToken, long? before = null, int limit = 50)
    {
        var take = Math.Clamp(limit, 1, MaxPage);
        var rows = await (
            from e in db.AuditEvents.AsNoTracking()
            where before == null || e.Id < before
            orderby e.Id descending
            join u in db.Users.AsNoTracking() on e.ActorId equals u.Id into actors
            from actor in actors.DefaultIfEmpty()
            select new { Event = e, Actor = actor == null ? null : actor.Email }).Take(take + 1).ToListAsync(cancellationToken);
        var page = rows.Take(take).Select(row => AuditMapper.ToDto(row.Event, row.Actor)).ToList();
        return TypedResults.Ok(new AuditPageDto(page, rows.Count > take ? page[^1].Id : null));
    }
}
