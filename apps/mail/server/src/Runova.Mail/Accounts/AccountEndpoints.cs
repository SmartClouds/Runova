using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;
using SignInResult = Runova.Mail.Security.SignInResult;

namespace Runova.Mail.Accounts;

/// <summary>Signing in and out, and what people change about their own account.</summary>
internal static class AccountEndpoints
{
    public const int MaxNameLength = 200;

    private const int RecoveryCodeCount = 10;

    public static void MapAccounts(this RouteGroupBuilder api)
    {
        var auth = api.MapGroup("/auth").WithTags("Sign-in");
        auth.MapPost("/sign-in", SignInAsync).AllowAnonymous().RequireRateLimiting(RateLimits.Auth);
        auth.MapPost("/tokens", TokensAsync).AllowAnonymous().RequireRateLimiting(RateLimits.Auth);
        auth.MapPost("/refresh", RefreshAsync).AllowAnonymous().RequireRateLimiting(RateLimits.Auth);
        auth.MapPost("/step-up", StepUpAsync).RequireAuthorization(MailPolicies.SignedIn).RequireRateLimiting(RateLimits.Auth);
        auth.MapPost("/sign-out", SignOutAsync).RequireAuthorization(MailPolicies.AnySession);

        var me = api.MapGroup("/me").WithTags("Account");
        me.MapGet("/", MeAsync).RequireAuthorization(MailPolicies.AnySession);
        me.MapPatch("/", UpdateAsync).RequireAuthorization(MailPolicies.SignedIn);
        me.MapPut("/password", ChangePasswordAsync).RequireAuthorization(MailPolicies.AnySession).RequireRateLimiting(RateLimits.Auth);
        me.MapGet("/sessions", SessionsAsync).RequireAuthorization(MailPolicies.SignedIn);
        me.MapDelete("/sessions", EndOtherSessionsAsync).RequireAuthorization(MailPolicies.SignedIn);
        me.MapDelete("/sessions/{id:guid}", EndSessionAsync).RequireAuthorization(MailPolicies.SignedIn);
        me.MapPost("/two-factor", StartTwoFactorAsync).RequireAuthorization(MailPolicies.StepUp);
        me.MapPut("/two-factor", ConfirmTwoFactorAsync).RequireAuthorization(MailPolicies.StepUp);
        me.MapDelete("/two-factor", TurnOffTwoFactorAsync).RequireAuthorization(MailPolicies.StepUp);
    }

    /// <summary>A name with no control characters, cut to fit, or the first half of the address without one.</summary>
    public static string CleanName(string? name, string email)
    {
        var clean = new string([.. (name ?? string.Empty).Where(c => !char.IsControl(c))]).Trim();
        return clean.Length == 0 ? email.Split('@')[0] : clean[..Math.Min(clean.Length, MaxNameLength)];
    }

    private static async Task<Results<Ok<AccountDto>, ProblemHttpResult>> SignInAsync(
        SignInRequest request, HttpContext http, SignIn signIn, Sessions sessions, SessionTokens tokens, AuditLog audit, CancellationToken cancellationToken)
    {
        var result = await signIn.CheckAsync(request.Email, request.Password, request.Code, request.RecoveryCode, http.Caller());
        if (result.User is not { } user)
        {
            return await RefusedAsync(result, request.Email, audit, cancellationToken);
        }

        var (session, _) = await sessions.StartAsync(user, SessionClients.Web, BrowserName(http.Request.Headers.UserAgent.ToString()), request.Remember, cancellationToken);
        http.Response.Cookies.Append(MailAuthentication.Cookie, tokens.IssueCookie(session.Id), CookieOptions(request.Remember ? Sessions.LongIdle : null));
        await audit.AppendAsync(new AuditEntry("auth.signIn", AuditResults.Success, user.Id, session.Name), cancellationToken);
        return TypedResults.Ok(AccountMapper.ToDto(user));
    }

    private static async Task<Results<Ok<TokensDto>, ProblemHttpResult>> TokensAsync(
        TokenRequest request, HttpContext http, SignIn signIn, Sessions sessions, SessionTokens tokens, AuditLog audit, CancellationToken cancellationToken)
    {
        if (!SessionClients.Apps.Contains(request.Client))
        {
            return Problems.Invalid("client", "The client is android, ios or desktop.");
        }

        var result = await signIn.CheckAsync(request.Email, request.Password, request.Code, request.RecoveryCode, http.Caller());
        if (result.User is not { } user)
        {
            return await RefusedAsync(result, request.Email, audit, cancellationToken);
        }

        var (session, refresh) = await sessions.StartAsync(user, request.Client!, request.DeviceName, remember: true, cancellationToken);
        await audit.AppendAsync(new AuditEntry("auth.signIn", AuditResults.Success, user.Id, session.Name), cancellationToken);
        var (access, expiresAt) = tokens.IssueAccess(session.Id);
        return TypedResults.Ok(new TokensDto(access, expiresAt, refresh!, AccountMapper.ToDto(user)));
    }

