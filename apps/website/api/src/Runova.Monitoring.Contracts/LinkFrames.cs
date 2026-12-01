using System.Buffers;
using System.Net.WebSockets;
using Google.Protobuf;

namespace Runova.Monitoring.Contracts;

/// <summary>Something on the link broke its rules; the socket is closed with <see cref="Status"/>.</summary>
public sealed class LinkProtocolException(WebSocketCloseStatus status, string message) : Exception(message)
{
    public WebSocketCloseStatus Status { get; } = status;
}

/// <summary>
/// One protobuf message per binary WebSocket message, both ways (E54). Text frames and messages
/// past the size limit end the link.
/// </summary>
public static class LinkFrames
{
    /// <summary>The path nodes open the link on.</summary>
    public const string Path = "/link";

    /// <summary>The most a node may send in one message.</summary>
    public const int MaxFromNode = 1024 * 1024;

    /// <summary>The most the gateway sends in one message.</summary>
    public const int MaxToNode = 4 * 1024 * 1024;

    public static Task SendAsync(WebSocket socket, IMessage message, CancellationToken ct) =>
        socket.SendAsync(message.ToByteArray(), WebSocketMessageType.Binary, endOfMessage: true, ct);

    /// <summary>The next message, or null once the other side closed the link.</summary>
    public static async Task<T?> ReceiveAsync<T>(WebSocket socket, MessageParser<T> parser, int maxBytes, CancellationToken ct)
        where T : class, IMessage<T>
    {
        var chunk = ArrayPool<byte>.Shared.Rent(16 * 1024);
        try
        {
            using var message = new MemoryStream();
            while (true)
            {
                var received = await socket.ReceiveAsync(chunk.AsMemory(), ct);
                if (received.MessageType == WebSocketMessageType.Close)
                {
                    return null;
                }

                if (received.MessageType != WebSocketMessageType.Binary)
                {
                    throw new LinkProtocolException(WebSocketCloseStatus.InvalidMessageType, "Only binary messages.");
                }

                if (message.Length + received.Count > maxBytes)
                {
                    throw new LinkProtocolException(WebSocketCloseStatus.MessageTooBig, "The message is too big.");
                }

                message.Write(chunk, 0, received.Count);
                if (received.EndOfMessage)
                {
                    break;
                }
            }

            try
            {
                return parser.ParseFrom(message.GetBuffer().AsSpan(0, (int)message.Length));
            }
            catch (InvalidProtocolBufferException)
            {
                throw new LinkProtocolException(WebSocketCloseStatus.InvalidPayloadData, "The message could not be read.");
            }
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(chunk);
        }
    }

    /// <summary>
    /// Says why and closes, waiting a moment for the other side's close so the frame is on the wire
    /// before the connection goes.
    /// </summary>
    public static async Task CloseAsync(WebSocket socket, WebSocketCloseStatus status, string reason)
    {
        if (socket.State is not (WebSocketState.Open or WebSocketState.CloseReceived))
        {
            return;
        }

        // The close reason has room for 123 bytes.
        var text = reason.Length > 120 ? reason[..120] : reason;
        using var wait = new CancellationTokenSource(TimeSpan.FromSeconds(2));
        try
        {
            await socket.CloseAsync(status, text, wait.Token);
        }
        catch (Exception e) when (e is WebSocketException or OperationCanceledException or ObjectDisposedException)
        {
            // Gone already.
        }
    }
}
