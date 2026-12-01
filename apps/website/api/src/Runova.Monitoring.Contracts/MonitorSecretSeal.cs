using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace Runova.Monitoring.Contracts;

/// <summary>
/// Seals a monitor's access key to one node (E54). The link may pass through Cloudflare and nginx,
/// which see the traffic in the clear, so the API never puts a secret on it as it is: it seals the
/// secret to the node's seal key and only that node can open it.
/// </summary>
/// <remarks>
/// ECIES on P-256: a new ephemeral key per secret, ECDH with the node's seal key, HKDF-SHA256 over
/// the shared secret (salted with both public points) for an AES-256-GCM key, and the monitor id in
/// the associated data so a sealed secret can not be moved onto another monitor. The layout is
/// version (1) | ephemeral point (65, uncompressed) | nonce (12) | tag (16) | ciphertext.
/// </remarks>
public static class MonitorSecretSeal
{
    private const byte Version = 1;
    private const int PointBytes = 65;
    private const int NonceBytes = 12;
    private const int TagBytes = 16;
    private const int HeaderBytes = 1 + PointBytes + NonceBytes + TagBytes;

    /// <summary>The longest secret sealed: well past any access key the API accepts.</summary>
    public const int MaxSecretBytes = 4 * 1024;

    private static ReadOnlySpan<byte> Label => "runova-monitor-secret-v1"u8;

