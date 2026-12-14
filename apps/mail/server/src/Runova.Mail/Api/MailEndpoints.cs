using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Microsoft.Net.Http.Headers;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Storage;

namespace Runova.Mail.Api;

/// <summary>
/// The caller's own mailbox. Handlers get it from here and never from the request, so there is no
/// mailbox id for anybody to change.
/// </summary>
internal sealed record OwnMailbox(Guid Id)
{
    public static async ValueTask<OwnMailbox?> BindAsync(HttpContext http)
    {
        if (http.User.Identity?.IsAuthenticated != true)
        {
            return null;
        }

        var userId = http.User.UserId();
        var db = http.RequestServices.GetRequiredService<MailDbContext>();
        return new OwnMailbox(await db.Mailboxes.AsNoTracking().Where(m => m.UserId == userId).Select(m => m.Id).SingleOrDefaultAsync(http.RequestAborted));
    }
}

/// <summary>Everything a mail client reads and changes.</summary>
internal static class MailEndpoints
{
    private const int MaxThreads = 100;
    private const int MaxChanges = 500;

    /// <summary>Shown in place. Anything else is a download, whatever the sender calls it.</summary>
    private static readonly HashSet<string> _pictures = new(StringComparer.Ordinal) { "image/png", "image/jpeg", "image/gif", "image/webp" };

    public static void MapMail(this RouteGroupBuilder api)
    {
        var mail = api.MapGroup("/mail").RequireAuthorization(MailPolicies.SignedIn).WithTags("Mail");
        mail.AddEndpointFilter(async (context, next) =>
            context.Arguments.OfType<OwnMailbox>().FirstOrDefault() is { } own && own.Id == Guid.Empty
                ? Problems.Of(Problems.NotFound, "This account has no mailbox. An admin can give it one.")
                : await next(context));

        mail.MapGet("/", MailboxAsync);
        mail.MapGet("/changes", ChangesAsync);
        mail.MapGet("/threads", ThreadsAsync);
        mail.MapGet("/threads/{id:guid}", ThreadAsync);
        mail.MapGet("/messages/{id:guid}", MessageAsync);
        mail.MapGet("/messages/{id:guid}/raw", RawAsync);
        mail.MapGet("/messages/{id:guid}/attachments/{index:int}", AttachmentAsync);
        mail.MapPost("/actions", ActAsync);

        mail.MapPost("/folders", AddFolderAsync);
        mail.MapPatch("/folders/{id:guid}", RenameFolderAsync);
        mail.MapDelete("/folders/{id:guid}", DeleteFolderAsync);
        mail.MapPost("/folders/{id:guid}/empty", EmptyFolderAsync);
        mail.MapPost("/labels", AddLabelAsync);
        mail.MapPatch("/labels/{id:guid}", ChangeLabelAsync);
        mail.MapDelete("/labels/{id:guid}", DeleteLabelAsync);

        mail.MapGet("/contacts", ContactsAsync);
        mail.MapGet("/senders", SendersAsync);
        mail.MapPost("/senders", SaveSenderAsync);
        mail.MapDelete("/senders/{id:guid}", DeleteSenderAsync);
        mail.MapGet("/rules", RulesAsync);
        mail.MapPost("/rules", AddRuleAsync);
        mail.MapPut("/rules/{id:guid}", ChangeRuleAsync);
        mail.MapDelete("/rules/{id:guid}", DeleteRuleAsync);
        mail.MapSending();
    }

    private static async Task<Ok<MailboxDto>> MailboxAsync(OwnMailbox own, MailReading reading, CancellationToken cancellationToken) =>
        TypedResults.Ok(await reading.MailboxAsync(own.Id, cancellationToken));

    private static async Task<Results<Ok<ChangesDto>, ProblemHttpResult>> ChangesAsync(
        OwnMailbox own, MailChanges changes, CancellationToken cancellationToken, string? since = null, int limit = MaxChanges)
    {
        if (FeedPlace.Parse(since) is not { } place)
        {
            return Problems.Invalid("since", "Send back the next value of the last answer, or 0 to start.");
        }

        return await changes.ReadAsync(own.Id, place, Math.Clamp(limit, 1, MaxChanges), cancellationToken) is { } found
            ? TypedResults.Ok(found)
            : Problems.Of(Problems.ResyncRequired, "Forget what you have and start again from 0.");
    }

