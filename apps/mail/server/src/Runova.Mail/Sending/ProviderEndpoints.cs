using System.Security.Claims;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Api;
using Runova.Mail.Audit;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;

namespace Runova.Mail.Sending;

/// <summary>
/// An account at a sending service. <c>Problem</c> says why it does not send, and <c>HookProblem</c> why
/// nobody hears what became of a message.
/// </summary>
internal sealed record ProviderDto(Guid Id, string Kind, bool IsDefault, long CreatedAt, string? Problem, string? HookProblem);

/// <summary>A service the server can send through, and where a person makes a key for it.</summary>
internal sealed record ProviderKindDto(string Kind, string Name, string KeyPage, string Rights);

internal sealed record ProviderListDto(IReadOnlyList<ProviderDto> Providers, IReadOnlyList<ProviderKindDto> Kinds);

internal sealed record ProviderRequest(string? Kind, string? Key);

/// <summary><c>ProviderId</c> moves the domain to another account. <c>Replace</c> names the conflicts a person said yes to.</summary>
internal sealed record DomainSendingRequest(Guid? ProviderId, IReadOnlyList<string>? Replace);

[Mapper]
internal static partial class ProviderMapper
{
    [MapperIgnoreSource(nameof(MailProvider.HookId))]
    [MapperIgnoreSource(nameof(MailProvider.HookUrl))]
    public static partial ProviderDto ToDto(MailProvider provider);
}

internal static class ProviderEndpoints
{
    /// <summary>SendGrid gathers events up to 768 KB.</summary>
    private const int MaxHookBytes = 1024 * 1024;

    private static readonly IReadOnlyList<ProviderKindDto> _kinds =
    [
        new(ProviderKinds.Resend, "Resend", "https://resend.com/api-keys", "Full access"),
        new(ProviderKinds.SendGrid, "SendGrid", "https://app.sendgrid.com/settings/api_keys", "Full Access"),
        new(ProviderKinds.Brevo, "Brevo", "https://app.brevo.com/settings/keys/api", "An API key, which starts with xkeysib"),
    ];

    public static void MapProviders(this RouteGroupBuilder api)
    {
        var admin = api.MapGroup("/admin").WithTags("Domains");
        admin.MapGet("/providers", ListAsync).RequireAuthorization(MailPolicies.Admin);
        admin.MapPut("/providers", ConnectAsync).RequireAuthorization(MailPolicies.Owner, MailPolicies.StepUp);
        admin.MapPost("/providers/{id:guid}/default", MakeDefaultAsync).RequireAuthorization(MailPolicies.Owner);
        admin.MapDelete("/providers/{id:guid}", RemoveAsync).RequireAuthorization(MailPolicies.Owner, MailPolicies.StepUp);
        admin.MapPost("/domains/{id:guid}/sending", SetSendingAsync).RequireAuthorization(MailPolicies.Admin);
    }

    /// <summary>Where the providers say what became of a message.</summary>
    public static void MapHooks(this IEndpointRouteBuilder app) =>
        app.MapPost(SendingAccounts.HookPath + "/{id:guid}", HearAsync).AllowAnonymous().ExcludeFromDescription();

    private static async Task<Ok<ProviderListDto>> ListAsync(MailDbContext db, CancellationToken cancellationToken)
    {
        var accounts = await db.Providers.AsNoTracking().OrderByDescending(p => p.IsDefault).ThenBy(p => p.CreatedAt).ToListAsync(cancellationToken);
        return TypedResults.Ok(new ProviderListDto([.. accounts.Select(ProviderMapper.ToDto)], _kinds));
    }

    /// <summary>Keeps a key, after trying it. One for a service that is connected takes the old key's place.</summary>
    private static async Task<Results<Ok<ProviderDto>, ProblemHttpResult>> ConnectAsync(
        ProviderRequest request, ClaimsPrincipal user, SendingAccounts accounts, AuditLog audit, CancellationToken cancellationToken)
    {
        var connected = await accounts.ConnectAsync(request.Kind, request.Key, cancellationToken);
        if (connected.IsRefused)
        {
            return connected.Problem;
        }

        await audit.AppendAsync(new AuditEntry("provider.connect", AuditResults.Success, user.UserId(), connected.Value.Kind), cancellationToken);
        return TypedResults.Ok(ProviderMapper.ToDto(connected.Value));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> MakeDefaultAsync(
        Guid id, ClaimsPrincipal user, SendingAccounts accounts, AuditLog audit, CancellationToken cancellationToken)
    {
        if (!await accounts.MakeDefaultAsync(id, cancellationToken))
        {
            return NotThere();
        }

        await audit.AppendAsync(new AuditEntry("provider.default", AuditResults.Success, user.UserId(), id.ToString("D")), cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveAsync(
        Guid id, ClaimsPrincipal user, MailDomains domains, AuditLog audit, CancellationToken cancellationToken, bool onlyHere = false)
    {
        if (await domains.RemoveProviderAsync(id, onlyHere, cancellationToken) is not { } kind)
        {
            return NotThere();
        }

        await audit.AppendAsync(
            new AuditEntry("provider.remove", AuditResults.Success, user.UserId(), kind, new Dictionary<string, string?> { ["onlyHere"] = onlyHere ? "true" : "false" }),
            cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<DomainDto>, ProblemHttpResult>> SetSendingAsync(
        Guid id, DomainSendingRequest request, ClaimsPrincipal user, MailDbContext db, MailDomains domains, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await domains.SetSendingAsync(id, request.ProviderId, request.Replace ?? [], cancellationToken) is not { } set)
        {
            return Problems.Of(Problems.NotFound, "The server does not have this domain.");
        }

        if (set.IsRefused)
        {
            return set.Problem;
        }

        await audit.AppendAsync(new AuditEntry("domain.sending", AuditResults.Success, user.UserId(), set.Value.Name), cancellationToken);
        return TypedResults.Ok(await db.DescribeAsync(set.Value, cancellationToken));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> HearAsync(
        Guid id, HttpContext http, SendingAccounts accounts, Outbox outbox, CancellationToken cancellationToken)
    {
        if (http.Request.ContentLength > MaxHookBytes)
        {
            return Problems.Of(Problems.PayloadTooLarge, "That is more than any provider sends at once.");
        }

        if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            limit.MaxRequestBodySize = MaxHookBytes;
        }

        using var body = new MemoryStream();
        await http.Request.Body.CopyToAsync(body, cancellationToken);
        if (await accounts.ReadEventsAsync(id, http.Request.Headers, body.ToArray(), cancellationToken) is not { } events)
        {
            return Problems.Of(Problems.Unauthorized, "This listens to the server's sending services and to nobody else.");
        }

        await outbox.HearAsync(id, events, cancellationToken);
        return TypedResults.NoContent();
    }

    private static ProblemHttpResult NotThere() => Problems.Of(Problems.NotFound, "The server has no such sending account.");
}
