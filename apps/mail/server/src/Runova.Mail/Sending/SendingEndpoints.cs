using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Runova.Mail.Api;
using Runova.Mail.Http;

namespace Runova.Mail.Sending;

internal static class SendingEndpoints
{
    /// <summary>The web server counts the headers of chunks too, so there is room for those.</summary>
    private const long MaxUploadBytes = Drafts.MaxFileBytes + (1024 * 1024);

    /// <summary>Every character can take six bytes in JSON.</summary>
    private const long MaxDraftBytes = 16 * 1024 * 1024;

    public static IServiceCollection AddSending(this IServiceCollection services)
    {
        services.AddScoped<Identities>();
        services.AddScoped<Drafts>();
        services.AddScoped<Outbox>();
        services.AddSingleton<OutboxRunner>();
        services.AddHostedService(provider => provider.GetRequiredService<OutboxRunner>());
        services.AddScoped<SendingAccounts>();
        services.AddScoped<DomainSending>();
        services.AddSingleton<RoundTripWatch>();
        services.AddScoped<RoundTrip>();
        services.AddHttpClient(SendingAccounts.HttpName, client => client.Timeout = TimeSpan.FromSeconds(60))
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5) });
        return services;
    }

    /// <summary>Writing and sending, under the routes of a person's own mailbox.</summary>
    public static void MapSending(this RouteGroupBuilder mail)
    {
        mail.MapGet("/identities", IdentitiesAsync);
        mail.MapPut("/identities/{addressId:guid}", SaveIdentityAsync);
        mail.MapGet("/drafts/{id:guid}", DraftAsync);
        mail.MapPut("/drafts/{id:guid}", SaveDraftAsync).WithMetadata(new RequestSizeLimitAttribute(MaxDraftBytes));
        mail.MapDelete("/drafts/{id:guid}", DiscardDraftAsync);
        mail.MapPost("/drafts/{id:guid}/files", AddFileAsync).Accepts<Stream>("*/*").WithMetadata(new RequestSizeLimitAttribute(MaxUploadBytes));
        mail.MapPost("/drafts/{id:guid}/files/copy", CopyFilesAsync);
        mail.MapDelete("/drafts/{id:guid}/files/{index:int}", RemoveFileAsync);
        mail.MapPost("/drafts/{id:guid}/send", SendAsync);
        mail.MapPost("/drafts/{id:guid}/cancel", CancelAsync);
    }

    private static async Task<Results<Ok<SendStateDto>, ProblemHttpResult>> SendAsync(
        Guid id, SendRequest request, OwnMailbox own, Outbox outbox, CancellationToken cancellationToken) =>
        MailEndpoints.Ok(await outbox.SendAsync(own.Id, id, request, cancellationToken));

    /// <summary>Takes a message back, while it has not gone out.</summary>
    private static async Task<Results<Ok<SendStateDto>, ProblemHttpResult>> CancelAsync(
        Guid id, OwnMailbox own, Outbox outbox, CancellationToken cancellationToken) =>
        MailEndpoints.Ok(await outbox.CancelAsync(own.Id, id, cancellationToken));

    private static async Task<Ok<IReadOnlyList<IdentityDto>>> IdentitiesAsync(OwnMailbox own, Identities identities, CancellationToken cancellationToken) =>
        TypedResults.Ok<IReadOnlyList<IdentityDto>>([.. (await identities.ListAsync(own.Id, cancellationToken)).Select(SendingMapper.ToDto)]);

    private static async Task<Results<Ok<IdentityDto>, ProblemHttpResult>> SaveIdentityAsync(
        Guid addressId, IdentityRequest request, OwnMailbox own, Identities identities, CancellationToken cancellationToken)
    {
        var saved = await identities.SaveAsync(own.Id, addressId, request, cancellationToken);
        return saved.IsRefused ? saved.Problem : TypedResults.Ok(SendingMapper.ToDto(saved.Value));
    }

    private static async Task<Results<Ok<DraftDto>, ProblemHttpResult>> DraftAsync(
        Guid id, OwnMailbox own, Drafts drafts, CancellationToken cancellationToken) =>
        await drafts.ReadAsync(own.Id, id, cancellationToken) is { } draft ? TypedResults.Ok(draft) : Drafts.NotThere();

    /// <summary>Saves a draft under an id the client made up. The first save makes it.</summary>
    private static async Task<Results<Ok<DraftDto>, ProblemHttpResult>> SaveDraftAsync(
        Guid id, DraftRequest request, OwnMailbox own, Drafts drafts, CancellationToken cancellationToken) =>
        MailEndpoints.Ok(await drafts.SaveAsync(own.Id, id, request, cancellationToken));

    private static async Task<Results<NoContent, ProblemHttpResult>> DiscardDraftAsync(
        Guid id, OwnMailbox own, Drafts drafts, CancellationToken cancellationToken) =>
        MailEndpoints.Done(await drafts.DiscardAsync(own.Id, id, cancellationToken));

    /// <summary>Adds a file: the request's body is the file itself. <c>inline</c> is for a picture in the text.</summary>
    private static async Task<Results<Ok<DraftFileDto>, ProblemHttpResult>> AddFileAsync(
        Guid id, [FromQuery] string name, HttpRequest http, OwnMailbox own, Drafts drafts, CancellationToken cancellationToken, [FromQuery] string? type = null, [FromQuery] bool inline = false) =>
        MailEndpoints.Ok(await drafts.AddFileAsync(own.Id, id, http.Body, name, type, inline, cancellationToken));

    private static async Task<Results<Ok<IReadOnlyList<DraftFileDto>>, ProblemHttpResult>> CopyFilesAsync(
        Guid id, CopyFilesRequest request, OwnMailbox own, Drafts drafts, CancellationToken cancellationToken) =>
        MailEndpoints.Ok(await drafts.CopyFilesAsync(own.Id, id, request.MessageId, cancellationToken));

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveFileAsync(
        Guid id, int index, OwnMailbox own, Drafts drafts, CancellationToken cancellationToken) =>
        MailEndpoints.Done(await drafts.RemoveFileAsync(own.Id, id, index, cancellationToken));
}
