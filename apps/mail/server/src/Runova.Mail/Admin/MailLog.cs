using Microsoft.EntityFrameworkCore;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;
using Runova.Mail.Delivery;

namespace Runova.Mail.Admin;

/// <summary>Which way a message went.</summary>
internal static class MailDirections
{
    public const string In = "in";
    public const string Out = "out";

    /// <summary>From one person here to another. It never left the server.</summary>
    public const string Local = "local";
}

/// <summary>What became of a message that came. One that goes has a <see cref="RecipientStates"/>, or <see cref="Failed"/>.</summary>
internal static class MailResults
{
    public const string Delivered = RecipientStates.Delivered;

    /// <summary>Delivered, into spam.</summary>
    public const string Spam = "spam";
    public const string NoSuchAddress = "noSuchAddress";
    public const string TooLarge = "tooLarge";

    /// <summary>The mailbox had no room, and the sender tries again.</summary>
    public const string Full = "full";

    /// <summary>It did not go out.</summary>
    public const string Failed = "failed";

    public static readonly string[] Refused = [NoSuchAddress, TooLarge];
    public static readonly string[] NotGone = [RecipientStates.Waiting, Failed];
}

/// <summary>
/// One message for one person, and what became of it. <c>Direction</c> is <c>in</c>, <c>out</c> or
/// <c>local</c>. <c>Result</c> is <c>delivered</c>, <c>spam</c>, <c>noSuchAddress</c>, <c>tooLarge</c>
/// or <c>full</c> for one that came, and <c>waiting</c>, <c>sent</c>, <c>delayed</c>, <c>delivered</c>,
/// <c>bounced</c>, <c>complained</c> or <c>failed</c> for one that goes.
/// </summary>
internal sealed record MailLogDto(long Id, long At, string Direction, string From, string To, long Size, string Result, string? Detail);

/// <summary>Newest first. <c>Next</c> is the <c>before</c> of the next page, or null on the last one.</summary>
internal sealed record MailLogPageDto(IReadOnlyList<MailLogDto> Items, long? Next);

/// <summary>What to look for. Anything left out does not matter.</summary>
internal sealed record MailLogQuery(string? Search = null, Guid? DomainId = null, string? Direction = null, string? Result = null, long? Before = null, int Limit = 50);

[Mapper]
internal static partial class MailLogMapper
{
    public static partial IQueryable<MailLogDto> ToDtos(this IQueryable<MailLogLine> lines);
}

/// <summary>
/// A line for each message and each person it was for. It knows no subject and no content, because
/// whoever runs the server has no business with either.
/// </summary>
internal sealed class MailLog(MailDbContext db, TimeProvider time)
{
    public static readonly TimeSpan Keep = TimeSpan.FromDays(30);

    /// <summary>Somebody who guesses addresses all day long must not fill the disk.</summary>
    public const int MaxLines = 100_000;

    private const int TrimEvery = 1000;
    private const int MaxPage = 200;
    private const int MaxDetail = 500;
    private const int MaxAddress = 320;

    private long Now => time.GetUtcNow().ToUnixTimeMilliseconds();

    /// <summary>Writes down what became of a message that came in. One that waited for room keeps its line.</summary>
    public async Task NoteIncomingAsync(string from, string to, long size, DeliveryResult result, CancellationToken cancellationToken)
    {
        (from, to) = (Clean(from), Clean(to));
        db.ChangeTracker.Clear();
        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        var line = await db.MailLog
            .Where(l => l.To == to && l.From == from && l.Size == size && l.Direction == MailDirections.In && l.Result == MailResults.Full)
            .OrderByDescending(l => l.Id).FirstOrDefaultAsync(cancellationToken);
        if (line is null)
        {
            if (result is DeliveryResult.Duplicate)
            {
                return;
            }

            line = new MailLogLine { At = Now, Direction = MailDirections.In, From = from, FromDomain = DomainOf(from), To = to, ToDomain = DomainOf(to), Size = size };
            db.MailLog.Add(line);
        }

        line.Result = result switch
        {
            DeliveryResult.Spam => MailResults.Spam,
            DeliveryResult.NoSuchAddress => MailResults.NoSuchAddress,
            DeliveryResult.TooLarge => MailResults.TooLarge,
            DeliveryResult.Full => MailResults.Full,
            _ => MailResults.Delivered,
        };
        await db.SaveChangesAsync(cancellationToken);
        if (line.Id % TrimEvery == 0)
        {
            await db.MailLog.Where(l => l.Id <= line.Id - MaxLines).ExecuteDeleteAsync(cancellationToken);
        }

        await transaction.CommitAsync(cancellationToken);
        db.ChangeTracker.Clear();
    }