    /// <summary>A new seal key for a node. The node keeps the private half; the API gets <see cref="PublicKey"/>.</summary>
    public static ECDiffieHellman NewKey() => ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);

    /// <summary>The public half as SubjectPublicKeyInfo DER, the form it travels in.</summary>
    public static byte[] PublicKey(ECDiffieHellman key) => key.ExportSubjectPublicKeyInfo();

    /// <summary>True when the bytes are a P-256 public key in SubjectPublicKeyInfo DER and nothing else.</summary>
    public static bool IsSealKey(ReadOnlySpan<byte> spki)
    {
        using var key = ImportPublic(spki);
        return key is not null;
    }

    /// <summary>Seals a secret to the node whose seal key this is. Throws on a key that is not a P-256 seal key.</summary>
    public static byte[] Seal(ReadOnlySpan<byte> sealKey, long monitorId, string secret)
    {
        using var recipient = ImportPublic(sealKey) ?? throw new CryptographicException("The seal key is not a P-256 public key.");
        var plain = Encoding.UTF8.GetBytes(secret);
        if (plain.Length > MaxSecretBytes)
        {
            throw new ArgumentException("The secret is too long to seal.", nameof(secret));
        }

        using var ephemeral = NewKey();
        var ephemeralPoint = Point(ephemeral);
        var key = Key(ephemeral, recipient, ephemeralPoint, Point(recipient));

        var sealedSecret = new byte[HeaderBytes + plain.Length];
        sealedSecret[0] = Version;
        ephemeralPoint.CopyTo(sealedSecret.AsSpan(1));
        var nonce = sealedSecret.AsSpan(1 + PointBytes, NonceBytes);
        RandomNumberGenerator.Fill(nonce);
        using var aes = new AesGcm(key, TagBytes);
        aes.Encrypt(nonce, plain, sealedSecret.AsSpan(HeaderBytes), sealedSecret.AsSpan(1 + PointBytes + NonceBytes, TagBytes), Associated(monitorId));
        CryptographicOperations.ZeroMemory(key);
        CryptographicOperations.ZeroMemory(plain);
        return sealedSecret;
    }

    /// <summary>
    /// Opens a secret sealed to <paramref name="own"/> for this monitor. Empty input is no secret
    /// (null). Throws <see cref="CryptographicException"/> when it was sealed for another key or
    /// another monitor, or was changed on the way.
    /// </summary>
    public static string? Open(ECDiffieHellman own, long monitorId, ReadOnlySpan<byte> sealedSecret)
    {
        if (sealedSecret.IsEmpty)
        {
            return null;
        }

        if (sealedSecret.Length < HeaderBytes || sealedSecret.Length > HeaderBytes + MaxSecretBytes || sealedSecret[0] != Version)
        {
            throw new CryptographicException("The sealed secret is not one this node can read.");
        }

        var ephemeralPoint = sealedSecret.Slice(1, PointBytes);
        using var ephemeral = ImportPoint(ephemeralPoint) ?? throw new CryptographicException("The sealed secret's key is not a P-256 point.");
        var key = Key(own, ephemeral, ephemeralPoint, Point(own));
        var plain = new byte[sealedSecret.Length - HeaderBytes];
        try
        {
            using var aes = new AesGcm(key, TagBytes);
            aes.Decrypt(
                sealedSecret.Slice(1 + PointBytes, NonceBytes),
                sealedSecret[HeaderBytes..],
                sealedSecret.Slice(1 + PointBytes + NonceBytes, TagBytes),
                plain,
                Associated(monitorId));
            return Encoding.UTF8.GetString(plain);
        }
        finally
        {
            CryptographicOperations.ZeroMemory(key);
            CryptographicOperations.ZeroMemory(plain);
        }
    }

    private static byte[] Key(ECDiffieHellman own, ECDiffieHellman other, ReadOnlySpan<byte> ephemeralPoint, ReadOnlySpan<byte> recipientPoint)
    {
        var shared = own.DeriveRawSecretAgreement(other.PublicKey);
        try
        {
            var salt = new byte[PointBytes * 2];
            ephemeralPoint.CopyTo(salt);
            recipientPoint.CopyTo(salt.AsSpan(PointBytes));
            return HKDF.DeriveKey(HashAlgorithmName.SHA256, shared, 32, salt, Label.ToArray());
        }
        finally
        {
            CryptographicOperations.ZeroMemory(shared);
        }
    }

    private static byte[] Associated(long monitorId)
    {
        var data = new byte[Label.Length + sizeof(long)];
        Label.CopyTo(data);
        BinaryPrimitives.WriteInt64BigEndian(data.AsSpan(Label.Length), monitorId);
        return data;
    }

    private static byte[] Point(ECDiffieHellman key)
    {
        var q = key.ExportParameters(false).Q;
        var point = new byte[PointBytes];
        point[0] = 0x04;
        q.X!.CopyTo(point, 1);
        q.Y!.CopyTo(point, 33);
        return point;
    }

    /// <summary>
    /// Reads a SubjectPublicKeyInfo and puts its point on P-256 explicitly, so a key on any other
    /// curve, a point off the curve, or bytes left over are all refused.
    /// </summary>
    private static ECDiffieHellman? ImportPublic(ReadOnlySpan<byte> spki)
    {
        if (spki.IsEmpty || spki.Length > 256)
        {
            return null;
        }

        try
        {
            using var any = ECDiffieHellman.Create();
            any.ImportSubjectPublicKeyInfo(spki, out var read);
            if (read != spki.Length || any.KeySize != 256)
            {
                return null;
            }

            return OnP256(any.ExportParameters(false).Q);
        }
        catch (Exception e) when (IsBadKey(e))
        {
            return null;
        }
    }

    private static ECDiffieHellman? ImportPoint(ReadOnlySpan<byte> point)
    {
        if (point.Length != PointBytes || point[0] != 0x04)
        {
            return null;
        }

        return OnP256(new ECPoint { X = point.Slice(1, 32).ToArray(), Y = point.Slice(33, 32).ToArray() });
    }

    private static ECDiffieHellman? OnP256(ECPoint q)
    {
        if (q.X is not { Length: 32 } || q.Y is not { Length: 32 })
        {
            return null;
        }

        var key = ECDiffieHellman.Create();
        try
        {
            key.ImportParameters(new ECParameters { Curve = ECCurve.NamedCurves.nistP256, Q = q });
            return key;
        }
        catch (Exception e) when (IsBadKey(e))
        {
            key.Dispose();
            return null;
        }
    }

    /// <summary>A key the platform refused: OpenSSL says so with a CryptographicException, Windows CNG with PlatformNotSupportedException.</summary>
    private static bool IsBadKey(Exception e) => e is CryptographicException or PlatformNotSupportedException;
}
