using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Http.HttpResults;
using Runova.Mail.Admin;
using Runova.Mail.Delivery;
using Runova.Mail.Http;
using Runova.Mail.Security;
using Runova.Mail.Sending;

namespace Runova.Mail.Cloudflare;

/// <summary>What the server and its Worker share. Made once, and given to the Worker when it is uploaded.</summary>
internal sealed class IngestSecret(ServerSecrets secrets)
{
    private const string Name = "ingest.secret";

    private string? _known;

    public async Task<string> ReadOrMakeAsync(CancellationToken cancellationToken) =>
        _known ??= await secrets.ReadOrMakeAsync(Name, cancellationToken);
}

/// <summary>
/// Takes mail from the Worker. What it answers decides what happens to the message: 204 with
/// <c>X-Runova-Mail: taken</c> and the sender can forget it, <c>refused</c> and it bounces. Anything
/// without a mark means "keep it and try again", and that is what every fault answers.
/// </summary>
internal static partial class Ingest
{
    private const string Mark = "X-Runova-Mail";
    private const string Path = "/ingest";

    /// <summary>Where the doctor asks whether it is this very server that answers on the public address.</summary>
    public const string CheckPath = "/ingest/check";

    /// <summary>A message is in memory while it is stored, and one can be 26 MB.</summary>
    private const int AtOnce = 4;

    private const int Waiting = 64;

    public static IServiceCollection AddIngest(this IServiceCollection services)
    {
        services.AddSingleton<IngestSecret>();
        services.AddSingleton<UsedNonces>();
        services.AddSingleton<IngestGate>();
        return services;
    }

    public static void MapIngest(this IEndpointRouteBuilder app)
    {
        // It remembers when the server started, so it can not wait for the first message to be made.
        app.ServiceProvider.GetRequiredService<IngestGate>();
        app.MapPost(Path, TakeAsync).AllowAnonymous().ExcludeFromDescription();
        app.MapGet(CheckPath, ProveAsync).AllowAnonymous().ExcludeFromDescription();
    }

    private static async Task<IResult> TakeAsync(
        HttpContext http, IngestSecret secret, IngestGate gate, RoundTripWatch trips, Deliverer deliverer, MailLog log, CancellationToken cancellationToken)
    {
        // Nothing of the body is read for anybody who can not sign.
        if (IngestSignature.Read(http.Request.Headers, await secret.ReadOrMakeAsync(cancellationToken)) is not { } envelope
            || !gate.IsNew(envelope))
        {
            return Problems.Of(Problems.Unauthorized, "This takes mail from the server's own Worker and from nobody else.");
        }

        if (trips.Arrived(envelope.To))
        {
            http.Response.Headers[Mark] = "taken";
            return TypedResults.NoContent();
        }

        if (envelope.Size > Deliverer.MaxMessageBytes)
        {
            await log.NoteIncomingAsync(envelope.From, envelope.To, envelope.Size, DeliveryResult.TooLarge, cancellationToken);
            return Refuse(http, Problems.PayloadTooLarge, "The message is too large.");
        }

        using var place = await gate.EnterAsync(cancellationToken);
        if (!place.IsAcquired)
        {
            return Problems.Of(Problems.Unavailable, "Too much mail is coming in at once. Try again in a moment.");
        }

        if (http.Features.Get<IHttpMaxRequestBodySizeFeature>() is { IsReadOnly: false } limit)
        {
            // The size was signed, and ExactStream holds the body to it. The web server would count the
            // headers of the chunks too, and Cloudflare sends every message in chunks.
            limit.MaxRequestBodySize = null;
        }

        try
        {
            var result = await deliverer.DeliverAsync(new ExactStream(http.Request.Body, envelope.Size), envelope.To, cancellationToken);
            await log.NoteIncomingAsync(envelope.From, envelope.To, envelope.Size, result, cancellationToken);
            switch (result)
            {
                case DeliveryResult.NoSuchAddress:
                    return Refuse(http, Problems.NotFound, "Nobody here has this address.");
                case DeliveryResult.TooLarge:
                    return Refuse(http, Problems.PayloadTooLarge, "The message is too large.");
                case DeliveryResult.Full:
                    return Problems.Of(Problems.MailboxFull, "The mailbox is full. Try again later.");
                default:
                    http.Response.Headers[Mark] = "taken";
                    return TypedResults.NoContent();
            }
        }
        catch (WrongSizeException error)
        {
            return Problems.Invalid("X-Mail-Size", error.Message);
        }
    }

    /// <summary>
    /// Signs what it is asked, which only the server with this secret can. The text starts with a word
    /// no message's signature starts with, so the answer is good for nothing else.
    /// </summary>
    public static string Proof(string secret, string question) => Convert.ToHexStringLower(
        HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes("check\n" + question)));

    private static async Task<Results<ContentHttpResult, ProblemHttpResult>> ProveAsync(string? question, IngestSecret secret, CancellationToken cancellationToken) =>
        question is { Length: > 0 and <= 64 }
            ? TypedResults.Text(Proof(await secret.ReadOrMakeAsync(cancellationToken), question))
            : Problems.Invalid("question", "Ask something of up to 64 characters.");

    private static ProblemHttpResult Refuse(HttpContext http, ProblemType type, string detail)
    {
        http.Response.Headers[Mark] = "refused";
        return Problems.Of(type, detail);
    }

    private sealed class WrongSizeException(string message) : IOException(message);

    /// <summary>The body, as long as it is exactly as long as was signed. A message cut off on the way must not be kept.</summary>
    private sealed class ExactStream(Stream body, long size) : Stream
    {
        private long _read;

        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => size;

        public override long Position { get => _read; set => throw new NotSupportedException(); }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            var read = await body.ReadAsync(buffer, cancellationToken);
            _read += read;
            if (_read > size || (read == 0 && buffer.Length > 0 && _read < size))
            {
                throw new WrongSizeException(string.Create(CultureInfo.InvariantCulture, $"{size} bytes were announced, and not that many came."));
            }

            return read;
        }

        public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override void Flush() => throw new NotSupportedException();

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    /// <summary>Lets each signed request in once, while it is fresh, and only so many at a time.</summary>
    internal sealed class IngestGate(UsedNonces nonces, TimeProvider time) : IDisposable
    {
        private readonly DateTimeOffset _started = time.GetUtcNow();
        private readonly ConcurrencyLimiter _places = new(new ConcurrencyLimiterOptions
        {
            PermitLimit = AtOnce,
            QueueLimit = Waiting,
            QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
        });

        public void Dispose() => _places.Dispose();

        /// <summary>
        /// The nonces are in memory only, so a request from before this start could be one that was used.
        /// Its sender tries again, with a new time.
        /// </summary>
        public bool IsNew(IngestEnvelope envelope) =>
            (envelope.Time - time.GetUtcNow()).Duration() <= UsedNonces.Window && envelope.Time >= _started && nonces.Use(envelope.Nonce);

        public ValueTask<RateLimitLease> EnterAsync(CancellationToken cancellationToken) => _places.AcquireAsync(1, cancellationToken);
    }
}
