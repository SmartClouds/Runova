using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;

namespace Runova.Monitoring.Contracts;

/// <summary>
/// How a node proves on the link that it holds the key its certificate is for (E54). TLS may end at
/// Cloudflare or nginx, so the gateway can not take the node's word from the connection. It sends a
/// fresh random nonce instead, and the node signs the nonce together with its seal key. A signature
/// is good for that one connection only, and whoever sits in between can not put their own seal key
/// in its place.
/// </summary>
public static class LinkProof
{
    public const int NonceBytes = 32;

    /// <summary>A P-256 signature in IEEE P1363 form is r and s, 32 bytes each.</summary>
    public const int SignatureBytes = 64;

    private static ReadOnlySpan<byte> Label => "runova-node-link-v1\0"u8;

    /// <summary>A fresh nonce for one connection.</summary>
    public static byte[] NewNonce() => RandomNumberGenerator.GetBytes(NonceBytes);

    /// <summary>The node's side: signs the nonce and its seal key with its certificate's key.</summary>
    public static byte[] Sign(ECDsa key, ReadOnlySpan<byte> nonce, ReadOnlySpan<byte> sealKey)
    {
        if (nonce.Length != NonceBytes)
        {
            throw new ArgumentException($"The nonce must be {NonceBytes} bytes.", nameof(nonce));
        }

        return key.SignData(Payload(nonce, sealKey), HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }

    /// <summary>
    /// The gateway's side: true when the signature over this nonce and seal key was made with the
    /// certificate's P-256 key. Whether the certificate itself is trusted is a separate check.
    /// </summary>
    public static bool Verify(X509Certificate2 certificate, ReadOnlySpan<byte> nonce, ReadOnlySpan<byte> sealKey, ReadOnlySpan<byte> signature)
    {
        if (nonce.Length != NonceBytes || signature.Length != SignatureBytes || sealKey.IsEmpty)
        {
            return false;
        }

        using var key = certificate.GetECDsaPublicKey();
        if (key is null || key.KeySize != 256)
        {
            return false;
        }

        return key.VerifyData(Payload(nonce, sealKey), signature, HashAlgorithmName.SHA256, DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
    }

    /// <summary>The label, the fixed-size nonce, then the seal key: one way to read it, so no two inputs sign the same.</summary>
    private static byte[] Payload(ReadOnlySpan<byte> nonce, ReadOnlySpan<byte> sealKey)
    {
        var payload = new byte[Label.Length + nonce.Length + sealKey.Length];
        Label.CopyTo(payload);
        nonce.CopyTo(payload.AsSpan(Label.Length));
        sealKey.CopyTo(payload.AsSpan(Label.Length + nonce.Length));
        return payload;
    }
}
