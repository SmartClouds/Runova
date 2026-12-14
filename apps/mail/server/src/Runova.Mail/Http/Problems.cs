using System.Diagnostics;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Http.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.Extensions.Options;
using Runova.Mail.Cloudflare;
using Runova.Mail.Sending;

namespace Runova.Mail.Http;

/// <summary>A kind of error a client can act on: its slug, status and title.</summary>
internal sealed record ProblemType(string Slug, int Status, string Title)
{
    public string Uri => Problems.BaseUri + Slug;
}

/// <summary>Every error answers RFC 9457 problem details with one of these types, as the website's API does.</summary>
internal static class Problems
{
    public const string BaseUri = "https://runovahq.com/problems/";

    public static readonly ProblemType ValidationFailed = new("validation-failed", 400, "The request is not valid.");
    public static readonly ProblemType Unauthorized = new("unauthorized", 401, "Sign-in is required.");
    public static readonly ProblemType InvalidCredentials = new("invalid-credentials", 401, "The email address, password or code is not right.");
    public static readonly ProblemType TwoFactorRequired = new("two-factor-required", 401, "A two-factor code is required.");
    public static readonly ProblemType Forbidden = new("forbidden", 403, "This is not allowed for you.");
    public static readonly ProblemType StepUpRequired = new("step-up-required", 403, "Enter your password again to do this.");
    public static readonly ProblemType PasswordChangeRequired = new("password-change-required", 403, "Choose a new password first.");
    public static readonly ProblemType CrossSite = new("cross-site", 403, "The request came from another site.");
    public static readonly ProblemType NotFound = new("not-found", 404, "Nothing was found here.");
    public static readonly ProblemType Conflict = new("conflict", 409, "The request conflicts with what is stored.");

    /// <summary>The answer lists what is there in <c>conflicts</c>. The same request with their kinds in <c>replace</c> goes on.</summary>
    public static readonly ProblemType InUse = new("in-use", 409, "Something is there already.");

    /// <summary>The message is out, or about to be, so it cannot be changed.</summary>
    public static readonly ProblemType AlreadySent = new("already-sent", 409, "The message is on its way already.");

    /// <summary>Nothing sends for the domain yet. An admin has to set that up.</summary>
    public static readonly ProblemType SendingNotSetUp = new("sending-not-set-up", 409, "Sending is not set up.");
    public static readonly ProblemType AddressRequired = new("address-required", 409, "The mail server has no address yet.");
    public static readonly ProblemType CloudflareNotConnected = new("cloudflare-not-connected", 409, "Cloudflare is not connected.");

    /// <summary>Not a 502: Cloudflare's own edge would put its error page in place of the answer.</summary>
    public static readonly ProblemType CloudflareFailed = new("cloudflare-failed", 424, "Cloudflare did not do it.");

    /// <summary>The sending service did not do it, or cannot be reached.</summary>
    public static readonly ProblemType ProviderFailed = new("provider-failed", 424, "The sending service did not do it.");

    /// <summary>runovahq.com did not do it, or cannot be reached.</summary>
    public static readonly ProblemType RunovaFailed = new("runova-failed", 424, "Runova did not do it.");
    public static readonly ProblemType ResyncRequired = new("resync-required", 410, "Start over and read everything again.");
    public static readonly ProblemType PayloadTooLarge = new("payload-too-large", 413, "The request body is too large.");
    public static readonly ProblemType SignInBlocked = new("sign-in-blocked", 423, "Too many wrong tries.");
    public static readonly ProblemType RateLimited = new("rate-limited", 429, "Too many requests.");
    public static readonly ProblemType Internal = new("internal", 500, "Something went wrong on the server.");
    public static readonly ProblemType Unavailable = new("unavailable", 503, "The service is not available right now.");

    public static readonly ProblemType MailboxFull = new("mailbox-full", 507, "The mailbox has no room left.");