    /// <summary>
    /// Lists conversations: a folder's, a label's, or all mail outside spam and trash. <c>view</c> is
    /// <c>unread</c> or <c>starred</c>, and <c>q</c> is a search such as <c>from:kim has:attachment</c>.
    /// </summary>
    private static async Task<Results<Ok<ThreadPageDto>, ProblemHttpResult>> ThreadsAsync(
        OwnMailbox own,
        MailReading reading,
        CancellationToken cancellationToken,
        Guid? folder = null,
        Guid? label = null,
        string? view = null,
        string? q = null,
        string? cursor = null,
        int limit = 50)
    {
        if (view is not (null or "unread" or "starred"))
        {
            return Problems.Invalid("view", "The view is unread or starred.");
        }

        long? before = null;
        if (cursor is not null)
        {
            if (!long.TryParse(cursor, NumberStyles.None, CultureInfo.InvariantCulture, out var seq))
            {
                return Problems.Invalid("cursor", "Send back the next value of the last page.");
            }

            before = seq;
        }

        var filter = new ThreadFilter(folder, label, view == "unread", view == "starred", string.IsNullOrWhiteSpace(q) ? null : SearchQuery.Parse(q));
        return TypedResults.Ok(await reading.ThreadsAsync(own.Id, filter, before, Math.Clamp(limit, 1, MaxThreads), cancellationToken));
    }

    private static async Task<Results<Ok<IReadOnlyList<MessageSummaryDto>>, ProblemHttpResult>> ThreadAsync(
        Guid id, OwnMailbox own, MailReading reading, CancellationToken cancellationToken) =>
        await reading.ThreadAsync(own.Id, id, cancellationToken) is { Count: > 0 } messages ? TypedResults.Ok(messages) : NoMessage();

    /// <summary>Suggests people for what somebody typed so far.</summary>
    private static async Task<Ok<IReadOnlyList<Person>>> ContactsAsync(
        OwnMailbox own, MailReading reading, CancellationToken cancellationToken, string q = "") =>
        TypedResults.Ok(await reading.ContactsAsync(own.Id, q.Length > 100 ? q[..100] : q, cancellationToken));

    private static async Task<Results<Ok<MessageDto>, ProblemHttpResult>> MessageAsync(
        Guid id, OwnMailbox own, MailReading reading, MailFiles files, HtmlReader reader, CancellationToken cancellationToken, bool images = false)
    {
        if (await reading.FindAsync(own.Id, id, cancellationToken) is not { } message)
        {
            return NoMessage();
        }

        await using var stored = await files.OpenAsync(message.BodyObject, cancellationToken);
        var body = stored is null ? null : await JsonSerializer.DeserializeAsync<StoredBody>(stored, cancellationToken: cancellationToken);
        var html = body?.Html is { } raw ? await reader.CleanAsync(raw, images, cancellationToken) : null;
        var summary = (await reading.SummariesAsync([message], cancellationToken))[0];
        var deliveries = message.SendState is null ? [] : await reading.DeliveriesAsync(id, cancellationToken);
        return TypedResults.Ok(MailMapper.ToDto(message, summary, body?.Text, html?.Html, html is { HasRemoteImages: true } && !images, deliveries));
    }

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> RawAsync(
        Guid id, HttpContext http, OwnMailbox own, MailReading reading, MailFiles files, CancellationToken cancellationToken)
    {
        if (await reading.FindAsync(own.Id, id, cancellationToken) is not { RawObject.Length: > 0 } message
            || await files.OpenAsync(message.RawObject, cancellationToken) is not { } raw)
        {
            return NoMessage();
        }

        NeverRun(http);
        return TypedResults.File(raw, "application/octet-stream", MessageReader.SafeFileName($"{message.Subject}.eml", 0));
    }

    /// <summary>One attachment. <c>inline=true</c> shows a picture in place, and only a picture.</summary>
    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> AttachmentAsync(
        Guid id, int index, HttpContext http, OwnMailbox own, MailReading reading, MailFiles files, Drafts drafts, CancellationToken cancellationToken, bool inline = false)
    {
        // A draft's files are on their own until it goes out.
        if (await drafts.OpenFileAsync(own.Id, id, index, cancellationToken) is var (file, stored))
        {
            return Serve(http, stored, file.FileName, file.ContentType, inline);
        }

        if (await reading.FindAsync(own.Id, id, cancellationToken) is not { } message
            || message.Attachments.All(file => file.Index != index)
            || await files.OpenAsync(message.RawObject, cancellationToken) is not { } raw)
        {
            return NoMessage();
        }

        // The reader wants a stream it can go back in, and the stored one is checked as it is read.
        using var content = new MemoryStream();
        await using (raw)
        {
            await raw.CopyToAsync(content, cancellationToken);
        }

        content.Position = 0;
        if (MessageReader.OpenAttachment(content, index) is not { } opened)
        {
            return NoMessage();
        }

        return Serve(http, opened.Content, opened.Attachment.FileName, opened.Attachment.ContentType, inline);
    }

