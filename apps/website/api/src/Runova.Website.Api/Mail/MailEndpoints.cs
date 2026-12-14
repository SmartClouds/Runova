using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.Dependencies;
using Runova.Website.Api.Http;
using Runova.Website.Api.Identity;
using Runova.Website.Api.Problems;
using Runova.Website.Api.Remote;
using Runova.Website.Core.Accounts;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Mail;

namespace Runova.Website.Api.Mail;

/// <summary>
/// The mail servers of an account, the phones that listen to them, and the events the servers send
/// (E159). Nothing here knows an address or a word of any message.
/// </summary>
internal static partial class MailEndpoints
{
    public const string EventsPath = ApiV1.Prefix + "/mail-events";
    public const string CurrentServerPath = ApiV1.Prefix + "/mail-servers/current";

    public const int MaxServers = 5;
    public const int MaxSubscriptions = 500;

    /// <summary>Of one account at one server: a few phones with a few mailboxes each.</summary>
    public const int MaxSubscriptionsOfAccount = 20;

    public const int MaxEvents = 100;
    public const int RequestsPerMinute = 60;

    public static readonly TimeSpan KeyLifetime = TimeSpan.FromDays(1);

    /// <summary>Mail that arrives this soon after a push waits, and the next push is for all of it.</summary>
    public static readonly TimeSpan Spacing = TimeSpan.FromSeconds(10);

    public static RouteGroupBuilder MapMail(this RouteGroupBuilder api)
    {
        var servers = api.MapGroup("/mail-servers").RequireAuthorization(Policies.Account);
        servers.MapGet("", ListAsync);
        servers.MapPost("", AddAsync);
        servers.MapPatch("/{id:long}", RenameAsync).Accepts<MailServerWrite>("application/merge-patch+json", "application/json");
        servers.MapDelete("/{id:long}", RemoveAsync);
        servers.MapPost("/{id:long}/keys", NewKeyAsync);
        api.MapPost("/mail-server-registrations", RegisterAsync).AllowAnonymous().RequireRateLimiting(AuthRateLimits.Policy);
        api.MapDelete("/mail-servers/current", LeaveAsync).RequireAuthorization(Policies.MailServer);
        api.MapPost("/mail-events", TakeAsync).RequireAuthorization(Policies.MailServer);
        api.MapPost("/mail-subscriptions", SubscribeAsync).RequireAuthorization(Policies.Account).OpenToMailApp();
        api.MapDelete("/mail-subscriptions/{id:guid}", UnsubscribeAsync).RequireAuthorization(Policies.Account).OpenToMailApp();
        return api;
    }

    private static ProblemHttpResult NoServer() => ApiProblems.Of(ProblemTypes.NotFound, "There is no such mail server on this account.");

    private static IQueryable<MailServerRow> Rows(AppDbContext db) =>
        db.MailServers.AsNoTracking().Select(s => new MailServerRow { Server = s, Phones = db.MailSubscriptions.Count(m => m.MailServerId == s.Id) });

    private static async Task<MailServerDto> ReadAsync(AppDbContext db, long id) => MailMapper.ToDto(await Rows(db).SingleAsync(r => r.Server.Id == id));

    private static async Task<Ok<MailServerListDto>> ListAsync(HttpContext http, AppDbContext db)
    {
        var me = CurrentAccount.Id(http);
        var rows = await Rows(db).Where(r => r.Server.UserId == me).OrderBy(r => r.Server.Id).ToListAsync();
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(new MailServerListDto([.. rows.Select(MailMapper.ToDto)], MaxServers));
    }

