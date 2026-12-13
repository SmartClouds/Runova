using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using Runova.Mail.Data;
using Runova.Mail.Messages;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Sending;

/// <summary>What each service is asked, in its own fields, and what its answers are taken for.</summary>
public sealed class ProviderTests : IDisposable
{
    private static readonly Guid _sendId = Guid.Parse("01980000-0000-7000-8000-00000000beef");

    private readonly FakeSenders _senders = new();
    private readonly HttpClient _http;

    public ProviderTests() => _http = new HttpClient(_senders);

    public static TheoryData<string> Kinds => [.. ProviderKinds.All];

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose()
    {
        _http.Dispose();
        _senders.Dispose();
    }

    private IMailProvider Make(string kind) => kind switch
    {
        ProviderKinds.Resend => new Resend(_http, FakeSenders.ResendKey),
        ProviderKinds.SendGrid => new SendGrid(_http, FakeSenders.SendGridKey),
        _ => new Brevo(_http, FakeSenders.BrevoKey),
    };

    private static OutgoingMessage Message(string name = "Doe, Sam", string html = "<p>Hello</p>", string subject = "Plans") => OutgoingMessage.Make(new OutgoingDraft(
        Guid.CreateVersion7(), new Person(name, "sam@example.com"),
        new Recipients([new Person("Kim", "kim@example.org")], [new Person(null, "lee@example.org"), new Person("Again", "kim@example.org")], [new Person(null, "boss@example.org")], []),
        subject, html, "ours@example.com", "zero@x", ["root@x", "zero@x"], DateTimeOffset.UnixEpoch,
        [new OutgoingFile("a.pdf", "application/pdf", [1, 2, 3], null, false), new OutgoingFile("me.png", "image/png", [4, 5], "me@x", true)]));

    private async Task<JsonElement> SentAsync(string kind, OutgoingMessage? message = null)
    {
        await Make(kind).SendAsync(message ?? Message(), _sendId, Cancel);
        return _senders.Sent[^1].Body;
    }

    private static string[] Texts(JsonElement list, string? field = null) => [.. list.EnumerateArray().Select(item => (field is null ? item : item.GetProperty(field)).GetString()!)];

    [Fact]
    public async Task Resend_gets_its_own_fields()
    {
        var body = await SentAsync(ProviderKinds.Resend);

        Assert.Equal("\"Doe, Sam\" <sam@example.com>", body.GetProperty("from").GetString());
        Assert.Equal(["\"Kim\" <kim@example.org>"], Texts(body.GetProperty("to")));
        Assert.Equal(["lee@example.org"], Texts(body.GetProperty("cc")));
        Assert.Equal(["boss@example.org"], Texts(body.GetProperty("bcc")));
        Assert.Equal(("Plans", "<p>Hello</p>", "Hello"), (body.GetProperty("subject").GetString(), body.GetProperty("html").GetString(), body.GetProperty("text").GetString()));
        Assert.Equal(("<zero@x>", "<root@x> <zero@x>"), (body.GetProperty("headers").GetProperty("In-Reply-To").GetString(), body.GetProperty("headers").GetProperty("References").GetString()));
        Assert.Equal(["a.pdf", "me.png"], Texts(body.GetProperty("attachments"), "filename"));
        Assert.Equal(("AQID", "me@x"), (body.GetProperty("attachments")[0].GetProperty("content").GetString(), body.GetProperty("attachments")[1].GetProperty("content_id").GetString()));
        Assert.Equal(_sendId.ToString("N"), body.GetProperty("tags")[0].GetProperty("value").GetString());
        Assert.Equal(_sendId.ToString("N"), _senders.Sent[^1].Key);
    }

