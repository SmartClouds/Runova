using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>What the Worker sends, and what each answer makes it do. The Worker's own tests are next to it.</summary>
public sealed class IngestTests : IAsyncLifetime
{
    private readonly MailWorld _world = new();
    private Mailbox _sam = null!;
    private string _secret = string.Empty;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _sam = await _world.PersonAsync("sam@example.com");
        _secret = await _world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
    }

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    /// <summary>A request as the Worker makes it, with any part of it changed after it was signed.</summary>
    private HttpRequestMessage Signed(
        byte[] raw, string to = "sam@example.com", string from = "kim@example.org", long? size = null, TimeSpan? age = null, string? nonce = null, string? secret = null)
    {
        var time = (_world.Factory.Time.GetUtcNow() - (age ?? TimeSpan.Zero)).ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture);
        nonce ??= Guid.NewGuid().ToString();
        var length = (size ?? raw.Length).ToString(CultureInfo.InvariantCulture);
        var text = string.Join('\n', "v1", time, nonce, length, from, to);
        var request = new HttpRequestMessage(HttpMethod.Post, "/ingest") { Content = new ByteArrayContent(raw) };
        request.Content.Headers.ContentType = new MediaTypeHeaderValue("message/rfc822");
        request.Headers.Add("X-Mail-Time", time);
        request.Headers.Add("X-Mail-Nonce", nonce);
        request.Headers.Add("X-Mail-Size", length);
        request.Headers.Add("X-Mail-From", Uri.EscapeDataString(from));
        request.Headers.Add("X-Mail-To", Uri.EscapeDataString(to));
        request.Headers.Add(
            "X-Mail-Signature", Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret ?? _secret), Encoding.UTF8.GetBytes(text))));
        return request;
    }

    private async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request)
    {
        using var worker = _world.Factory.App();
        return await worker.SendAsync(request, Cancel);
    }

    /// <summary>The Worker's side of the agreement: only these two marks are ever believed.</summary>
    private static string? Says(HttpResponseMessage response) =>
        response.Headers.TryGetValues("X-Runova-Mail", out var values) ? Assert.Single(values) : null;

    private async Task RefusedAsync(HttpRequestMessage request, HttpStatusCode status)
    {
        var response = await SendAsync(request);

        Assert.Equal(status, response.StatusCode);
        Assert.Null(Says(response));
        Assert.Empty(await _world.MessagesAsync(_sam.Id));
        Assert.Empty(_world.Store.Names);
    }

    [Fact]
    public async Task A_signed_message_is_in_the_inbox()
    {
        var raw = MailWorld.Message("a@x", "Lunch");

        var response = await SendAsync(Signed(raw));

        Assert.Equal((HttpStatusCode.NoContent, "taken"), (response.StatusCode, Says(response)));
        var message = Assert.Single(await _world.MessagesAsync(_sam.Id));
        Assert.Equal(("Lunch", raw.Length), (message.Subject, message.Size));
        Assert.Equal("inbox", await _world.FolderOfAsync(message));
    }

    /// <summary>Cloudflare did not hear the first answer, and the Worker signs the message again.</summary>
    [Fact]
    public async Task A_message_handed_over_again_is_taken_and_there_once()
    {
        var raw = MailWorld.Message("a@x");

        await SendAsync(Signed(raw));
        var again = await SendAsync(Signed(raw));

        Assert.Equal((HttpStatusCode.NoContent, "taken"), (again.StatusCode, Says(again)));
        Assert.Single(await _world.MessagesAsync(_sam.Id));
    }

    [Fact]
    public async Task An_address_nobody_has_is_refused_for_good()
    {
        var response = await SendAsync(Signed(MailWorld.Message("a@x"), to: "nobody@example.com"));

        Assert.Equal((HttpStatusCode.NotFound, "refused"), (response.StatusCode, Says(response)));
    }

    [Fact]
    public async Task A_message_past_the_limit_is_refused_for_good_before_it_is_read()
    {
        var response = await SendAsync(Signed([1], size: Mail.Delivery.Deliverer.MaxMessageBytes + 1));

        Assert.Equal((HttpStatusCode.RequestEntityTooLarge, "refused"), (response.StatusCode, Says(response)));
    }

    /// <summary>The limit for everything else is 1 MB, and a message may be far bigger. Needs the real web server.</summary>
    [Fact]
    public async Task A_big_message_fits_through_the_real_server()
    {
        await using var world = new MailWorld(MailFactory.OnRealPort());
        await world.PersonAsync("sam@example.com");
        var secret = await world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
        var raw = MailWorld.Message("big@x", text: string.Concat(Enumerable.Repeat("A line of words that goes on for a while.\r\n", 150_000)));
        Assert.True(raw.Length > 6 * 1024 * 1024);

        using var worker = new HttpClient { BaseAddress = world.Factory.RealAddress };
        var response = await worker.SendAsync(Signed(raw, secret: secret), Cancel);

        Assert.Equal((HttpStatusCode.NoContent, "taken"), (response.StatusCode, Says(response)));
    }

    /// <summary>
    /// Cloudflare sends a message in chunks, with no length in front. The web server counts the headers
    /// of the chunks as part of the body, so its limit can not be the size of the message.
    /// </summary>
    [Theory]
    [InlineData(1, 0, HttpStatusCode.NoContent)]
    [InlineData(150_000, 0, HttpStatusCode.NoContent)]
    [InlineData(1, 1, HttpStatusCode.BadRequest)]
    [InlineData(1, -1, HttpStatusCode.BadRequest)]
    public async Task A_message_in_chunks_is_taken_when_all_of_it_came(int lines, int wrongBy, HttpStatusCode expected)
    {
        await using var world = new MailWorld(MailFactory.OnRealPort());
        await world.PersonAsync("sam@example.com");
        var secret = await world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
        var raw = MailWorld.Message("chunks@x", text: string.Concat(Enumerable.Repeat("A line of words that goes on for a while.\r\n", lines)));
        var request = Signed(raw, size: raw.Length + wrongBy, secret: secret);
        request.Headers.TransferEncodingChunked = true;

        using var worker = new HttpClient { BaseAddress = world.Factory.RealAddress };
        var response = await worker.SendAsync(request, Cancel);

        Assert.Equal(expected, response.StatusCode);
        Assert.Equal(expected is HttpStatusCode.NoContent ? "taken" : null, Says(response));
    }

    /// <summary>Somebody without the secret can not make the server read more than it reads for anybody.</summary>
    [Fact]
    public async Task Without_a_good_signature_nothing_of_the_body_is_read()
    {
        await using var body = new CountingStream(new byte[5_000_000]);
        async Task<int> SendAsync(string secret)
        {
            var signed = Signed([1], size: 5_000_000, secret: secret);
            var answer = await _world.Factory.Server.SendAsync(
                http =>
                {
                    (http.Request.Method, http.Request.Path, http.Request.Body) = ("POST", "/ingest", body);
                    foreach (var (name, values) in signed.Headers)
                    {
                        http.Request.Headers[name] = values.ToArray();
                    }
                },
                Cancel);
            return answer.Response.StatusCode;
        }

        Assert.Equal(401, await SendAsync("another secret"));
        Assert.Equal(0, body.Reads);
        // The same request, signed right, is read. So the count above means something.
        Assert.Equal(204, await SendAsync(_secret));
        Assert.NotEqual(0, body.Reads);
    }

    [Fact]
    public Task Another_secret_is_refused() => RefusedAsync(Signed(MailWorld.Message("a@x"), secret: "another secret"), HttpStatusCode.Unauthorized);

    [Theory]
    [InlineData("X-Mail-Time")]
    [InlineData("X-Mail-Nonce")]
    [InlineData("X-Mail-Size")]
    [InlineData("X-Mail-From")]
    [InlineData("X-Mail-To")]
    [InlineData("X-Mail-Signature")]
    public async Task A_part_changed_or_missing_is_refused(string header)
    {
        foreach (var other in new[] { null, string.Empty, "1", "kim%40example.org\nx", "%", "%ff%fe", new string('9', 400) })
        {
            var request = Signed(MailWorld.Message("a@x"));
            request.Headers.Remove(header);
            if (other is not null)
            {
                request.Headers.TryAddWithoutValidation(header, other.Replace("\n", "%0A", StringComparison.Ordinal));
            }

            await RefusedAsync(request, HttpStatusCode.Unauthorized);
        }
    }

    [Fact]
    public async Task A_header_twice_is_refused()
    {
        var request = Signed(MailWorld.Message("a@x"));
        request.Headers.Add("X-Mail-To", "kim%40example.com");

        await RefusedAsync(request, HttpStatusCode.Unauthorized);
    }

    /// <summary>Moving a line break between two fields would leave the signed text as it was.</summary>
    [Fact]
    public Task A_line_break_in_an_address_is_refused() =>
        RefusedAsync(Signed(MailWorld.Message("a@x"), from: "kim@example.org\nsam@example.com", to: "x"), HttpStatusCode.Unauthorized);

    [Theory]
    [InlineData(4, true)]
    [InlineData(6, false)]
    [InlineData(-4, true)]
    [InlineData(-6, false)]
    public async Task Only_a_fresh_request_counts(int minutesOld, bool good)
    {
        // Long enough after the start that nothing from before it is meant here.
        _world.Factory.Time.Advance(TimeSpan.FromHours(1));

        var response = await SendAsync(Signed(MailWorld.Message("a@x"), age: TimeSpan.FromMinutes(minutesOld)));

        Assert.Equal(good ? HttpStatusCode.NoContent : HttpStatusCode.Unauthorized, response.StatusCode);
    }

    /// <summary>AC2. The body is not signed, so a request caught on the way could carry another one.</summary>
    [Fact]
    public async Task A_request_works_once()
    {
        _world.Factory.Time.Advance(TimeSpan.FromHours(1));
        var nonce = Guid.NewGuid().ToString();
        var real = MailWorld.Message("a@x", text: "real");
        var other = MailWorld.Message("a@x", text: "fake");

        Assert.Equal(HttpStatusCode.NoContent, (await SendAsync(Signed(real, nonce: nonce))).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(Signed(other, nonce: nonce))).StatusCode);
        _world.Factory.Time.Advance(TimeSpan.FromMinutes(4));
        Assert.Equal(HttpStatusCode.Unauthorized, (await SendAsync(Signed(other, nonce: nonce, age: TimeSpan.FromMinutes(4)))).StatusCode);

        Assert.Single(await _world.MessagesAsync(_sam.Id));
    }

    /// <summary>The used nonces are in memory. After a restart they are gone, so nothing from before it is taken.</summary>
    [Fact]
    public async Task A_request_from_before_the_server_started_is_refused()
    {
        await RefusedAsync(Signed(MailWorld.Message("a@x"), age: TimeSpan.FromMinutes(1)), HttpStatusCode.Unauthorized);
    }

    [Fact]
    public void Used_nonces_do_not_pile_up()
    {
        var nonces = new UsedNonces(_world.Factory.Time);
        for (var i = 0; i < 1_000; i++)
        {
            Assert.True(nonces.Use($"n{i}"));
        }

        _world.Factory.Time.Advance(UsedNonces.Keep + TimeSpan.FromSeconds(1));
        Assert.True(nonces.Use("one more"));

        Assert.Equal(1, nonces.Count);
    }

    /// <summary>Cut off on the way, or with more than was announced. The sender still has it, so it comes again.</summary>
    [Theory]
    [InlineData(1)]
    [InlineData(-1)]
    public Task A_message_of_another_size_than_announced_is_not_kept(int difference)
    {
        var raw = MailWorld.Message("a@x");
        return RefusedAsync(Signed(raw, size: raw.Length + difference), HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task A_full_mailbox_makes_the_sender_try_again()
    {
        await _world.Factory.WithDbAsync(db => db.Mailboxes.ExecuteUpdateAsync(set => set.SetProperty(m => m.QuotaBytes, 10), Cancel));

        await RefusedAsync(Signed(MailWorld.Message("a@x")), HttpStatusCode.InsufficientStorage);
    }

    [Fact]
    public async Task A_store_that_is_down_makes_the_sender_try_again()
    {
        _world.Store.Down = true;

        var response = await SendAsync(Signed(MailWorld.Message("a@x")));

        Assert.Equal((HttpStatusCode.ServiceUnavailable, null), (response.StatusCode, Says(response)));
    }

    /// <summary>The marks are the server's word about mail, so nothing but this route may say them.</summary>
    [Fact]
    public async Task Other_answers_carry_no_mark()
    {
        using var app = _world.Factory.App();

        Assert.Null(Says(await app.GetAsync("/ingest", Cancel)));
        Assert.Null(Says(await app.PostAsync("/ingest/x", null, Cancel)));
        Assert.Null(Says(await app.PostAsync("/api/v1/nothing", null, Cancel)));
    }

    [Fact]
    public async Task Both_sides_sign_the_same_way()
    {
        var vectors = JsonElement.Parse(await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Vectors", "ingest-v1.json"), Cancel));
        var secret = vectors.GetProperty("secret").GetString()!;
        Assert.NotEmpty(vectors.GetProperty("cases").EnumerateArray());

        Assert.All(vectors.GetProperty("cases").EnumerateArray(), vector =>
        {
            string Text(string name) => vector.GetProperty(name).GetString()!;
            var headers = new Microsoft.AspNetCore.Http.HeaderDictionary
            {
                ["X-Mail-Time"] = Text("time"),
                ["X-Mail-Nonce"] = Text("nonce"),
                ["X-Mail-Size"] = vector.GetProperty("size").GetInt64().ToString(CultureInfo.InvariantCulture),
                ["X-Mail-From"] = Text("headerFrom"),
                ["X-Mail-To"] = Text("headerTo"),
                ["X-Mail-Signature"] = Text("signature"),
            };

            var envelope = IngestSignature.Read(headers, secret);

            Assert.NotNull(envelope);
            Assert.Equal((Text("from"), Text("to")), (envelope.From, envelope.To));
            Assert.Null(IngestSignature.Read(headers, secret + "x"));
        });
    }

    /// <summary>AC3: the database alone does not give the secret away.</summary>
    [Fact]
    public async Task The_secret_is_sealed_and_stays_the_same()
    {
        var again = await _world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
        var stored = await _world.Factory.WithDbAsync(db => db.Secrets.Select(s => s.Value).ToListAsync(Cancel));

        Assert.Equal(_secret, again);
        Assert.True(_secret.Length >= 32);
        Assert.DoesNotContain(stored, value => value.Contains(_secret, StringComparison.Ordinal));
    }

    private sealed class CountingStream(byte[] content) : MemoryStream(content)
    {
        public int Reads { get; private set; }

        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Reads++;
            return base.ReadAsync(buffer, cancellationToken);
        }
    }
}