    private static async Task<Results<Created<MailServerKeyDto>, ValidationProblem, ProblemHttpResult>> AddAsync(
        MailServerWrite request, HttpContext http, AppDbContext db, ActivityLog activity, TimeProvider time)
    {
        if (CleanName(request.Name) is not { } name)
        {
            return BadName();
        }

        var me = CurrentAccount.Id(http);
        var now = time.GetUtcNow();
        await using var transaction = await db.Database.BeginTransactionAsync();
        // Two requests at once would both see room for one more, so the second waits here.
        await db.Database.ExecuteSqlAsync($"""SELECT 1 FROM "AspNetUsers" WHERE "Id" = {me} FOR UPDATE""");
        await db.MailServers.Where(s => s.UserId == me && s.RegisteredAt == null && s.KeyExpiresAt <= now).ExecuteDeleteAsync();
        if (await db.MailServers.CountAsync(s => s.UserId == me) >= MaxServers)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, $"An account can have {MaxServers} mail servers. Remove one first.", new Dictionary<string, object?> { ["limit"] = MaxServers });
        }

        var key = MailServerSecrets.NewKey();
        var server = new MailServer
        {
            UserId = me,
            Name = name,
            PublicId = Guid.NewGuid(),
            KeyHash = MailServerSecrets.Hash(key),
            KeyExpiresAt = now + KeyLifetime,
            CreatedAt = now,
        };
        db.MailServers.Add(server);
        activity.Add(me, ActivityActions.MailServerAdded, new { name });
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Created($"{ApiV1.Prefix}/mail-servers/{server.Id}", new MailServerKeyDto(await ReadAsync(db, server.Id), key));
    }

    private static async Task<Results<Ok<MailServerDto>, ValidationProblem, ProblemHttpResult>> RenameAsync(
        long id, [FromBody] MailServerWrite request, HttpContext http, AppDbContext db)
    {
        if (CleanName(request.Name) is not { } name)
        {
            return BadName();
        }

        var me = CurrentAccount.Id(http);
        return await db.MailServers.Where(s => s.Id == id && s.UserId == me).ExecuteUpdateAsync(s => s.SetProperty(x => x.Name, name)) == 1
            ? TypedResults.Ok(await ReadAsync(db, id))
            : NoServer();
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveAsync(long id, HttpContext http, AppDbContext db, ActivityLog activity)
    {
        var me = CurrentAccount.Id(http);
        if (await db.MailServers.SingleOrDefaultAsync(s => s.Id == id && s.UserId == me) is not { } server)
        {
            return NoServer();
        }

        db.MailServers.Remove(server);
        activity.Add(me, ActivityActions.MailServerRemoved, new { name = server.Name });
        await db.SaveChangesAsync();
        return TypedResults.NoContent();
    }

    /// <summary>For a server that was set up again. What it has now works until the new key is used.</summary>
    private static async Task<Results<Created<MailServerKeyDto>, ProblemHttpResult>> NewKeyAsync(long id, HttpContext http, AppDbContext db, TimeProvider time)
    {
        var me = CurrentAccount.Id(http);
        if (await db.MailServers.SingleOrDefaultAsync(s => s.Id == id && s.UserId == me) is not { } server)
        {
            return NoServer();
        }

        var key = MailServerSecrets.NewKey();
        (server.KeyHash, server.KeyExpiresAt) = (MailServerSecrets.Hash(key), time.GetUtcNow() + KeyLifetime);
        await db.SaveChangesAsync();
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Created((string?)null, new MailServerKeyDto(await ReadAsync(db, id), key));
    }

    /// <summary>The server trades the key its owner gave it for a secret of its own.</summary>
    private static async Task<Results<Created<MailServerRegistrationDto>, ProblemHttpResult>> RegisterAsync(
        MailServerRegistrationRequest request, HttpContext http, AppDbContext db, TimeProvider time)
    {
        http.Response.Headers.CacheControl = HttpCaching.Private;
        var now = time.GetUtcNow();
        var hash = MailServerSecrets.Hash(request.Key?.Trim() ?? "");
        var server = await db.MailServers.AsNoTracking()
            .Where(s => s.KeyHash == hash && s.KeyExpiresAt > now && db.Users.Any(u => u.Id == s.UserId && u.DisabledAt == null))
            .Select(s => new { s.Id, s.PublicId })
            .SingleOrDefaultAsync();
        if (server is not null)
        {
            var secret = MailServerSecrets.NewSecret(server.PublicId);
            var secretHash = MailServerSecrets.Hash(secret);
            // One use, even when two requests race for it.
            var traded = await db.MailServers.Where(s => s.Id == server.Id && s.KeyHash == hash).ExecuteUpdateAsync(s => s
                .SetProperty(x => x.KeyHash, (byte[]?)null)
                .SetProperty(x => x.KeyExpiresAt, (DateTimeOffset?)null)
                .SetProperty(x => x.SecretHash, secretHash)
                .SetProperty(x => x.RegisteredAt, now));
            if (traded == 1)
            {
                return TypedResults.Created((string?)null, new MailServerRegistrationDto(server.PublicId, secret));
            }
        }

        return ApiProblems.Of(ProblemTypes.Unauthorized, "That key was used already, or is older than a day. Make a new one in your Runova account.");
    }

    /// <summary>The server itself says goodbye, when push is turned off on it.</summary>
    private static async Task<NoContent> LeaveAsync(HttpContext http, AppDbContext db)
    {
        var id = MailServerAuthenticationHandler.ServerId(http);
        await db.MailServers.Where(s => s.Id == id).ExecuteDeleteAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<MailSubscriptionDto>, ValidationProblem, ProblemHttpResult>> SubscribeAsync(
        MailSubscriptionRequest request, HttpContext http, AppDbContext db, AccountSessions sessions, TimeProvider time)
    {
        if (AccountSessions.SessionId(http.User) is not { } session
            || (await sessions.FindLiveAsync(session, CurrentAccount.Id(http)))?.Kind != AccountSessionKinds.Mail)
        {
            return ApiProblems.Of(ProblemTypes.Forbidden, "Only the Runova Mail app can listen for mail.");
        }

        if (request.AccountTag is null || !Tag().IsMatch(request.AccountTag))
        {
            return ApiProblems.Invalid("accountTag", "accountTag is 8 to 32 letters, digits, dashes or underscores.");
        }

        if (request.ServerId is not { } serverId)
        {
            return ApiProblems.Invalid("serverId", "Send the id the mail server gave you.");
        }

        await using var transaction = await db.Database.BeginTransactionAsync();
        // Locked, so two phones at once cannot both take the last place.
        var server = await db.Database
            .SqlQuery<long>($"""SELECT "Id" AS "Value" FROM "MailServers" WHERE "PublicId" = {serverId} AND "SecretHash" IS NOT NULL FOR UPDATE""")
            .ToListAsync();
        if (server is not [var id])
        {
            return ApiProblems.Of(ProblemTypes.NotFound, "That mail server is not registered with Runova.");
        }

        var subscription = await db.MailSubscriptions.SingleOrDefaultAsync(s => s.SessionId == session && s.MailServerId == id && s.AccountTag == request.AccountTag);
        if (subscription is null)
        {
            // Or somebody with one mailbox on it could take every place there is.
            var user = CurrentAccount.Id(http);
            if (await db.MailSubscriptions.CountAsync(s => s.MailServerId == id && db.AccountSessions.Any(a => a.Id == s.SessionId && a.UserId == user)) >= MaxSubscriptionsOfAccount)
            {
                return ApiProblems.Of(
                    ProblemTypes.Conflict,
                    $"Your account has {MaxSubscriptionsOfAccount} phones and mailboxes on this mail server already, which is the most there can be. Sign out on a phone you no longer use.",
                    new Dictionary<string, object?> { ["limit"] = MaxSubscriptionsOfAccount });
            }

            if (await db.MailSubscriptions.CountAsync(s => s.MailServerId == id) >= MaxSubscriptions)
            {
                return ApiProblems.Of(
                    ProblemTypes.Conflict, $"This mail server has {MaxSubscriptions} phones already, which is the most there can be.", new Dictionary<string, object?> { ["limit"] = MaxSubscriptions });
            }

            subscription = new MailSubscription { MailServerId = id, SessionId = session, PublicId = Guid.NewGuid(), AccountTag = request.AccountTag, CreatedAt = time.GetUtcNow() };
            db.MailSubscriptions.Add(subscription);
            await db.SaveChangesAsync();
        }

        await transaction.CommitAsync();
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(MailMapper.ToDto(subscription, serverId));
    }

    private static async Task<NoContent> UnsubscribeAsync(Guid id, HttpContext http, AppDbContext db)
    {
        var session = AccountSessions.SessionId(http.User);
        await db.MailSubscriptions.Where(s => s.PublicId == id && s.SessionId == session).ExecuteDeleteAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<MailEventsDto>, ValidationProblem, ProblemHttpResult>> TakeAsync(
        MailEventsRequest request, HttpContext http, AppDbContext db, RemoteRateLimiter limits, MailPushSignal signal, TimeProvider time)
    {
        var server = MailServerAuthenticationHandler.ServerId(http);
        if (!limits.TryAcquire($"mail:{server}", RequestsPerMinute, TimeSpan.FromMinutes(1)))
        {
            return ApiProblems.Of(ProblemTypes.RateLimited, "Too many requests in the last minute. Put more events in each.");
        }

        if (request.Events is not { Count: > 0 and <= MaxEvents } events)
        {
            return ApiProblems.Invalid("events", $"Send 1 to {MaxEvents} events.");
        }

        // Of several for one phone the last one counts.
        var newest = new Dictionary<Guid, string>();
        foreach (var item in events)
        {
            if (item is not { Subscription: { } subscription, Message: { } message } || !MessageId().IsMatch(message))
            {
                return ApiProblems.Invalid("events", "Each event is a subscription and a message: the server's own id of it, up to 40 letters, digits, dashes or underscores.");
            }

            newest[subscription] = message;
        }

        var now = time.GetUtcNow();
        await db.MailServers.Where(s => s.Id == server).ExecuteUpdateAsync(s => s.SetProperty(x => x.LastEventAt, now));
        var asked = newest.Keys.ToList();
        var known = await db.MailSubscriptions.AsNoTracking()
            .Where(s => s.MailServerId == server && asked.Contains(s.PublicId))
            .OrderBy(s => s.Id)
            .Select(s => new { s.Id, s.PublicId, s.PushedAt })
            .ToListAsync();
        foreach (var subscription in known)
        {
            var due = subscription.PushedAt + Spacing is { } later && later > now ? later : now;
            var message = newest[subscription.PublicId];
            // The subscription may end right now, so the statement looks for it once more.
            await db.Database.ExecuteSqlAsync(
                $"""
                INSERT INTO "MailPushes" ("SubscriptionId", "MessageId", "Events", "CreatedAt", "DueAt", "Tries")
                SELECT "Id", {message}, 1, {now}, {due}, 0 FROM "MailSubscriptions" WHERE "Id" = {subscription.Id}
                ON CONFLICT ("SubscriptionId") DO UPDATE SET "MessageId" = {message}, "Events" = "MailPushes"."Events" + 1
                """);
        }

        signal.Set();
        return TypedResults.Ok(new MailEventsDto([.. asked.Except(known.Select(s => s.PublicId))]));
    }

    private static ValidationProblem BadName() => ApiProblems.Invalid("name", "Give the server a name, up to 100 characters.");

    private static string? CleanName(string? name) => name?.Trim() is { Length: > 0 and <= 100 } clean && !clean.Any(char.IsControl) ? clean : null;

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{8,32}\z", RegexOptions.CultureInvariant)]
    private static partial Regex Tag();

    [GeneratedRegex(@"\A[A-Za-z0-9_-]{1,40}\z", RegexOptions.CultureInvariant)]
    private static partial Regex MessageId();
}