    [Fact]
    public async Task SendGrid_gets_its_own_fields_and_does_not_track()
    {
        var body = await SentAsync(ProviderKinds.SendGrid);

        var to = body.GetProperty("personalizations")[0];
        // An address that comes twice would be refused.
        Assert.Equal(["kim@example.org"], Texts(to.GetProperty("to"), "email"));
        Assert.Equal(["lee@example.org"], Texts(to.GetProperty("cc"), "email"));
        Assert.Equal(["boss@example.org"], Texts(to.GetProperty("bcc"), "email"));
        Assert.Equal(_sendId.ToString("N"), to.GetProperty("custom_args").GetProperty("runova_send").GetString());
        Assert.Equal("Doe, Sam", body.GetProperty("from").GetProperty("name").GetString());
        // In this order, or it refuses the message.
        Assert.Equal(["text/plain", "text/html"], Texts(body.GetProperty("content"), "type"));
        Assert.Equal("<ours@example.com>", body.GetProperty("headers").GetProperty("Message-ID").GetString());
        Assert.Equal(["attachment", "inline"], Texts(body.GetProperty("attachments"), "disposition"));
        foreach (var kind in new[] { "click_tracking", "open_tracking", "subscription_tracking" })
        {
            Assert.False(body.GetProperty("tracking_settings").GetProperty(kind).GetProperty("enable").GetBoolean());
        }
    }

    [Fact]
    public async Task Brevo_gets_its_own_fields()
    {
        var body = await SentAsync(ProviderKinds.Brevo, Message(name: new string('n', 100)));

        Assert.Equal(70, body.GetProperty("sender").GetProperty("name").GetString()!.Length);
        Assert.Equal(["kim@example.org"], Texts(body.GetProperty("to"), "email"));
        Assert.Equal(("Plans", "<p>Hello</p>", "Hello"), (body.GetProperty("subject").GetString(), body.GetProperty("htmlContent").GetString(), body.GetProperty("textContent").GetString()));
        Assert.Equal("<root@x> <zero@x>", body.GetProperty("headers").GetProperty("References").GetString());
        Assert.Equal(_sendId.ToString("D"), body.GetProperty("headers").GetProperty("idempotencyKey").GetString());
        Assert.Equal(["a.pdf", "me.png"], Texts(body.GetProperty("attachment"), "name"));
        Assert.Equal(["runova-send-" + _sendId.ToString("N")], Texts(body.GetProperty("tags")));
    }

    /// <summary>Its documentation does not promise the headers that keep a conversation together.</summary>
    [Fact]
    public async Task Brevo_gets_the_message_without_the_headers_it_refuses()
    {
        _senders.RefusesHeaders = true;

        var body = await SentAsync(ProviderKinds.Brevo);

        Assert.Equal("idempotencyKey", Assert.Single(body.GetProperty("headers").EnumerateObject()).Name);
        Assert.Equal(2, _senders.Requests.Count);
    }

    [Theory]
    [MemberData(nameof(Kinds))]
    public async Task A_message_with_nothing_in_it_is_taken(string kind)
    {
        var body = (await SentAsync(kind, Message(html: string.Empty, subject: string.Empty))).GetRawText();

        if (kind != ProviderKinds.Resend)
        {
            Assert.DoesNotContain("\"subject\":\"\"", body, StringComparison.Ordinal);
            Assert.DoesNotContain("\"value\":\"\"", body, StringComparison.Ordinal);
            Assert.DoesNotContain("Content\":\"\"", body, StringComparison.Ordinal);
        }
    }

