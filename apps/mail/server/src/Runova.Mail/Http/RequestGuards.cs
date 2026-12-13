using System.Net;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Authorization.Policy;
using Microsoft.AspNetCore.RateLimiting;
using Runova.Mail.Security;

namespace Runova.Mail.Http;

/// <summary>
/// Who is calling. Cloudflare's address header is only believed on a connection from this machine,
/// which is where cloudflared runs; anybody else could write whatever they like in it.
/// </summary>
internal static class CallerAddress
{
    private const string CloudflareHeader = "CF-Connecting-IP";

    public static IApplicationBuilder UseCallerAddress(this IApplicationBuilder app) => app.Use((http, next) =>
    {
        if (http.Connection.RemoteIpAddress is { } remote && IPAddress.IsLoopback(remote)
            && IPAddress.TryParse(http.Request.Headers[CloudflareHeader].ToString(), out var caller))
        {
            http.Connection.RemoteIpAddress = caller;
        }

        return next(http);
    });

    /// <summary>
    /// The address to count tries under. An IPv6 caller owns a whole /64, so that is what counts.
    /// </summary>
    public static string? Caller(this HttpContext http)
    {
        if (http.Connection.RemoteIpAddress is not { } address)
        {
            return null;
        }

        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        return address.AddressFamily is System.Net.Sockets.AddressFamily.InterNetworkV6
            ? Convert.ToHexStringLower(address.GetAddressBytes().AsSpan(0, 8)) + "::/64"
            : address.ToString();
    }
}

/// <summary>
/// Refuses what another site's page makes a browser send. Anything that changes something, and any
/// WebSocket, must come from this server's own pages when it carries an Origin, and must carry one
/// when a cookie signs it in. Apps send neither a cookie nor an Origin.
/// </summary>
internal static class CrossSiteGuard
{
    public static IApplicationBuilder UseCrossSiteGuard(this IApplicationBuilder app) => app.Use(async (http, next) =>
    {
        if (IsForeign(http.Request))
        {
            await Problems.WriteAsync(http, Problems.CrossSite, "Open this from the mail server's own address.");
            return;
        }

        await next(http);
    });

    internal static bool IsForeign(HttpRequest request)
    {
        var changesSomething = !HttpMethods.IsGet(request.Method) && !HttpMethods.IsHead(request.Method) && !HttpMethods.IsOptions(request.Method);
        var isWebSocket = request.Headers.Upgrade.ToString().Contains("websocket", StringComparison.OrdinalIgnoreCase)
            || HttpMethods.IsConnect(request.Method);
        if (!changesSomething && !isWebSocket)
        {
            return false;
        }

        var origin = request.Headers.Origin.ToString();
        if (origin.Length > 0)
        {
            return !Uri.TryCreate(origin, UriKind.Absolute, out var uri)
                || !string.Equals(uri.Authority, request.Host.Value, StringComparison.OrdinalIgnoreCase);
        }

        return request.Headers.Authorization.Count == 0 && request.Cookies.ContainsKey(MailAuthentication.Cookie);
    }
}

internal static class RateLimits
{
    /// <summary>Signing in, setting up and renewing tokens.</summary>
    public const string Auth = "auth";

    private const int AuthPerMinute = 30;

    public static IServiceCollection AddMailRateLimits(this IServiceCollection services) => services.AddRateLimiter(options =>
    {
        options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
        options.AddPolicy(Auth, http => http.Caller() is { } caller
            ? RateLimitPartition.GetFixedWindowLimiter(caller, _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = AuthPerMinute,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
            })
            // Only the in-memory test server has callers with no address.
            : RateLimitPartition.GetNoLimiter("none"));
    });
}

/// <summary>Says why a signed-in person was refused, so a client can ask for the password or a new one.</summary>
internal sealed class RefusalReasons : IAuthorizationMiddlewareResultHandler
{
    private readonly AuthorizationMiddlewareResultHandler _default = new();

    public async Task HandleAsync(RequestDelegate next, HttpContext context, AuthorizationPolicy policy, PolicyAuthorizationResult authorizeResult)
    {
        if (authorizeResult.Forbidden)
        {
            if (context.User.OwesNewPassword())
            {
                await Problems.WriteAsync(context, Problems.PasswordChangeRequired, "An admin set your password. Choose your own to go on.");
                return;
            }

            if (authorizeResult.AuthorizationFailure?.FailedRequirements.OfType<StepUpRequirement>().Any() == true)
            {
                await Problems.WriteAsync(context, Problems.StepUpRequired, "This needs your password or a two-factor code again.");
                return;
            }
        }

        await _default.HandleAsync(next, context, policy, authorizeResult);
    }
}
