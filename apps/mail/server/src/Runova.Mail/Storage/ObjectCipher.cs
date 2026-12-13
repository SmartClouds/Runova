using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;

namespace Runova.Mail.Storage;

/// <summary>A stored object is not what this server wrote: changed, cut short, or another object altogether.</summary>
internal sealed class ObjectDamagedException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// Seals what goes to the object store, so whoever reads the store's disk or backup learns nothing.
/// </summary>
/// <remarks>
/// <para>An object is <c>RMO1</c>, 16 random bytes, then chunks of up to 64 KB, each AES-256-GCM with
/// its tag behind it. The key is derived (HKDF-SHA256) from the server's master key, the random bytes
/// and the object's name, so every object has its own and one can not stand in for another.</para>
/// <para>A chunk's nonce is its number and whether it is the last one (the STREAM construction), so
/// chunks can not be moved, repeated, dropped or added. Reading gives out a chunk only once its tag
/// is checked, and fails at the end when the last one is missing.</para>
/// </remarks>
internal sealed class ObjectCipher
{
    public const int ChunkSize = 64 * 1024;
    public const int TagSize = 16;
    public const int HeaderSize = 4 + SaltSize;

    private const int SaltSize = 16;
    private const int KeySize = 32;

    private readonly byte[] _masterKey;

    public ObjectCipher(byte[] masterKey)
    {
        if (masterKey.Length != KeySize)
        {
            throw new ArgumentException($"The master key has {KeySize} bytes.", nameof(masterKey));
        }

        _masterKey = masterKey;
    }

    private static ReadOnlySpan<byte> Magic => "RMO1"u8;

    /// <summary>The size an object of this length has once sealed, which the store wants to know first.</summary>
    public static long EncryptedLength(long length) =>
        HeaderSize + length + (TagSize * Math.Max(1, (length + ChunkSize - 1) / ChunkSize));

    /// <summary>The sealed form of <paramref name="content"/>, made while it is read. Owns the content.</summary>
    public Stream Encrypt(string name, Stream content) => new SealingStream(this, name, content);

    /// <summary>The content of a sealed object, checked while it is read. Owns the sealed stream.</summary>
    /// <exception cref="ObjectDamagedException">While reading, when the object is not the one that was written.</exception>
    public Stream Decrypt(string name, Stream content) => new OpeningStream(this, name, content);

    private AesGcm KeyFor(string name, ReadOnlySpan<byte> salt)
    {
        Span<byte> key = stackalloc byte[KeySize];
        HKDF.DeriveKey(HashAlgorithmName.SHA256, _masterKey, key, salt, Encoding.UTF8.GetBytes(FrozenIdentifiers.ObjectKeyLabel + name));
        var cipher = new AesGcm(key, TagSize);
        CryptographicOperations.ZeroMemory(key);
        return cipher;
    }

    /// <summary>Reads its source a chunk ahead, because a chunk has to know whether it is the last one.</summary>
    private abstract class ChunkedStream(Stream source, int sourceChunkSize) : Stream
    {
        private byte[] _current = new byte[sourceChunkSize];
        private byte[] _ahead = new byte[sourceChunkSize];
        private int _aheadLength;
        private long _number;
        private bool _started;
        private bool _ended;
        private int _readyAt;

        protected AesGcm? Cipher { get; set; }

        /// <summary>What can be handed out: the first <see cref="ReadyLength"/> bytes.</summary>
        protected byte[] Ready { get; } = new byte[ChunkSize + TagSize];

        protected int ReadyLength { get; set; }

        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position
        {
            get => throw new NotSupportedException();
            set => throw new NotSupportedException();
        }

        public override int Read(Span<byte> buffer)
        {
            while (_readyAt == ReadyLength)
            {
                if (_ended)
                {
                    return 0;
                }

                // With synchronous reads underneath, nothing in there ever waits.
                FillAsync(synchronous: true, CancellationToken.None).AsTask().GetAwaiter().GetResult();
            }

            return Take(buffer);
        }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            while (_readyAt == ReadyLength)
            {
                if (_ended)
                {
                    return 0;
                }

                await FillAsync(synchronous: false, cancellationToken);
            }

            return Take(buffer.Span);
        }