    [Theory]
    [MemberData(nameof(Kinds))]
    public async Task Each_answer_is_taken_for_what_it_is(string kind)
    {
        async Task<ProviderException> TryAsync(Func<HttpResponseMessage> answer)
        {
            _senders.Instead.Add(("POST", answer));
            return await Assert.ThrowsAsync<ProviderException>(() => Make(kind).SendAsync(Message(), _sendId, Cancel));
        }

        static Func<HttpResponseMessage> Says(HttpStatusCode status) => () => FakeSenders.Json(status, new { message = "words", errors = new[] { new { message = "words" } } });
        static Func<HttpResponseMessage> Breaks(HttpRequestError error) => () => throw new HttpRequestException(error);

        Assert.Equal(ProviderFault.Refused, (await TryAsync(Says(HttpStatusCode.BadRequest))).Fault);
        Assert.Equal(ProviderFault.Refused, (await TryAsync(Says(HttpStatusCode.RequestEntityTooLarge))).Fault);
        Assert.Equal(ProviderFault.BadKey, (await TryAsync(Says(HttpStatusCode.Unauthorized))).Fault);
        Assert.Equal(ProviderFault.BadKey, (await TryAsync(Says(HttpStatusCode.Forbidden))).Fault);
        Assert.Equal(ProviderFault.Passing, (await TryAsync(Says(HttpStatusCode.TooManyRequests))).Fault);
        Assert.Equal(ProviderFault.Passing, (await TryAsync(Says(HttpStatusCode.ServiceUnavailable))).Fault);
        Assert.Equal(ProviderFault.Unclear, (await TryAsync(Says(HttpStatusCode.InternalServerError))).Fault);
        Assert.Equal(ProviderFault.Unclear, (await TryAsync(Says(HttpStatusCode.GatewayTimeout))).Fault);
        // Never reached, so it can not have gone out.
        Assert.Equal(ProviderFault.Passing, (await TryAsync(Breaks(HttpRequestError.ConnectionError))).Fault);
        Assert.Equal(ProviderFault.Passing, (await TryAsync(Breaks(HttpRequestError.NameResolutionError))).Fault);
        Assert.Equal(ProviderFault.Unclear, (await TryAsync(Breaks(HttpRequestError.ResponseEnded))).Fault);
        Assert.Equal(ProviderFault.Unclear, (await TryAsync(() => throw new TaskCanceledException("It took too long."))).Fault);
        Assert.Contains("words", (await TryAsync(Says(HttpStatusCode.BadRequest))).Message, StringComparison.Ordinal);
    }

    /// <summary>Their words end up in the panel, the log and the audit.</summary>
    [Theory]
    [MemberData(nameof(Kinds))]
    public async Task A_key_they_repeat_is_not_passed_on(string kind)
    {
        var key = SendingWorld.KeyOf(kind);
        var words = $"Bad key {key}\r\n{new string('x', 2_000)}";
        _senders.Instead.Add(("POST", () => FakeSenders.Json(HttpStatusCode.Unauthorized, new { message = words, errors = new[] { new { message = words } } })));

        var said = (await Assert.ThrowsAsync<ProviderException>(() => Make(kind).SendAsync(Message(), _sendId, Cancel))).Message;

        Assert.Contains("Bad key (the key)", said, StringComparison.Ordinal);
        Assert.DoesNotContain(key, said, StringComparison.Ordinal);
        Assert.DoesNotContain(said, char.IsControl);
        Assert.InRange(said.Length, 1, 400);
    }

    [Fact]
    public async Task The_wait_they_ask_for_is_kept_within_reason()
    {
        async Task<TimeSpan?> WaitAsync(string kind, Action<HttpResponseHeaders> set)
        {
            _senders.Instead.Add(("POST", () =>
            {
                var answer = new HttpResponseMessage(HttpStatusCode.TooManyRequests);
                set(answer.Headers);
                return answer;
            }
            ));
            return (await Assert.ThrowsAsync<ProviderException>(() => Make(kind).SendAsync(Message(), _sendId, Cancel))).RetryAfter;
        }

        Assert.Equal(TimeSpan.FromSeconds(90), await WaitAsync(ProviderKinds.Resend, h => h.RetryAfter = new(TimeSpan.FromSeconds(90))));
        Assert.Equal(TimeSpan.FromSeconds(7), await WaitAsync(ProviderKinds.Brevo, h => h.Add("x-sib-ratelimit-reset", "7")));
        Assert.Equal(TimeSpan.FromHours(4), await WaitAsync(ProviderKinds.Resend, h => h.RetryAfter = new(TimeSpan.FromDays(400))));
        Assert.Null(await WaitAsync(ProviderKinds.Brevo, h => h.Add("x-sib-ratelimit-reset", "soon")));
    }

