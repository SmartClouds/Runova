using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Runova.Mail.Cloudflare;

/// <summary>Who a message is from and for, as Cloudflare was told by the sending server.</summary>
internal sealed record IngestEnvelope(DateTimeOffset Time, string Nonce, long Size, string From, string To);

/// <summary>
/// What the Worker puts around a message: an HMAC-SHA256 over the time, a nonce, the size and both
/// addresses. Its other half is in <c>apps/mail/worker/worker.mjs</c>, and both are tested against
/// <c>test-vectors/ingest-v1.json</c>.
/// </summary>
internal static class IngestSignature
{
    private const int MaxNonce = 64;

    /// <summary>The envelope when the signature is good, or null. Says nothing about its time.</summary>
    public static IngestEnvelope? Read(IHeaderDictionary headers, string secret)
    {
        if (One(headers, "X-Mail-Time") is not { } time
            || One(headers, "X-Mail-Nonce") is not { Length: > 0 and <= MaxNonce } nonce
            || One(headers, "X-Mail-Size") is not { } size
            || Address(headers, "X-Mail-From") is not { } from
            || Address(headers, "X-Mail-To") is not { } to
            || One(headers, "X-Mail-Signature") is not { } signature)
        {
            return null;
        }

        var expected = Convert.ToHexStringLower(HMACSHA256.HashData(
            Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(string.Join('\n', "v1", time, nonce, size, from, to))));
        if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(signature)))
        {
            return null;
        }

        return long.TryParse(time, NumberStyles.None, CultureInfo.InvariantCulture, out var milliseconds)
            && milliseconds <= DateTimeOffset.MaxValue.ToUnixTimeMilliseconds()
            && long.TryParse(size, NumberStyles.None, CultureInfo.InvariantCulture, out var bytes)
            ? new IngestEnvelope(DateTimeOffset.FromUnixTimeMilliseconds(milliseconds), nonce, bytes, from, to)
            : null;
    }

    private static string? One(IHeaderDictionary headers, string name) =>
        headers[name] is { Count: 1 } values ? values[0] : null;

    /// <summary>With a line break in it, the signed text could be cut into fields in more than one way.</summary>
    private static string? Address(IHeaderDictionary headers, string name) =>
        One(headers, name) is { } escaped && Uri.UnescapeDataString(escaped) is var address && !address.Any(char.IsControl) ? address : null;
}
