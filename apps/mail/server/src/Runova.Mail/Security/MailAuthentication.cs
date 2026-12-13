using System.Globalization;
using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authorization;
using Microsoft.Extensions.Options;
using Runova.Mail.Data;

namespace Runova.Mail.Security;

/// <summary>
/// The named policies. Every route names one or is on the short list of anonymous ones, and
/// anything left unmarked falls back to <see cref="SignedIn"/>.
/// </summary>
internal static class MailPolicies
{
    /// <summary>Signed in, with nothing left to do first.</summary>
    public const string SignedIn = "signed-in";

    /// <summary>
    /// Signed in, even while a new password is still owed. Only for what somebody needs to get
    /// there: reading who they are, choosing the password, and signing out.
    /// </summary>
    public const string AnySession = "any-session";

    /// <summary>Owners, admins and domain admins. Which domains is checked by what they ask for.</summary>
    public const string DomainAdmin = "domain-admin";

    public const string Admin = "admin";
    public const string Owner = "owner";

    /// <summary>The password or a code was entered within the last ten minutes.</summary>
    public const string StepUp = "step-up";
}

internal sealed class StepUpRequirement : IAuthorizationRequirement;

internal static class MailAuthentication
{
    public const string Scheme = "RunovaMail";

    /// <summary>The __Host- prefix makes the browser refuse it without HTTPS, with a domain, or with a path.</summary>
    public const string Cookie = "__Host-runova-mail";

    private const string SessionClaim = "runova:session";
    private const string StepUpClaim = "runova:step-up-until";
    private const string MustChangeClaim = "runova:must-change-password";

    public static Guid UserId(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(ClaimTypes.NameIdentifier)!);

    public static Guid SessionId(this ClaimsPrincipal user) => Guid.Parse(user.FindFirstValue(SessionClaim)!);

    public static bool OwesNewPassword(this ClaimsPrincipal user) => user.HasClaim(c => c.Type == MustChangeClaim);

    public static IServiceCollection AddMailAuthentication(this IServiceCollection services)
    {
        services.AddSingleton<SessionTokens>();
        services.AddScoped<Sessions>();
        services.AddSingleton<IAuthorizationHandler, StepUpHandler>();
        services.AddAuthentication(Scheme)
            .AddScheme<AuthenticationSchemeOptions, SessionHandler>(Scheme, configureOptions: null);

        var signedIn = Ready().Build();
        services.AddAuthorizationBuilder()
            .SetDefaultPolicy(signedIn)
            .SetFallbackPolicy(signedIn)
            .AddPolicy(MailPolicies.SignedIn, signedIn)
            .AddPolicy(MailPolicies.AnySession, new AuthorizationPolicyBuilder(Scheme).RequireAuthenticatedUser().Build())
            .AddPolicy(MailPolicies.DomainAdmin, Ready().RequireRole(MailRoles.Owner, MailRoles.Admin, MailRoles.DomainAdmin).Build())
            .AddPolicy(MailPolicies.Admin, Ready().RequireRole(MailRoles.Owner, MailRoles.Admin).Build())
            .AddPolicy(MailPolicies.Owner, Ready().RequireRole(MailRoles.Owner).Build())
            .AddPolicy(MailPolicies.StepUp, Ready().AddRequirements(new StepUpRequirement()).Build());
        return services;
    }

    private static AuthorizationPolicyBuilder Ready() =>
        new AuthorizationPolicyBuilder(Scheme)
            .RequireAuthenticatedUser()
            .RequireAssertion(context => !context.User.HasClaim(c => c.Type == MustChangeClaim));

    private static ClaimsPrincipal PrincipalOf(UserSession session, MailUser user)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id.ToString("D")),
            new(ClaimTypes.Role, user.Role),
            new(SessionClaim, session.Id.ToString("D")),
        };
        if (session.StepUpUntil is { } until)
        {
            claims.Add(new Claim(StepUpClaim, until.ToString(CultureInfo.InvariantCulture)));
        }

        if (user.MustChangePassword)
        {
            claims.Add(new Claim(MustChangeClaim, "true"));
        }

        return new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme));
    }

    /// <summary>The claim comes from the session as it was read for this very request, so it is never stale.</summary>
    private sealed class StepUpHandler(TimeProvider time) : AuthorizationHandler<StepUpRequirement>
    {
        protected override Task HandleRequirementAsync(AuthorizationHandlerContext context, StepUpRequirement requirement)
        {
            if (long.TryParse(context.User.FindFirstValue(StepUpClaim), CultureInfo.InvariantCulture, out var until)
                && until > time.GetUtcNow().ToUnixTimeMilliseconds())
            {
                context.Succeed(requirement);
            }

            return Task.CompletedTask;
        }
    }

    /// <summary>
    /// A bearer access token from an app, or the session cookie from a browser. A request with an
    /// Authorization header is never signed in by its cookie, so the two can not be mixed up.
    /// </summary>
    private sealed class SessionHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        SessionTokens tokens,
        Sessions sessions)
        : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
    {
        private const string Bearer = "Bearer ";

        protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            Guid sessionId;
            long? expiresAt = null;
            var header = Request.Headers.Authorization.ToString();
            if (header.Length > 0)
            {
                if (!header.StartsWith(Bearer, StringComparison.Ordinal)
                    || tokens.ReadAccess(header[Bearer.Length..].Trim()) is not { } access)
                {
                    return AuthenticateResult.Fail("The access token is not valid or has run out.");
                }

                (sessionId, expiresAt) = (access.SessionId, access.ExpiresAt);
            }
            else if (Request.Cookies[Cookie] is { Length: > 0 } cookie)
            {
                if (tokens.ReadCookie(cookie) is not { } fromCookie)
                {
                    return AuthenticateResult.Fail("The session cookie is not valid.");
                }

                sessionId = fromCookie;
            }
            else
            {
                return AuthenticateResult.NoResult();
            }

            if (await sessions.FindAsync(sessionId, Context.RequestAborted) is not { } found)
            {
                return AuthenticateResult.Fail("The session has ended.");
            }

            var properties = new AuthenticationProperties
            {
                // The hub closes a connection when this runs out, and the client comes back with whoever
                // it is by then. A cookie says no time of its own, so it gets a token's.
                ExpiresUtc = expiresAt is { } at ? DateTimeOffset.FromUnixTimeMilliseconds(at) : TimeProvider.GetUtcNow() + SessionTokens.AccessLifetime,
            };
            return AuthenticateResult.Success(new AuthenticationTicket(PrincipalOf(found.Session, found.User), properties, Scheme.Name));
        }
    }
}
