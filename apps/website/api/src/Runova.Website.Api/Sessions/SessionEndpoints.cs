using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.Identity;
using Runova.Website.Api.Mail;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Accounts;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Identity;

namespace Runova.Website.Api.Sessions;

public sealed record SignInRequest(string? Email, string? Password, string? TwoFactorCode, string? RecoveryCode, string? CaptchaToken = null) : ICaptchaProtected;

public sealed record CsrfTokenDto(string Token);

/// <summary>
/// Sign-in and sign-out for staff and Runova accounts alike, and the antiforgery token the site
/// sends back. An account whose email is not confirmed yet can not sign in.
/// </summary>
internal static class SessionEndpoints
{
    private const string WrongCredentials = "The email or password is not right.";

    public static RouteGroupBuilder MapSessions(this RouteGroupBuilder api)
    {
        api.MapGet("/csrf-tokens/current", GetCsrfToken).AllowAnonymous();
        api.MapPost("/sessions", SignInAsync).AllowAnonymous().WithMetadata(RequiresAntiforgery.Instance).RequireRateLimiting(AuthRateLimits.Policy).RequireCaptcha(CaptchaActions.SignIn);
        api.MapDelete("/sessions/current", SignOutAsync).RequireAuthorization(Policies.Account).OpenToMailApp();
        return api;
    }

    private static Ok<CsrfTokenDto> GetCsrfToken(HttpContext http) => TypedResults.Ok(new CsrfTokenDto(AntiforgeryCheck.IssueToken(http)));

    private static async Task<Results<NoContent, ValidationProblem, ProblemHttpResult>> SignInAsync(
        SignInRequest request,
        UserManager<AppUser> users,
        SignInManager<AppUser> signIn,
        TimeProvider time,
        HttpContext http,
        ActivityLog activity,
        AppDbContext db)
    {
        if (string.IsNullOrWhiteSpace(request.Email))
        {
            return ApiProblems.Invalid("email", "Enter an email.");
        }

        if (string.IsNullOrEmpty(request.Password))
        {
            return ApiProblems.Invalid("password", "Enter a password.");
        }

        var user = await users.FindByEmailAsync(request.Email);
        if (user is null || user.DisabledAt is not null)
        {
            // Hash anyway, so an unknown email takes as long as a wrong password.
            users.PasswordHasher.HashPassword(user ?? new AppUser(), request.Password);
            return ApiProblems.Of(ProblemTypes.Unauthorized, WrongCredentials);
        }

        if (await users.IsLockedOutAsync(user))
        {
            return Locked(user, time);
        }

        // Counts the failure; the fifth locks the account, and that attempt still answers 401.
        var password = await signIn.CheckPasswordSignInAsync(user, request.Password, lockoutOnFailure: true);
        if (!password.Succeeded)
        {
            await activity.SaveNowAsync(user.Id, ActivityActions.SignInFailed, new { reason = "password" });
            return ApiProblems.Of(ProblemTypes.Unauthorized, WrongCredentials);
        }

        // Said only once the password is right, so it tells a stranger nothing.
        if (!user.EmailConfirmed)
        {
            return ApiProblems.Of(ProblemTypes.EmailUnverified, "Confirm your email first: open the link we sent you, or ask for a new one.");
        }

        if (user.TwoFactorEnabled)
        {
            bool? verified = request switch
            {
                { TwoFactorCode: { Length: > 0 } code } =>
                    await users.VerifyTwoFactorTokenAsync(user, users.Options.Tokens.AuthenticatorTokenProvider, code),
                { RecoveryCode: { Length: > 0 } recoveryCode } =>
                    (await users.RedeemTwoFactorRecoveryCodeAsync(user, recoveryCode.Replace(" ", "", StringComparison.Ordinal))).Succeeded,
                _ => null,
            };

            if (verified is null)
            {
                return ApiProblems.Of(ProblemTypes.TwoFactorRequired, "Enter the code from your authenticator app, or a recovery code.");
            }

            if (verified is false)
            {
                await activity.SaveNowAsync(user.Id, ActivityActions.SignInFailed, new { reason = "two-factor" });
                await users.AccessFailedAsync(user);
                return ApiProblems.Of(ProblemTypes.TwoFactorRequired, "The code is not right or was already used.");
            }

            await users.ResetAccessFailedCountAsync(user);
        }

        // Straight to the database: another sign-in of this user at the same moment must not turn this one into a 500.
        await activity.MarkSignedInAsync(user.Id);
        await signIn.SignInAsync(user, isPersistent: true);
        await activity.SaveNowAsync(user.Id, ActivityActions.SignIn, new { method = "password" });

        // The antiforgery token belongs to a user, so the one from before sign-in is replaced.
        http.User = await signIn.CreateUserPrincipalAsync(user);
        AntiforgeryCheck.IssueToken(http);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> SignOutAsync(SignInManager<AppUser> signIn, UserManager<AppUser> users, ActivityLog activity, AppDbContext db, HttpContext http)
    {
        var bearer = AntiforgeryCheck.IsBearer(http.User);
        if (await users.GetUserAsync(http.User) is { } user)
        {
            activity.Add(user.Id, ActivityActions.SignOut);
            await db.SaveChangesAsync();
        }

        // Ends the account session too (AppSignInManager).
        await signIn.SignOutAsync();

        // The antiforgery token belongs to a user, so the signed-in one is replaced by one for
        // nobody. Left as it was, every form a signed-out page sends (register, sign in) answers 400.
        // A bearer caller has no page and no cookies, and may sign out over plain http, where the
        // Secure-only antiforgery cookie cannot be issued at all.
        if (!bearer)
        {
            http.User = new ClaimsPrincipal(new ClaimsIdentity());
            AntiforgeryCheck.IssueToken(http);
        }

        return TypedResults.NoContent();
    }

    internal static ProblemHttpResult Locked(AppUser user, TimeProvider time)
    {
        var left = (user.LockoutEnd ?? time.GetUtcNow()) - time.GetUtcNow();
        var retryAfter = Math.Max(1, (int)Math.Ceiling(left.TotalSeconds));
        return ApiProblems.Of(
            ProblemTypes.AccountLocked,
            "Too many failed sign-ins in a row. Try again after retryAfter seconds.",
            new Dictionary<string, object?> { ["retryAfter"] = retryAfter });
    }
}
