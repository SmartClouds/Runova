using Runova.Website.Api.Problems;
using Runova.Website.Core.Problems;

namespace Runova.Website.Api.Mail;

/// <summary>
/// What the mail app's sign-in reaches (E159): the routes that carry this mark, and no other. A lost
/// phone with the mail app on it then opens nothing of the account's servers, boards or vault.
/// </summary>
internal sealed class MailAppRoute
{
    public static MailAppRoute Instance { get; } = new();
}

internal static class MailAppRoutes
{
    /// <summary>On the principal of a session of kind <c>mail</c>.</summary>
    public const string Claim = "runova:mail-app";

    /// <summary>After authentication, before anything looks at who is asking.</summary>
    public static IApplicationBuilder UseMailAppRoutes(this IApplicationBuilder app) => app.Use(async (http, next) =>
    {
        if (http.User.HasClaim(c => c.Type == Claim) && http.GetEndpoint()?.Metadata.GetMetadata<MailAppRoute>() is null)
        {
            await ApiProblems.WriteAsync(http, ProblemTypes.Forbidden, "The Runova Mail app has no access to this.");
            return;
        }

        await next(http);
    });

    public static TBuilder OpenToMailApp<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder =>
        builder.WithMetadata(MailAppRoute.Instance);
}