        public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                Cipher?.Dispose();
                source.Dispose();
            }

            base.Dispose(disposing);
        }

        /// <summary>Runs before the first chunk, and may leave bytes in <see cref="Ready"/>.</summary>
        protected abstract ValueTask StartAsync(bool synchronous, CancellationToken cancellationToken);

        /// <summary>Turns one source chunk into <see cref="Ready"/>.</summary>
        protected abstract void Transform(ReadOnlySpan<byte> chunk, ReadOnlySpan<byte> nonce);

        protected async ValueTask<int> ReadSourceAsync(Memory<byte> buffer, bool synchronous, CancellationToken cancellationToken)
        {
            var total = 0;
            while (total < buffer.Length)
            {
                var read = synchronous
                    ? source.Read(buffer.Span[total..])
                    : await source.ReadAsync(buffer[total..], cancellationToken);
                if (read == 0)
                {
                    break;
                }

                total += read;
            }

            return total;
        }

        private async ValueTask FillAsync(bool synchronous, CancellationToken cancellationToken)
        {
            _readyAt = 0;
            ReadyLength = 0;
            if (!_started)
            {
                await StartAsync(synchronous, cancellationToken);
                _aheadLength = await ReadSourceAsync(_ahead, synchronous, cancellationToken);
                _started = true;
                return;
            }

            (_current, _ahead) = (_ahead, _current);
            var length = _aheadLength;
            _aheadLength = length < sourceChunkSize ? 0 : await ReadSourceAsync(_ahead, synchronous, cancellationToken);
            _ended = _aheadLength == 0;
            Transform(_current.AsSpan(0, length), Nonce(_number++, _ended));
        }

        private int Take(Span<byte> buffer)
        {
            var count = Math.Min(buffer.Length, ReadyLength - _readyAt);
            Ready.AsSpan(_readyAt, count).CopyTo(buffer);
            _readyAt += count;
            return count;
        }

        private static byte[] Nonce(long number, bool last)
        {
            var nonce = new byte[AesGcm.NonceByteSizes.MaxSize];
            BinaryPrimitives.WriteInt64BigEndian(nonce, number);
            nonce[^1] = last ? (byte)1 : (byte)0;
            return nonce;
        }
    }

    private sealed class SealingStream(ObjectCipher owner, string name, Stream content) : ChunkedStream(content, ChunkSize)
    {
        protected override ValueTask StartAsync(bool synchronous, CancellationToken cancellationToken)
        {
            var salt = RandomNumberGenerator.GetBytes(SaltSize);
            Magic.CopyTo(Ready);
            salt.CopyTo(Ready, Magic.Length);
            ReadyLength = HeaderSize;
            Cipher = owner.KeyFor(name, salt);
            return ValueTask.CompletedTask;
        }

        protected override void Transform(ReadOnlySpan<byte> chunk, ReadOnlySpan<byte> nonce)
        {
            Cipher!.Encrypt(nonce, chunk, Ready.AsSpan(0, chunk.Length), Ready.AsSpan(chunk.Length, TagSize));
            ReadyLength = chunk.Length + TagSize;
        }
    }

    private sealed class OpeningStream(ObjectCipher owner, string name, Stream content) : ChunkedStream(content, ChunkSize + TagSize)
    {
        protected override async ValueTask StartAsync(bool synchronous, CancellationToken cancellationToken)
        {
            var header = new byte[HeaderSize];
            if (await ReadSourceAsync(header, synchronous, cancellationToken) < HeaderSize || !header.AsSpan(0, Magic.Length).SequenceEqual(Magic))
            {
                throw new ObjectDamagedException($"The object {name} is not one this server wrote.");
            }

            Cipher = owner.KeyFor(name, header.AsSpan(Magic.Length));
        }

        protected override void Transform(ReadOnlySpan<byte> chunk, ReadOnlySpan<byte> nonce)
        {
            if (chunk.Length < TagSize)
            {
                throw new ObjectDamagedException($"The object {name} is cut short.");
            }

            var length = chunk.Length - TagSize;
            try
            {
                Cipher!.Decrypt(nonce, chunk[..length], chunk[length..], Ready.AsSpan(0, length));
            }
            catch (AuthenticationTagMismatchException error)
            {
                throw new ObjectDamagedException($"The object {name} was changed or cut short.", error);
            }

            ReadyLength = length;
        }
    }
}
