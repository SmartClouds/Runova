using System.Buffers.Text;
using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Runova.Website.Data;

namespace Runova.Website.Api.Mail;

/// <summary>The install key and the secret of a mail server: 256 random bits each, kept as a hash.</summary>
internal static class MailServerSecrets
{
    public const string KeyPrefix = "rmk1.";
    public const string Prefix = "rms1.";

    public static string NewKey() => KeyPrefix + Random();

    /// <summary>It names its server, so it is looked up by that and compared in constant time.</summary>
    public static string NewSecret(Guid serverId) => $"{Prefix}{serverId:N}.{Random()}";

    public static byte[] Hash(string secret) => SHA256.HashData(Encoding.UTF8.GetBytes(secret));

    public static Guid? ServerOf(string secret)
    {
        var parts = secret.Split('.');
        return parts.Length == 3 && Guid.TryParseExact(parts[1], "N", out var id) ? id : null;
    }

    private static string Random() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
}

/// <summary>
/// <c>Authorization: Bearer rms1...</c> from a mail server, on its own routes only. It carries no
/// account, so even a route that forgot to ask for a policy learns of nobody.
/// </summary>
internal sealed class MailServerAuthenticationHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder, AppDbContext db)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "RunovaMailServer";
    public const string ServerClaim = "runova:mail-server";

    private static readonly string[] _paths = [MailEndpoints.EventsPath, MailEndpoints.CurrentServerPath];

    public static bool HasToken(HttpContext http) =>
        http.Request.Headers.Authorization.ToString().StartsWith("Bearer " + MailServerSecrets.Prefix, StringComparison.Ordinal);

    public static long ServerId(HttpContext http) => long.Parse(http.User.FindFirstValue(ServerClaim)!, CultureInfo.InvariantCulture);

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!_paths.Contains(Request.Path.Value, StringComparer.Ordinal))
        {
            return AuthenticateResult.Fail("A mail server reaches its own routes only.");
        }

        var secret = Request.Headers.Authorization.ToString()["Bearer ".Length..].Trim();
        var server = MailServerSecrets.ServerOf(secret) is not { } publicId ? null : await db.MailServers.AsNoTracking()
            .Where(s => s.PublicId == publicId && s.SecretHash != null && db.Users.Any(u => u.Id == s.UserId && u.DisabledAt == null))
            .Select(s => new { s.Id, s.SecretHash })
            .SingleOrDefaultAsync(Context.RequestAborted);
        if (server is null || !CryptographicOperations.FixedTimeEquals(server.SecretHash, MailServerSecrets.Hash(secret)))
        {
            return AuthenticateResult.Fail("This mail server is not registered.");
        }

        var identity = new ClaimsIdentity([new Claim(ServerClaim, server.Id.ToString(CultureInfo.InvariantCulture))], SchemeName);
        return AuthenticateResult.Success(new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName));
    }
}
