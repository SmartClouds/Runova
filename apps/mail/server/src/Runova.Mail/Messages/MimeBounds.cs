using MimeKit;

namespace Runova.Mail.Messages;

/// <summary>
/// Keeps a message from choosing how much memory it takes. Every part and every header is an object
/// once it is read, and 25 MB have room for millions of either, so they are counted first in a pass
/// that keeps none of them.
/// </summary>
internal static class MimeBounds
{
    /// <summary>More than any mail has, and four times what is shown of one.</summary>
    public const int MaxParts = 2_000;

    public const int MaxHeaders = 20_000;

    /// <summary>The message, or as much of it as comes before it has too many parts or headers.</summary>
    /// <param name="raw">Read from where it stands. It has to be one that can go back there.</param>
    public static Stream Cut(Stream raw, ParserOptions options)
    {
        var start = raw.Position;
        var counter = new Counter(options, raw);
        try
        {
            counter.ReadMessage();
        }
        catch (EnoughException)
        {
            raw.Position = start;
            var rest = new byte[counter.End - start];
            raw.ReadExactly(rest);
            return new MemoryStream(rest, writable: false);
        }
        catch (Exception error) when (error is FormatException or ParseException or ArgumentException or InvalidOperationException)
        {
            // The real reading says what is wrong with it.
        }

        raw.Position = start;
        return raw;
    }

    private sealed class EnoughException : Exception;

    private sealed class Counter(ParserOptions options, Stream raw) : MimeReader(options, raw)
    {
        private int _parts;
        private int _headers;

        /// <summary>Where the last header began that was still within the limits.</summary>
        public long End { get; private set; }

        protected override void OnHeadersBegin(long beginOffset, int beginLineNumber, CancellationToken cancellationToken)
        {
            if (++_parts > MaxParts)
            {
                End = beginOffset;
                throw new EnoughException();
            }
        }

        protected override void OnHeaderRead(Header header, int beginLineNumber, CancellationToken cancellationToken)
        {
            if (++_headers > MaxHeaders)
            {
                End = header.Offset ?? 0;
                throw new EnoughException();
            }
        }
    }
}
