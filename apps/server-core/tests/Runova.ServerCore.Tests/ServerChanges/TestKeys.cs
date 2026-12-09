using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>Public keys in OpenSSH's wire format, made from a seed so every test gets its own.</summary>
internal static class TestKeys
{
    /// <summary>The base64 part of an "ssh-ed25519 AAAA... comment" line.</summary>
    public static string Ed25519(int seed) => Blob("ssh-ed25519", Bytes(seed, 32));

    public static string Rsa(int seed) => Blob("ssh-rsa", [1, 0, 1], Bytes(seed, 256));

    public static string Ecdsa(int seed) => Blob("ecdsa-sha2-nistp256", Encoding.ASCII.GetBytes("nistp256"), [4, .. Bytes(seed, 64)]);

    public static string SkEd25519(int seed) => Blob("sk-ssh-ed25519@openssh.com", Bytes(seed, 32), Encoding.ASCII.GetBytes("ssh:"));

    /// <summary>What ssh-keygen -lf prints for the key: SHA256: and the unpadded base64 of its blob's hash.</summary>
    public static string Fingerprint(string base64) =>
        "SHA256:" + Convert.ToBase64String(SHA256.HashData(Convert.FromBase64String(base64))).TrimEnd('=');

    public static string Line(string base64, string type = "ssh-ed25519", string? comment = null, string? options = null) =>
        $"{(options is null ? string.Empty : options + " ")}{type} {base64}{(comment is null ? string.Empty : " " + comment)}";

    private static byte[] Bytes(int seed, int length)
    {
        var bytes = new byte[length];
        new Random(seed).NextBytes(bytes);
        return bytes;
    }

    private static string Blob(string type, params byte[][] fields)
    {
        using var stream = new MemoryStream();
        Write(stream, Encoding.ASCII.GetBytes(type));
        foreach (var field in fields)
        {
            Write(stream, field);
        }

        return Convert.ToBase64String(stream.ToArray());
    }

    private static void Write(Stream stream, byte[] value)
    {
        Span<byte> length = stackalloc byte[4];
        BinaryPrimitives.WriteInt32BigEndian(length, value.Length);
        stream.Write(length);
        stream.Write(value);
    }
}