    private static async Task<Results<Ok<TokensDto>, ProblemHttpResult>> RefreshAsync(
        RefreshRequest request, Sessions sessions, SessionTokens tokens, CancellationToken cancellationToken)
    {
        if (await sessions.RefreshAsync(request.RefreshToken, cancellationToken) is not { } refreshed)
        {
            return Problems.Of(Problems.Unauthorized, "This sign-in has ended. Sign in again.");
        }

        var (access, expiresAt) = tokens.IssueAccess(refreshed.Session.Id);
        return TypedResults.Ok(new TokensDto(access, expiresAt, refreshed.RefreshToken, AccountMapper.ToDto(refreshed.User)));
    }

    /// <summary>The password again, with the code when two-factor is on. Good for ten minutes on this session.</summary>
    private static async Task<Results<NoContent, ProblemHttpResult>> StepUpAsync(
        StepUpRequest request, HttpContext http, SignIn signIn, Sessions sessions, UserManager<MailUser> users, CancellationToken cancellationToken)
    {
        var user = await CurrentAsync(users, http.User);
        var result = await signIn.CheckAsync(user.Email, request.Password, request.Code, request.RecoveryCode, http.Caller());
        if (result.State is not SignInState.Ok)
        {
            return Refused(result);
        }

        await sessions.StepUpAsync(http.User.SessionId(), cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<NoContent> SignOutAsync(HttpContext http, Sessions sessions, CancellationToken cancellationToken)
    {
        await sessions.EndAsync(http.User.UserId(), only: http.User.SessionId(), except: null, cancellationToken);
        http.Response.Cookies.Delete(MailAuthentication.Cookie, CookieOptions(null));
        return TypedResults.NoContent();
    }

    private static async Task<Ok<AccountDto>> MeAsync(ClaimsPrincipal caller, UserManager<MailUser> users) =>
        TypedResults.Ok(AccountMapper.ToDto(await CurrentAsync(users, caller)));

    private static async Task<Ok<AccountDto>> UpdateAsync(UpdateAccountRequest request, ClaimsPrincipal caller, UserManager<MailUser> users)
    {
        var user = await CurrentAsync(users, caller);
        user.DisplayName = CleanName(request.DisplayName, user.Email!);
        await users.UpdateAsync(user);
        return TypedResults.Ok(AccountMapper.ToDto(user));
    }

    /// <summary>A new password ends every other session, so whoever knew the old one is out.</summary>
    private static async Task<Results<Ok<AccountDto>, ProblemHttpResult>> ChangePasswordAsync(
        ChangePasswordRequest request, HttpContext http, UserManager<MailUser> users, SignInThrottle throttle, Sessions sessions, AuditLog audit, CancellationToken cancellationToken)
    {
        var user = await CurrentAsync(users, http.User);
        if (throttle.BlockedUntil(user.Email!, http.Caller()) is { } until)
        {
            return Refused(new SignInResult(SignInState.Blocked, BlockedUntil: until));
        }

        if (!await users.CheckPasswordAsync(user, request.CurrentPassword ?? string.Empty))
        {
            throttle.Failed(user.Email!, http.Caller());
            return Problems.Invalid("currentPassword", "That is not your current password.");
        }

        if (request.NewPassword == request.CurrentPassword)
        {
            return Problems.Invalid("newPassword", "Choose a password you are not using now.");
        }

        user.MustChangePassword = false;
        var changed = await users.ChangePasswordAsync(user, request.CurrentPassword!, request.NewPassword ?? string.Empty);
        if (!changed.Succeeded)
        {
            return Problems.Invalid("newPassword", changed);
        }

        await sessions.EndAsync(user.Id, only: null, except: http.User.SessionId(), cancellationToken);
        await audit.AppendAsync(new AuditEntry("account.changePassword", AuditResults.Success, user.Id, user.Email), cancellationToken);
        return TypedResults.Ok(AccountMapper.ToDto(user));
    }

    private static async Task<Ok<IReadOnlyList<SessionDto>>> SessionsAsync(ClaimsPrincipal caller, Sessions sessions, CancellationToken cancellationToken)
    {
        var list = await sessions.ListAsync(caller.UserId(), cancellationToken);
        return TypedResults.Ok<IReadOnlyList<SessionDto>>([.. list.Select(s => AccountMapper.ToDto(s, s.Id == caller.SessionId()))]);
    }

    private static async Task<NoContent> EndOtherSessionsAsync(ClaimsPrincipal caller, Sessions sessions, CancellationToken cancellationToken)
    {
        await sessions.EndAsync(caller.UserId(), only: null, except: caller.SessionId(), cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> EndSessionAsync(Guid id, ClaimsPrincipal caller, Sessions sessions, CancellationToken cancellationToken) =>
        await sessions.EndAsync(caller.UserId(), only: id, except: null, cancellationToken) == 1
            ? TypedResults.NoContent()
            : Problems.Of(Problems.NotFound, "That session has already ended.");

    private static async Task<Results<Ok<TwoFactorSetupDto>, ProblemHttpResult>> StartTwoFactorAsync(ClaimsPrincipal caller, UserManager<MailUser> users)
    {
        var user = await CurrentAsync(users, caller);
        if (user.TwoFactorEnabled)
        {
            return Problems.Of(Problems.Conflict, "Two-factor is already on. Turn it off first to use another app.");
        }

        await users.ResetAuthenticatorKeyAsync(user);
        var key = (await users.GetAuthenticatorKeyAsync(user))!;
        var label = Uri.EscapeDataString($"Runova Mail:{user.Email}");
        return TypedResults.Ok(new TwoFactorSetupDto(key, $"otpauth://totp/{label}?secret={key}&issuer=Runova%20Mail&digits=6&period=30"));
    }

    private static async Task<Results<Ok<RecoveryCodesDto>, ProblemHttpResult>> ConfirmTwoFactorAsync(
        ConfirmTwoFactorRequest request, ClaimsPrincipal caller, UserManager<MailUser> users, AuditLog audit, CancellationToken cancellationToken)
    {
        var user = await CurrentAsync(users, caller);
        if (user.TwoFactorEnabled)
        {
            return Problems.Of(Problems.Conflict, "Two-factor is already on.");
        }

        var code = (request.Code ?? string.Empty).Replace(" ", string.Empty, StringComparison.Ordinal);
        if (!await users.VerifyTwoFactorTokenAsync(user, TokenOptions.DefaultAuthenticatorProvider, code))
        {
            return Problems.Invalid("code", "That code is not right. Check that your phone's clock is set automatically.");
        }

        await users.SetTwoFactorEnabledAsync(user, true);
        var codes = await users.GenerateNewTwoFactorRecoveryCodesAsync(user, RecoveryCodeCount);
        await audit.AppendAsync(new AuditEntry("account.turnOnTwoFactor", AuditResults.Success, user.Id, user.Email), cancellationToken);
        return TypedResults.Ok(new RecoveryCodesDto([.. codes!]));
    }

    private static async Task<NoContent> TurnOffTwoFactorAsync(
        ClaimsPrincipal caller, UserManager<MailUser> users, AuditLog audit, CancellationToken cancellationToken)
    {
        var user = await CurrentAsync(users, caller);
        if (user.TwoFactorEnabled)
        {
            await users.SetTwoFactorEnabledAsync(user, false);
            await users.ResetAuthenticatorKeyAsync(user);
            await audit.AppendAsync(new AuditEntry("account.turnOffTwoFactor", AuditResults.Success, user.Id, user.Email), cancellationToken);
        }

        return TypedResults.NoContent();
    }

    // The session was joined to its person a moment ago, so they exist.
    private static async Task<MailUser> CurrentAsync(UserManager<MailUser> users, ClaimsPrincipal caller) =>
        (await users.FindByIdAsync(caller.UserId().ToString()))!;

    private static async Task<ProblemHttpResult> RefusedAsync(SignInResult result, string? email, AuditLog audit, CancellationToken cancellationToken)
    {
        if (result.State is SignInState.Refused && EmailAddress.Parse(email) is { } address)
        {
            await audit.AppendAsync(new AuditEntry("auth.signIn", AuditResults.Denied, Target: address.ToString()), cancellationToken);
        }

        return Refused(result);
    }

    private static ProblemHttpResult Refused(SignInResult result) => result.State switch
    {
        SignInState.CodeNeeded => Problems.Of(Problems.TwoFactorRequired, "Enter the code from your authenticator app."),
        SignInState.Blocked => Problems.Of(
            Problems.SignInBlocked,
            "Wait a while before you try again.",
            new Dictionary<string, object?> { ["retryAt"] = result.BlockedUntil!.Value.ToUnixTimeMilliseconds() }),
        _ => Problems.Of(Problems.InvalidCredentials, "Check the email address and password and try again."),
    };

    private static CookieOptions CookieOptions(TimeSpan? maxAge) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.Strict,
        Path = "/",
        MaxAge = maxAge,
        IsEssential = true,
    };

    /// <summary>"Firefox on Windows", for the session list. A guess from a string anybody can set.</summary>
    internal static string BrowserName(string userAgent)
    {
        static string? First(string text, params (string Find, string Name)[] names) =>
            names.FirstOrDefault(n => text.Contains(n.Find, StringComparison.OrdinalIgnoreCase)).Name;

        // Order matters: Edge and Opera also say Chrome, and Chrome also says Safari.
        var browser = First(userAgent, ("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("Chrome/", "Chrome"), ("Safari/", "Safari")) ?? "Browser";
        var system = First(userAgent, ("Windows", "Windows"), ("Android", "Android"), ("iPhone", "iPhone"), ("iPad", "iPad"), ("Mac OS X", "macOS"), ("Linux", "Linux"));
        return system is null ? browser : $"{browser} on {system}";
    }
}