    private static FileStreamHttpResult Serve(HttpContext http, Stream content, string name, string type, bool inline)
    {
        NeverRun(http);
        if (inline && _pictures.Contains(type))
        {
            http.Response.Headers.ContentDisposition = "inline";
            return TypedResults.File(content, type);
        }

        return TypedResults.File(content, "application/octet-stream", name);
    }

    /// <summary>
    /// What a sender made is served from the same address as the app, where a page or an SVG could act
    /// as the person reading it. These keep a browser from treating it as anything but bytes.
    /// </summary>
    private static void NeverRun(HttpContext http)
    {
        http.Response.Headers[HeaderNames.XContentTypeOptions] = "nosniff";
        http.Response.Headers[HeaderNames.ContentSecurityPolicy] = "default-src 'none'; sandbox";
        http.Response.Headers[HeaderNames.CacheControl] = "private, max-age=86400";
    }

    private static async Task<Results<Ok<ActionResultDto>, ProblemHttpResult>> ActAsync(
        ActionRequest request, OwnMailbox own, MailActions actions, CancellationToken cancellationToken) =>
        Ok(await actions.RunAsync(own.Id, request, cancellationToken));

    private static async Task<Results<Created<FolderDto>, ProblemHttpResult>> AddFolderAsync(
        FolderRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Created(await organizing.AddFolderAsync(own.Id, request, cancellationToken));

    private static async Task<Results<Ok<FolderDto>, ProblemHttpResult>> RenameFolderAsync(
        Guid id, RenameFolderRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Ok(await organizing.RenameFolderAsync(own.Id, id, request, cancellationToken));

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteFolderAsync(
        Guid id, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Done(await organizing.DeleteFolderAsync(own.Id, id, cancellationToken));

    private static async Task<Results<Ok<ActionResultDto>, ProblemHttpResult>> EmptyFolderAsync(
        Guid id, OwnMailbox own, MailActions actions, CancellationToken cancellationToken) =>
        Ok(await actions.EmptyAsync(own.Id, id, cancellationToken));

    private static async Task<Results<Created<LabelDto>, ProblemHttpResult>> AddLabelAsync(
        LabelRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Created(await organizing.AddLabelAsync(own.Id, request, cancellationToken));

    private static async Task<Results<Ok<LabelDto>, ProblemHttpResult>> ChangeLabelAsync(
        Guid id, LabelRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Ok(await organizing.ChangeLabelAsync(own.Id, id, request, cancellationToken));

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteLabelAsync(
        Guid id, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Done(await organizing.DeleteLabelAsync(own.Id, id, cancellationToken));

    private static async Task<Ok<IReadOnlyList<SenderDto>>> SendersAsync(OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        TypedResults.Ok(await organizing.SendersAsync(own.Id, cancellationToken));

    private static async Task<Results<Created<SenderDto>, ProblemHttpResult>> SaveSenderAsync(
        SenderRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Created(await organizing.SaveSenderAsync(own.Id, request, cancellationToken));

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteSenderAsync(
        Guid id, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        await organizing.DeleteSenderAsync(own.Id, id, cancellationToken)
            ? TypedResults.NoContent()
            : Problems.Of(Problems.NotFound, "That sender is on neither list.");

    private static async Task<Ok<IReadOnlyList<RuleDto>>> RulesAsync(OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        TypedResults.Ok(await organizing.RulesAsync(own.Id, cancellationToken));

    private static async Task<Results<Created<RuleDto>, ProblemHttpResult>> AddRuleAsync(
        RuleRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Created(await organizing.SaveRuleAsync(own.Id, id: null, request, cancellationToken));

    private static async Task<Results<Ok<RuleDto>, ProblemHttpResult>> ChangeRuleAsync(
        Guid id, RuleRequest request, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        Ok(await organizing.SaveRuleAsync(own.Id, id, request, cancellationToken));

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteRuleAsync(
        Guid id, OwnMailbox own, MailOrganizing organizing, CancellationToken cancellationToken) =>
        await organizing.DeleteRuleAsync(own.Id, id, cancellationToken)
            ? TypedResults.NoContent()
            : Problems.Of(Problems.NotFound, "That rule is not there.");

    private static ProblemHttpResult NoMessage() => Problems.Of(Problems.NotFound, "That message is not in your mailbox.");

    internal static Results<Ok<T>, ProblemHttpResult> Ok<T>(Outcome<T> outcome) =>
        outcome.Problem is { } problem ? problem : TypedResults.Ok(outcome.Value!);

    private static Results<Created<T>, ProblemHttpResult> Created<T>(Outcome<T> outcome) =>
        outcome.Problem is { } problem ? problem : TypedResults.Created((string?)null, outcome.Value!);

    internal static Results<NoContent, ProblemHttpResult> Done(Outcome<bool> outcome) =>
        outcome.Problem is { } problem ? problem : TypedResults.NoContent();
}