    // The first type of each status is its general one.
    private static readonly Dictionary<int, ProblemType> _byStatus = new ProblemType[]
    {
        ValidationFailed, Unauthorized, Forbidden, NotFound, Conflict, ResyncRequired, PayloadTooLarge, SignInBlocked, RateLimited, Internal, Unavailable, MailboxFull,
    }.ToDictionary(type => type.Status);

    public static ProblemType? ForStatus(int status) => _byStatus.GetValueOrDefault(status);

    public static ProblemHttpResult Of(ProblemType type, string detail, IDictionary<string, object?>? extensions = null) =>
        TypedResults.Problem(detail, statusCode: type.Status, title: type.Title, type: type.Uri, extensions: extensions);

    /// <summary>A 400 for one request field, named by its JSON path.</summary>
    public static ProblemHttpResult Invalid(string field, params string[] messages) =>
        Of(ValidationFailed, messages[0], new Dictionary<string, object?>
        {
            ["errors"] = new Dictionary<string, string[]> { [field] = messages },
        });

    /// <summary>What Identity refused about a password or a person, under the field it belongs to.</summary>
    public static ProblemHttpResult Invalid(string field, IdentityResult result) =>
        Invalid(field, [.. result.Errors.Select(error => error.Description)]);

    /// <summary>Writes a problem from middleware that answers before any endpoint runs.</summary>
    public static ValueTask WriteAsync(HttpContext http, ProblemType type, string detail)
    {
        http.Response.StatusCode = type.Status;
        return http.RequestServices.GetRequiredService<IProblemDetailsService>().WriteAsync(new ProblemDetailsContext
        {
            HttpContext = http,
            ProblemDetails = { Type = type.Uri, Title = type.Title, Status = type.Status, Detail = detail },
        });
    }
}

/// <summary>The mail files or Cloudflare being away is not a fault in the server, and trying again later helps.</summary>
internal sealed class UnavailableHandler : Microsoft.AspNetCore.Diagnostics.IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        if (exception is CloudflareException cloudflare)
        {
            await Problems.WriteAsync(
                httpContext, cloudflare.Fault is CloudflareFault.NotConnected ? Problems.CloudflareNotConnected : Problems.CloudflareFailed, cloudflare.Message);
            return true;
        }

        if (exception is ProviderException provider)
        {
            await Problems.WriteAsync(httpContext, Problems.ProviderFailed, provider.Message);
            return true;
        }

        if (exception is not Storage.ObjectStoreUnavailableException)
        {
            return false;
        }

        await Problems.WriteAsync(httpContext, Problems.Unavailable, "The mail files cannot be reached right now. Try again in a moment.");
        return true;
    }
}

/// <summary>
/// Writes every error as <c>application/problem+json</c>, whatever the request's Accept header says
/// (the built-in writer gives up on <c>text/html</c>). Registered first, so it always wins.
/// </summary>
internal sealed class ProblemWriter(IOptions<JsonOptions> json) : IProblemDetailsWriter
{
    // TypedResults.Problem fills in links to RFC 9110. Those count as no type at all.
    private const string FrameworkTypePrefix = "https://tools.ietf.org/";

    public bool CanWrite(ProblemDetailsContext context) => true;

    public ValueTask WriteAsync(ProblemDetailsContext context)
    {
        var http = context.HttpContext;
        var problem = context.ProblemDetails;
        var status = problem.Status ??= http.Response.StatusCode;
        http.Response.StatusCode = status;
        if (problem.Type is null || problem.Type.StartsWith(FrameworkTypePrefix, StringComparison.Ordinal))
        {
            var type = Problems.ForStatus(status);
            problem.Type = type?.Uri ?? "about:blank";
            problem.Title = type?.Title ?? problem.Title;
        }

        problem.Title ??= ReasonPhrases.GetReasonPhrase(status);
        problem.Extensions.TryAdd("traceId", Activity.Current?.Id ?? http.TraceIdentifier);
        return new ValueTask(http.Response.WriteAsJsonAsync(
            problem, json.Value.SerializerOptions.GetTypeInfo(problem.GetType()), "application/problem+json", http.RequestAborted));
    }
}