    [Fact]
    public async Task A_key_that_may_do_too_little_is_named()
    {
        _senders.Instead.Add(("GET /domains", () => FakeSenders.Json(HttpStatusCode.Unauthorized, new { name = "restricted_api_key", message = "This API key is restricted to only send emails" })));
        Assert.Contains("can only send", (await Assert.ThrowsAsync<ProviderException>(() => Make(ProviderKinds.Resend).CheckAsync(Cancel))).Message, StringComparison.Ordinal);

        _senders.Instead.Add(("GET /v3/scopes", () => FakeSenders.Json(HttpStatusCode.OK, new { scopes = new[] { "stats.read" } })));
        Assert.Contains("may not send", (await Assert.ThrowsAsync<ProviderException>(() => Make(ProviderKinds.SendGrid).CheckAsync(Cancel))).Message, StringComparison.Ordinal);
    }

    /// <summary>Names come in full, without the domain, or as @.</summary>
    [Theory]
    [InlineData("send", "send.example.com")]
    [InlineData("send.example.com", "send.example.com")]
    [InlineData("Send.Example.com.", "send.example.com")]
    [InlineData("@", "example.com")]
    [InlineData("", "example.com")]
    [InlineData(null, "example.com")]
    [InlineData("notexample.com", "notexample.com.example.com")]
    public void A_record_is_under_its_full_name(string? given, string expected) => Assert.Equal(expected, ProviderEvents.FullName(given, "example.com"));

    [Theory]
    [MemberData(nameof(Kinds))]
    public async Task A_domain_is_made_once_and_taken_out_again(string kind)
    {
        var provider = Make(kind);

        var made = await provider.AddDomainAsync("example.com", Cancel);
        var again = await provider.AddDomainAsync("example.com", Cancel);

        Assert.Equal((true, false, made.Id), (made.IsOurs, again.IsOurs, again.Id));
        Assert.Single(_senders.Domains);
        Assert.NotEmpty(made.Records);
        Assert.All(made.Records, record => Assert.EndsWith("example.com", record.Name, StringComparison.Ordinal));
        Assert.DoesNotContain(made.Records, record => record.Name.StartsWith("_dmarc", StringComparison.Ordinal) || record.Content.Contains("inbound", StringComparison.Ordinal));
        _senders.SeesRecords = false;
        Assert.False((await provider.DomainAsync(made.Id, "example.com", again: true, Cancel))!.IsVerified);
        _senders.SeesRecords = true;
        Assert.True((await provider.DomainAsync(made.Id, "example.com", again: true, Cancel))!.IsVerified);
        await provider.RemoveDomainAsync(made.Id, Cancel);
        // Gone already is as good.
        await provider.RemoveDomainAsync(made.Id, Cancel);
        Assert.Null(await provider.DomainAsync(made.Id, "example.com", again: false, Cancel));
    }

    /// <summary>A Resend account can have more domains than fit in one answer.</summary>
    [Fact]
    public async Task A_domain_on_a_later_page_is_found()
    {
        _senders.Domains.Add(new FakeSenders.Domain("resend", "resend-domain-far", "example.com"));
        _senders.Instead.Add(("GET /domains", () => FakeSenders.Json(HttpStatusCode.OK, new { has_more = true, data = new[] { new { id = "x", name = "other.example" } } })));

        Assert.Equal("resend-domain-far", (await Make(ProviderKinds.Resend).AddDomainAsync("example.com", Cancel)).Id);
    }

    /// <summary>SendGrid's hook without a signature could be called by anybody, so it goes again.</summary>
    [Fact]
    public async Task A_hook_that_can_not_be_signed_is_not_kept()
    {
        _senders.Instead.Add(("PATCH", () => FakeSenders.Json(HttpStatusCode.Forbidden, new { errors = new[] { new { message = "access forbidden" } } })));

        await Assert.ThrowsAsync<ProviderException>(() => Make(ProviderKinds.SendGrid).AddHookAsync(new Uri("https://mail.example.com/hooks/1"), "x", Cancel));

        Assert.Empty(_senders.Hooks);
    }

    [Theory]
    [InlineData("")]
    [InlineData("short")]
    [InlineData("re_test_0123456789 abcdef")]
    [InlineData("re_test_0123456789\r\nX-Evil: 1")]
    public void Only_something_that_can_be_a_key_goes_into_a_header(string key) => Assert.False(ProviderHttp.LooksLikeKey(key));
}
