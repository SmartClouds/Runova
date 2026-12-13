using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.DataProtection;

namespace Runova.Mail.Security;

/// <summary>
/// The three things a client can hold, none of which the database can be used to rebuild: a
/// browser's cookie and an app's access token are the session id sealed with the server's keys, and
/// a refresh token is the session id with a random secret the server only keeps a hash of.
/// </summary>
internal sealed class SessionTokens(IDataProtectionProvider protection, TimeProvider time)
{
    public const string AccessPrefix = "rma1.";
    public const string RefreshPrefix = "rmr1.";

    /// <summary>How long an access token works. The session behind it is still read every time.</summary>
    public static readonly TimeSpan AccessLifetime = TimeSpan.FromMinutes(15);

    private readonly IDataProtector _access = protection.CreateProtector(FrozenIdentifiers.AccessTokenPurpose);
    private readonly IDataProtector _cookie = protection.CreateProtector(FrozenIdentifiers.SessionCookiePurpose);

    private sealed record AccessPayload(Guid SessionId, long ExpiresAt);

    public (string Token, long ExpiresAt) IssueAccess(Guid sessionId)
    {
        var expiresAt = time.GetUtcNow().Add(AccessLifetime).ToUnixTimeMilliseconds();
        var payload = JsonSerializer.SerializeToUtf8Bytes(new AccessPayload(sessionId, expiresAt));
        return (AccessPrefix + Base64Url.EncodeToString(_access.Protect(payload)), expiresAt);
    }

    /// <summary>The session and expiry of a token this server issued that still works, or null.</summary>
    public (Guid SessionId, long ExpiresAt)? ReadAccess(string token)
    {
        if (token.Length > 2048 || !token.StartsWith(AccessPrefix, StringComparison.Ordinal))
        {
            return null;
        }

        try
        {
            var payload = JsonSerializer.Deserialize<AccessPayload>(
                _access.Unprotect(Base64Url.DecodeFromChars(token.AsSpan(AccessPrefix.Length))));
            return payload is not null && payload.ExpiresAt > time.GetUtcNow().ToUnixTimeMilliseconds()
                ? (payload.SessionId, payload.ExpiresAt)
                : null;
        }
        catch (Exception error) when (error is CryptographicException or FormatException or JsonException)
        {
            return null;
        }
    }

    public string IssueCookie(Guid sessionId) => Base64Url.EncodeToString(_cookie.Protect(sessionId.ToByteArray()));

    public Guid? ReadCookie(string value)
    {
        if (value.Length > 2048)
        {
            return null;
        }

        try
        {
            var bytes = _cookie.Unprotect(Base64Url.DecodeFromChars(value));
            return bytes.Length == 16 ? new Guid(bytes) : null;
        }
        catch (Exception error) when (error is CryptographicException or FormatException)
        {
            return null;
        }
    }

    public static (string Token, byte[] Hash) NewRefresh(Guid sessionId)
    {
        var secret = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
        return ($"{RefreshPrefix}{sessionId:N}.{secret}", HashOf(secret));
    }

    public static (Guid SessionId, byte[] Hash)? ReadRefresh(string? token)
    {
        if (token is not { Length: > 0 and <= 200 } || !token.StartsWith(RefreshPrefix, StringComparison.Ordinal))
        {
            return null;
        }

        var parts = token[RefreshPrefix.Length..].Split('.');
        return parts.Length == 2 && Guid.TryParseExact(parts[0], "N", out var id) && parts[1].Length > 0
            ? (id, HashOf(parts[1]))
            : null;
    }

    private static byte[] HashOf(string secret) => SHA256.HashData(Encoding.UTF8.GetBytes(secret));
}
