using System.Globalization;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Hosting;
using Runova.Mail.Security;

namespace Runova.Mail.Admin;

/// <summary>
/// How much mail one day had, by the UTC date. <c>Spam</c> came too and is not in <c>Received</c>,
/// while <c>Bounced</c> is a part of <c>Sent</c>.
/// </summary>
internal sealed record DayDto(string Day, int Received, int Spam, int Refused, int Sent, int Bounced);

/// <summary>
/// How the server is doing. <c>MailBytes</c> is what everybody's mail takes, <c>FreeBytes</c> what the
/// server's own disk has left, or null when it does not say. <c>Waiting</c> messages are tried again.
/// </summary>
internal sealed record StatusDto(
    string Version,
    long StartedAt,
    int People,
    int Domains,
    int Addresses,
    long DatabaseBytes,
    long MailBytes,
    long? FreeBytes,
    int Waiting,
    IReadOnlyList<DayDto> Days);

/// <summary>When this server started.</summary>
internal sealed class ServerStart(TimeProvider time)
{
    public DateTimeOffset At { get; } = time.GetUtcNow();
}

/// <summary>What is going on at the server: numbers, what became of each message, and what went wrong.</summary>
internal static class StatusEndpoints
{
    private const int ShownDays = 30;
    private const long DayLength = 24 * 60 * 60 * 1000;

    public static void MapStatus(this RouteGroupBuilder api)
    {
        // It remembers when it was made, so it can not wait for the first one to ask.
        ((IEndpointRouteBuilder)api).ServiceProvider.GetRequiredService<ServerStart>();
        var admin = api.MapGroup("/admin").WithTags("Status");
        admin.MapGet("/status", ShowAsync).RequireAuthorization(MailPolicies.Admin);
        admin.MapGet("/warnings", Warnings).RequireAuthorization(MailPolicies.Owner);
        admin.MapGet("/log", LogAsync).RequireAuthorization(MailPolicies.DomainAdmin);
    }

    private static Ok<IReadOnlyList<WarningDto>> Warnings(WarningLog log) => TypedResults.Ok(log.Newest());

    private static async Task<Ok<MailLogPageDto>> LogAsync(
        Caller caller, MailLog log, [AsParameters] MailLogQuery query, CancellationToken cancellationToken) =>
        TypedResults.Ok(await log.ListAsync(caller, query, cancellationToken));

    private static async Task<Ok<StatusDto>> ShowAsync(MailDbContext db, MailPaths paths, ServerStart start, TimeProvider time, CancellationToken cancellationToken) =>
        TypedResults.Ok(new StatusDto(
            MailApplication.Version,
            start.At.ToUnixTimeMilliseconds(),
            await db.Users.CountAsync(cancellationToken),
            await db.Domains.CountAsync(cancellationToken),
            await db.Addresses.CountAsync(cancellationToken),
            SizeOf(paths.Database) + SizeOf(paths.Database + "-wal"),
            await db.Mailboxes.SumAsync(m => m.UsedBytes, cancellationToken),
            FreeIn(paths.DataDirectory),
            await db.Outgoing.CountAsync(o => o.DueAt != null && o.FirstTriedAt != null, cancellationToken),
            await DaysAsync(db, time.GetUtcNow().ToUnixTimeMilliseconds() / DayLength, cancellationToken)));

    private static async Task<IReadOnlyList<DayDto>> DaysAsync(MailDbContext db, long today, CancellationToken cancellationToken)
    {
        var first = today - ShownDays + 1;
        var from = first * DayLength;
        var counts = await db.MailLog.AsNoTracking()
            .Where(l => l.At >= from)
            .GroupBy(l => new { Day = l.At / DayLength, l.Direction, l.Result })
            .Select(g => new { g.Key.Day, g.Key.Direction, g.Key.Result, Count = g.Count() })
            .ToListAsync(cancellationToken);
        return
        [
            .. Enumerable.Range(0, ShownDays).Select(i =>
            {
                var of = counts.Where(c => c.Day == first + i).ToList();
                var came = of.Where(c => c.Direction == MailDirections.In).ToList();
                var went = of.Where(c => c.Direction != MailDirections.In && !MailResults.NotGone.Contains(c.Result)).ToList();
                return new DayDto(
                    DateTimeOffset.FromUnixTimeMilliseconds((first + i) * DayLength).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
                    came.Where(c => c.Result == MailResults.Delivered).Sum(c => c.Count),
                    came.Where(c => c.Result == MailResults.Spam).Sum(c => c.Count),
                    came.Where(c => MailResults.Refused.Contains(c.Result)).Sum(c => c.Count),
                    went.Sum(c => c.Count),
                    went.Where(c => c.Result == RecipientStates.Bounced).Sum(c => c.Count));
            }),
        ];
    }

    private static long SizeOf(string path) => File.Exists(path) ? new FileInfo(path).Length : 0;

    private static long? FreeIn(string directory)
    {
        try
        {
            return new DriveInfo(directory).AvailableFreeSpace;
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
        {
            return null;
        }
    }
}
