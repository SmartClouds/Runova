using System.Security.Cryptography;
using System.Text;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Storage;

/// <summary>AC1: what comes back out is exactly what went in, or nothing at all.</summary>
public sealed class ObjectCipherTests
{
    private const int Chunk = ObjectCipher.ChunkSize;
    private const int Sealed = Chunk + ObjectCipher.TagSize;

    private static readonly byte[] _masterKey = RandomNumberGenerator.GetBytes(32);

    private readonly ObjectCipher _cipher = new(_masterKey);

    private static byte[] ReadAll(Stream stream)
    {
        using var copy = new MemoryStream();
        stream.CopyTo(copy);
        return copy.ToArray();
    }

    private byte[] Encrypt(string name, byte[] content) => ReadAll(_cipher.Encrypt(name, new MemoryStream(content)));

    private byte[] Decrypt(string name, byte[] content) => ReadAll(_cipher.Decrypt(name, new MemoryStream(content)));

    public static TheoryData<int> Sizes => [0, 1, Chunk - 1, Chunk, Chunk + 1, 2 * Chunk, (3 * Chunk) + 17];

    [Theory]
    [MemberData(nameof(Sizes))]
    public void What_went_in_comes_out(int size)
    {
        var content = RandomNumberGenerator.GetBytes(size);

        var stored = Encrypt("raw/1", content);

        Assert.Equal(ObjectCipher.EncryptedLength(size), stored.Length);
        Assert.Equal(content, Decrypt("raw/1", stored));
    }

    [Fact]
    public async Task It_works_however_small_the_reads_are()
    {
        var content = RandomNumberGenerator.GetBytes(Chunk + 100);
        using var sealedStream = _cipher.Encrypt("raw/1", new TricklingStream(content));
        using var opened = _cipher.Decrypt("raw/1", new TricklingStream(ReadAll(sealedStream)));

        var result = new List<byte>();
        var buffer = new byte[7];
        while (await opened.ReadAsync(buffer, TestContext.Current.CancellationToken) is > 0 and var read)
        {
            result.AddRange(buffer[..read]);
        }

        Assert.Equal(content, result);
    }

    [Fact]
    public void The_stored_object_shows_nothing_and_is_never_the_same_twice()
    {
        var content = Encoding.UTF8.GetBytes(string.Concat(Enumerable.Repeat("Dear Sam, the password is swordfish. ", 50)));

        var first = Encrypt("raw/1", content);
        var second = Encrypt("raw/1", content);

        Assert.True(first.AsSpan().IndexOf("swordfish"u8) < 0);
        Assert.NotEqual(first, second);
    }

    [Fact]
    public void Any_changed_byte_is_noticed()
    {
        var stored = Encrypt("raw/1", "a short message"u8.ToArray());
        for (var i = 0; i < stored.Length; i++)
        {
            var changed = stored.ToArray();
            changed[i] ^= 1;
            Assert.Throws<ObjectDamagedException>(() => Decrypt("raw/1", changed));
        }
    }

    [Fact]
    public void An_object_cut_short_is_noticed_wherever_it_is_cut()
    {
        var stored = Encrypt("raw/1", RandomNumberGenerator.GetBytes((2 * Chunk) + 10));
        foreach (var length in new[] { 0, 3, ObjectCipher.HeaderSize, ObjectCipher.HeaderSize + Sealed, ObjectCipher.HeaderSize + (2 * Sealed), stored.Length - 1 })
        {
            Assert.Throws<ObjectDamagedException>(() => Decrypt("raw/1", stored[..length]));
        }
    }

    [Fact]
    public void Chunks_can_not_be_reordered_repeated_or_added()
    {
        var stored = Encrypt("raw/1", RandomNumberGenerator.GetBytes((2 * Chunk) + 10));
        var header = stored[..ObjectCipher.HeaderSize];
        var first = stored[ObjectCipher.HeaderSize..(ObjectCipher.HeaderSize + Sealed)];
        var second = stored[(ObjectCipher.HeaderSize + Sealed)..(ObjectCipher.HeaderSize + (2 * Sealed))];
        var last = stored[(ObjectCipher.HeaderSize + (2 * Sealed))..];

        Assert.Throws<ObjectDamagedException>(() => Decrypt("raw/1", [.. header, .. second, .. first, .. last]));
        Assert.Throws<ObjectDamagedException>(() => Decrypt("raw/1", [.. header, .. first, .. first, .. last]));
        Assert.Throws<ObjectDamagedException>(() => Decrypt("raw/1", [.. stored, .. last]));
    }

    [Fact]
    public void An_object_can_not_stand_in_for_another_one()
    {
        var stored = Encrypt("raw/1", "for one person"u8.ToArray());

        Assert.Throws<ObjectDamagedException>(() => Decrypt("raw/2", stored));
        Assert.Throws<ObjectDamagedException>(() =>
            ReadAll(new ObjectCipher(RandomNumberGenerator.GetBytes(32)).Decrypt("raw/1", new MemoryStream(stored))));
    }

    [Fact]
    public void A_master_key_of_the_wrong_length_is_refused() =>
        Assert.Throws<ArgumentException>(() => new ObjectCipher(new byte[16]));

    /// <summary>Gives one byte at a time, as a slow connection may.</summary>
    private sealed class TricklingStream(byte[] content) : MemoryStream(content)
    {
        public override int Read(Span<byte> buffer) => base.Read(buffer[..Math.Min(1, buffer.Length)]);

        public override int Read(byte[] buffer, int offset, int count) => base.Read(buffer, offset, Math.Min(1, count));

        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
            new(Read(buffer.Span));
    }
}
