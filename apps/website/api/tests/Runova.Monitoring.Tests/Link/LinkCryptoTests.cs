using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Runova.Monitoring.Contracts;

namespace Runova.Monitoring.Tests.Link;

/// <summary>How a node proves itself on the link, and how monitor secrets are sealed to it (E54).</summary>
public sealed class LinkCryptoTests : IDisposable
{
    private readonly TestPki _pki = new();

    public void Dispose() => _pki.Dispose();

    [Fact]
    public void A_proof_holds_only_for_its_nonce_its_seal_key_and_its_certificate()
    {
        using var certificate = _pki.Node(7);
        using var other = _pki.Node(8);
        using var key = certificate.GetECDsaPrivateKey()!;
        var nonce = LinkProof.NewNonce();
        var sealKey = SealKey();
        var signature = LinkProof.Sign(key, nonce, sealKey);

        Assert.True(LinkProof.Verify(certificate, nonce, sealKey, signature));
        Assert.False(LinkProof.Verify(certificate, LinkProof.NewNonce(), sealKey, signature));
        Assert.False(LinkProof.Verify(certificate, nonce, SealKey(), signature));
        Assert.False(LinkProof.Verify(other, nonce, sealKey, signature));
        Assert.False(LinkProof.Verify(certificate, nonce.AsSpan(0, 16), sealKey, signature));
        Assert.False(LinkProof.Verify(certificate, nonce, sealKey, signature.AsSpan(0, 63)));
        Assert.False(LinkProof.Verify(certificate, nonce, [], signature));

        var flipped = (byte[])signature.Clone();
        flipped[5] ^= 1;
        Assert.False(LinkProof.Verify(certificate, nonce, sealKey, flipped));
    }

    [Fact]
    public void Nonces_are_fresh_and_a_short_one_is_not_signed()
    {
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);

        Assert.NotEqual(LinkProof.NewNonce(), LinkProof.NewNonce());
        Assert.Throws<ArgumentException>(() => LinkProof.Sign(key, new byte[8], SealKey()));
    }

    [Theory]
    [InlineData("s3cret-bearer-key")]
    [InlineData("monitor:pässwörd with spaces")]
    [InlineData("'; DROP TABLE \"CloudMonitors\"; --")]
    [InlineData("")]
    public void A_sealed_secret_opens_with_the_node_key_for_its_monitor(string secret)
    {
        using var node = MonitorSecretSeal.NewKey();

        var sealedSecret = MonitorSecretSeal.Seal(MonitorSecretSeal.PublicKey(node), 42, secret);

        Assert.Equal(secret, MonitorSecretSeal.Open(node, 42, sealedSecret));
        var plain = Encoding.UTF8.GetBytes("s3cret");
        Assert.DoesNotContain(Windows(sealedSecret, plain.Length), window => window.SequenceEqual(plain));
    }

    [Fact]
    public void Sealing_twice_gives_different_bytes()
    {
        var sealKey = SealKey();

        Assert.NotEqual(MonitorSecretSeal.Seal(sealKey, 1, "same"), MonitorSecretSeal.Seal(sealKey, 1, "same"));
    }

    [Fact]
    public void Another_key_another_monitor_or_a_changed_byte_can_not_open_it()
    {
        using var node = MonitorSecretSeal.NewKey();
        using var stranger = MonitorSecretSeal.NewKey();
        var sealedSecret = MonitorSecretSeal.Seal(MonitorSecretSeal.PublicKey(node), 42, "s3cret");

        Assert.ThrowsAny<CryptographicException>(() => MonitorSecretSeal.Open(stranger, 42, sealedSecret));
        Assert.ThrowsAny<CryptographicException>(() => MonitorSecretSeal.Open(node, 43, sealedSecret));
        for (var i = 0; i < sealedSecret.Length; i += 7)
        {
            var changed = (byte[])sealedSecret.Clone();
            changed[i] ^= 0x01;
            Assert.ThrowsAny<CryptographicException>(() => MonitorSecretSeal.Open(node, 42, changed));
        }

        Assert.ThrowsAny<CryptographicException>(() => MonitorSecretSeal.Open(node, 42, sealedSecret.AsSpan(0, 50)));
        Assert.Null(MonitorSecretSeal.Open(node, 42, []));
    }

    [Fact]
    public void Only_a_p256_public_key_is_a_seal_key()
    {
        using var p384 = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP384);
        using var rsa = RSA.Create(2048);
        var good = SealKey();

        Assert.True(MonitorSecretSeal.IsSealKey(good));
        Assert.False(MonitorSecretSeal.IsSealKey(MonitorSecretSeal.PublicKey(p384)));
        Assert.False(MonitorSecretSeal.IsSealKey(rsa.ExportSubjectPublicKeyInfo()));
        Assert.False(MonitorSecretSeal.IsSealKey([.. good, 0x00]));
        Assert.False(MonitorSecretSeal.IsSealKey(good.AsSpan(0, good.Length - 1)));
        Assert.False(MonitorSecretSeal.IsSealKey([]));
        Assert.False(MonitorSecretSeal.IsSealKey("' OR '1'='1"u8));
        Assert.Throws<CryptographicException>(() => MonitorSecretSeal.Seal(MonitorSecretSeal.PublicKey(p384), 1, "s3cret"));
    }

    [Fact]
    public void A_seal_key_off_the_curve_is_refused()
    {
        var spki = SealKey();
        // The point is the last 64 bytes; moving y by one leaves the curve.
        spki[^1] ^= 0x01;

        Assert.False(MonitorSecretSeal.IsSealKey(spki));
    }

    private static byte[] SealKey()
    {
        using var key = MonitorSecretSeal.NewKey();
        return MonitorSecretSeal.PublicKey(key);
    }

    private static IEnumerable<byte[]> Windows(byte[] bytes, int size)
    {
        for (var i = 0; i + size <= bytes.Length; i++)
        {
            yield return bytes.AsSpan(i, size).ToArray();
        }
    }
}
