using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;

namespace Runova.Mail.Push;

/// <summary><c>Phones</c> is how many listen. <c>KeysPage</c> is where an owner makes a key.</summary>
internal sealed record PushStatusDto(bool Connected, Guid? ServerId, long? ConnectedAt, long? SentAt, int Phones, string? Problem, string KeysPage);

internal sealed record PushKeyRequest(string? Key);

/// <summary>
/// What a phone needs to listen: the server's id at runovahq.com, null while it is not connected, and
/// the subscription this sign-in has now.
/// </summary>
internal sealed record PhonePushDto(Guid? ServerId, Guid? SubscriptionId);

internal sealed record SubscriptionRequest(Guid? Id);

[Mapper]
internal static partial class PushMapper
{
    [MapperIgnoreSource(nameof(PushServer.Id))]
    [MapValue(nameof(PushStatusDto.Connected), true)]
    [MapperIgnoreSource(nameof(PushServer.Problem))]
    [MapPropertyFromSource(nameof(PushStatusDto.Problem), Use = nameof(Stored))]
    private static partial PushStatusDto Map(PushServer server, int phones, string keysPage);

    /// <param name="server">The connection as it is stored.</param>
    /// <param name="phones">How many listen.</param>
    /// <param name="trouble">What goes wrong right now. What is stored says more.</param>
    /// <param name="keysPage">Where an owner makes a key.</param>
    public static PushStatusDto ToDto(PushServer server, int phones, string? trouble, string keysPage)
    {
        var dto = Map(server, phones, keysPage);
        return dto.Problem is null ? dto with { Problem = trouble } : dto;
    }

    private static string? Stored(PushServer server) => server.Problem;
}

internal static class PushEndpoints
{
    public static void MapPush(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin/push").WithTags("Notifications");
        admin.MapGet("", StatusAsync).RequireAuthorization(MailPolicies.Admin);
        admin.MapPut("", ConnectAsync).RequireAuthorization(MailPolicies.Owner);
        admin.MapDelete("", DisconnectAsync).RequireAuthorization(MailPolicies.Owner);

        var phone = api.MapGroup("/push").RequireAuthorization(MailPolicies.SignedIn).WithTags("Notifications");
        phone.MapGet("", ForPhoneAsync);
        phone.MapPut("/subscription", ListenAsync);
        phone.MapDelete("/subscription", StopAsync);
    }

    private static async Task<PushStatusDto> StatusOfAsync(MailDbContext db, PushConnection runova, PushRunner runner, CancellationToken cancellationToken) =>
        await db.PushServers.AsNoTracking().SingleOrDefaultAsync(cancellationToken) is { } server
            ? PushMapper.ToDto(server, await db.PushSubscriptions.CountAsync(cancellationToken), runner.Trouble, runova.KeysPage)
            : new PushStatusDto(false, null, null, null, 0, null, runova.KeysPage);

    private static async Task<Ok<PushStatusDto>> StatusAsync(MailDbContext db, PushConnection runova, PushRunner runner, CancellationToken cancellationToken) =>
        TypedResults.Ok(await StatusOfAsync(db, runova, runner, cancellationToken));

    private static async Task<Results<Ok<PushStatusDto>, ProblemHttpResult>> ConnectAsync(
        PushKeyRequest request, ClaimsPrincipal user, MailDbContext db, PushConnection runova, PushRunner runner, CancellationToken cancellationToken)
    {
        var result = await runova.ConnectAsync(request.Key, user.UserId(), cancellationToken);
        if (!result.Done)
        {
            return result.IsTheKey ? Problems.Invalid("key", result.Detail!) : Problems.Of(Problems.RunovaFailed, result.Detail!);
        }

        runner.Wake();
        return TypedResults.Ok(await StatusOfAsync(db, runova, runner, cancellationToken));
    }

    private static async Task<Ok<PushStatusDto>> DisconnectAsync(
        ClaimsPrincipal user, MailDbContext db, PushConnection runova, PushRunner runner, CancellationToken cancellationToken)
    {
        await runova.DisconnectAsync(user.UserId(), cancellationToken);
        return TypedResults.Ok(await StatusOfAsync(db, runova, runner, cancellationToken));
    }

    private static async Task<Ok<PhonePushDto>> ForPhoneAsync(ClaimsPrincipal user, MailDbContext db, CancellationToken cancellationToken)
    {
        var session = user.SessionId();
        return TypedResults.Ok(new PhonePushDto(
            await db.PushServers.Select(s => (Guid?)s.ServerId).SingleOrDefaultAsync(cancellationToken),
            await db.PushSubscriptions.Where(p => p.SessionId == session).Select(p => (Guid?)p.SubscriptionId).SingleOrDefaultAsync(cancellationToken)));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> ListenAsync(
        SubscriptionRequest request, ClaimsPrincipal user, MailDbContext db, TimeProvider time, CancellationToken cancellationToken)
    {
        if (request.Id is not { } id || id == Guid.Empty)
        {
            return Problems.Invalid("id", "Send the id of the subscription runovahq.com gave the phone.");
        }

        var session = user.SessionId();
        if (!await db.Sessions.AnyAsync(s => s.Id == session && (s.Client == SessionClients.Android || s.Client == SessionClients.Ios), cancellationToken))
        {
            return Problems.Of(Problems.Forbidden, "Only a phone gets notifications this way.");
        }

        await using var transaction = await db.BeginWriteAsync(cancellationToken);
        if (!await db.PushServers.AnyAsync(cancellationToken))
        {
            return Problems.Of(Problems.Conflict, "This mail server is not connected to Runova, so it has no way to notify a phone.");
        }

        if (await db.PushSubscriptions.SingleOrDefaultAsync(p => p.SessionId == session, cancellationToken) is not { } phone)
        {
            phone = new PushSubscription { SessionId = session, CreatedAt = time.GetUtcNow().ToUnixTimeMilliseconds() };
            db.PushSubscriptions.Add(phone);
        }

        phone.SubscriptionId = id;
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> StopAsync(ClaimsPrincipal user, MailDbContext db, CancellationToken cancellationToken)
    {
        var session = user.SessionId();
        await db.PushSubscriptions.Where(p => p.SessionId == session).ExecuteDeleteAsync(cancellationToken);
        return TypedResults.NoContent();
    }
}