    /// <summary>Brings the lines of a message somebody here sent up to date. The caller saves them with its own change.</summary>
    public async Task NoteOutgoingAsync(OutgoingMail mail, MailMessage message, CancellationToken cancellationToken)
    {
        if (message.SendState is null or SendStates.Draft or SendStates.Scheduled)
        {
            return;
        }

        var isOut = message.SendState is SendStates.Sent or SendStates.Bounced;
        var from = Clean(message.FromAddress);
        var lines = await db.MailLog.Where(l => l.SendId == mail.SendId).ToDictionaryAsync(l => l.To, cancellationToken);
        foreach (var recipient in mail.Recipients)
        {
            var to = Clean(recipient.Address);
            if (!lines.TryGetValue(to, out var line))
            {
                line = new MailLogLine { At = Now, SendId = mail.SendId, From = from, FromDomain = DomainOf(from), To = to, ToDomain = DomainOf(to) };
                db.MailLog.Add(line);
            }

            var failed = message.SendState == SendStates.Failed && recipient.State == RecipientStates.Waiting;
            line.Direction = isOut && mail.ProviderId is null ? MailDirections.Local : MailDirections.Out;
            line.Size = message.Size;
            line.Result = failed ? MailResults.Failed : recipient.State;
            var detail = recipient.Detail ?? (recipient.State == RecipientStates.Waiting ? message.SendProblem : null);
            line.Detail = detail?.Length > MaxDetail ? detail[..MaxDetail] : detail;
        }
    }

    public async Task<MailLogPageDto> ListAsync(Caller caller, MailLogQuery query, CancellationToken cancellationToken)
    {
        var take = Math.Clamp(query.Limit, 1, MaxPage);
        var lines = db.MailLog.AsNoTracking();
        if (query.DomainId is not null || !caller.HasAll)
        {
            var names = (await db.Domains.AsNoTracking().Where(d => query.DomainId == null || d.Id == query.DomainId).ToListAsync(cancellationToken))
                .Where(d => caller.Runs(d.Id)).Select(d => d.Name).ToList();
            // Anybody can write "from" whom they like, so a message that came belongs to the domain it was for.
            lines = lines.Where(l => (l.Direction != MailDirections.Out && names.Contains(l.ToDomain)) || (l.Direction != MailDirections.In && names.Contains(l.FromDomain)));
        }

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var pattern = LikePattern.Containing(query.Search);
            lines = lines.Where(l => EF.Functions.Like(l.From, pattern, LikePattern.Escape) || EF.Functions.Like(l.To, pattern, LikePattern.Escape));
        }

        var page = await lines
            .Where(l => (query.Direction == null || l.Direction == query.Direction) && (query.Result == null || l.Result == query.Result)
                && (query.Before == null || l.Id < query.Before))
            .OrderByDescending(l => l.Id).Take(take + 1).ToDtos().ToListAsync(cancellationToken);
        return page.Count > take ? new MailLogPageDto(page[..take], page[take - 1].Id) : new MailLogPageDto(page, null);
    }

    /// <summary>Takes out every line that names an address nobody has any more.</summary>
    public async Task ForgetAsync(string localPart, string domain, CancellationToken cancellationToken)
    {
        var address = $"{localPart}@{domain}";
        var tagged = $"{LikePattern.Literal(localPart)}+%@{LikePattern.Literal(domain)}";
        await db.MailLog.Where(l => l.From == address || l.To == address || EF.Functions.Like(l.To, tagged, LikePattern.Escape)).ExecuteDeleteAsync(cancellationToken);
    }

    public async Task PruneAsync(CancellationToken cancellationToken)
    {
        var before = Now - (long)Keep.TotalMilliseconds;
        await db.MailLog.Where(l => l.At < before).ExecuteDeleteAsync(cancellationToken);
    }

    private static string Clean(string address)
    {
        var text = address.Trim().ToLowerInvariant();
        return text.Length > MaxAddress ? text[..MaxAddress] : text;
    }

    private static string DomainOf(string address) => address[(address.LastIndexOf('@') + 1)..];
}
