using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <summary>https://developers.brevo.com/reference</summary>
internal sealed class Brevo(HttpClient http, string key, Uri? api = null) : IMailProvider
{
    public const string SecretHeader = "X-Runova-Secret";

    private const string SendTag = "runova-send-";
    private const int MaxName = 70;

    private static readonly string[] _events = ["delivered", "deferred", "softBounce", "hardBounce", "blocked", "invalid", "spam"];

    private readonly ProviderHttp _http = new(http, "Brevo", api ?? new Uri("https://api.brevo.com/v3/"), key, request => request.Headers.Add("api-key", key));

    public string Name => "Brevo";

    /// <summary>It remembers a key for 30 minutes.</summary>
    public TimeSpan SafeToRepeat => TimeSpan.FromMinutes(25);

    public async Task CheckAsync(CancellationToken cancellationToken)
    {
        await OkAsync(HttpMethod.Get, "account", null, cancellationToken);
        await OkAsync(HttpMethod.Get, "senders/domains", null, cancellationToken);
    }

    public async Task<SentByProvider> SendAsync(OutgoingMessage message, Guid sendId, CancellationToken cancellationToken)
    {
        var answer = await PostAsync(message, sendId, threaded: true, cancellationToken);
        if (answer.Status is HttpStatusCode.BadRequest && answer.Text("message")?.Contains("header", StringComparison.OrdinalIgnoreCase) == true)
        {
            // Its docs do not promise the headers of a conversation. Out without them is better than not out.
            answer = await PostAsync(message, sendId, threaded: false, cancellationToken);
        }

        if (answer.IsOk)
        {
            var id = answer.Text("messageId") ?? throw _http.NotUnderstood();
            return new SentByProvider(id, id.Trim('<', '>', ' '));
        }

        return answer.Text("code") == "duplicate_parameter"
            // An earlier try got through, and its answer did not.
            ? new SentByProvider(sendId.ToString("N"), null)
            : throw _http.Refusal(answer, answer.Text("message"));
    }

    public async Task<ProviderDomain> AddDomainAsync(string name, CancellationToken cancellationToken)
    {
        if (await DomainAsync(name, name, again: false, cancellationToken) is { } there)
        {
            return there;
        }

        await OkAsync(HttpMethod.Post, "senders/domains", new { name }, cancellationToken);
        return await DomainAsync(name, name, again: false, cancellationToken) is { } made ? made with { IsOurs = true } : throw _http.NotUnderstood();
    }

    public async Task<ProviderDomain?> DomainAsync(string id, string name, bool again, CancellationToken cancellationToken)
    {
        var path = "senders/domains/" + Uri.EscapeDataString(name);
        string? problem = null;
        if (again)
        {
            var asked = await _http.CallAsync(HttpMethod.Put, path + "/authenticate", null, cancellationToken);
            problem = asked.IsOk || asked.Status is HttpStatusCode.NotFound ? null : ProviderEvents.Short(asked.Text("message"));
        }

        var answer = await _http.CallAsync(HttpMethod.Get, path, null, cancellationToken);
        if (answer.Status is HttpStatusCode.NotFound)
        {
            return null;
        }

        var body = Ok(answer).Body;
        var records = body.At("dns_records") is { ValueKind: JsonValueKind.Object } dns
            ? dns.EnumerateObject().Where(part => part.Name != "dmarc_record").Select(part => part.Value)
                .Where(record => record.Text("type") is not null && record.Text("value") is not null)
                .Select(record => new ProviderRecord(record.Text("type")!.ToUpperInvariant(), ProviderEvents.FullName(record.Text("host_name"), name), record.Text("value")!))
                .ToList()
            : [];
        var verified = body.IsTrue("authenticated");
        return new ProviderDomain(name, verified, records, verified ? null : problem);
    }

    public Task RemoveDomainAsync(string id, CancellationToken cancellationToken) => RemoveAsync("senders/domains/" + Uri.EscapeDataString(id), cancellationToken);

    public async Task<ProviderHook> AddHookAsync(Uri url, string secret, CancellationToken cancellationToken)
    {
        var made = await OkAsync(HttpMethod.Post, "webhooks", new
        {
            url = url.AbsoluteUri,
            description = "Runova Mail",
            type = "transactional",
            events = _events,
            headers = new[] { new { key = SecretHeader, value = secret } },
        }, cancellationToken);
        return new ProviderHook(made.Text("id") ?? throw _http.NotUnderstood(), secret);
    }

    public Task RemoveHookAsync(string id, CancellationToken cancellationToken) => RemoveAsync("webhooks/" + Uri.EscapeDataString(id), cancellationToken);

    /// <summary>Brevo signs nothing, so it is given a secret to send along.</summary>
    public IReadOnlyList<ProviderEvent>? ReadEvents(IHeaderDictionary headers, byte[] body, string secret)
    {
        if (secret.Length == 0 || !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(headers[SecretHeader].ToString()), Encoding.UTF8.GetBytes(secret)))
        {
            return null;
        }

        var said = ProviderEvents.Parse(body);
        return [.. (said.ValueKind is JsonValueKind.Array ? said.Items() : [said]).Select(EventOf).OfType<ProviderEvent>()];
    }

    private static ProviderEvent? EventOf(JsonElement said)
    {
        var words = said.Text("reason");
        var (state, detail) = said.Text("event") switch
        {
            "delivered" => (RecipientStates.Delivered, null),
            "deferred" => (RecipientStates.Delayed, words ?? "The other server does not take it yet."),
            "soft_bounce" or "hard_bounce" => (RecipientStates.Bounced, words ?? "The other server refused it."),
            "blocked" => (RecipientStates.Bounced, words ?? "Brevo does not send to this address any more, because mail to it came back before."),
            "invalid_email" => (RecipientStates.Bounced, words ?? "The address does not exist."),
            "error" => (RecipientStates.Bounced, words ?? "Brevo could not send it."),
            "spam" => (RecipientStates.Complained, "They marked it as spam."),
            _ => (null, null),
        };
        var tag = said.Items("tags").Select(item => item.ValueKind is JsonValueKind.String ? item.GetString() : null)
            .Append(said.Text("tag"))
            .FirstOrDefault(text => text?.StartsWith(SendTag, StringComparison.Ordinal) == true);
        return state is null ? null : new ProviderEvent(
            ProviderEvents.Id(tag?[SendTag.Length..]), said.Text("message-id"), said.Text("email"), state, ProviderEvents.Short(detail),
            said.Text("message-id")?.Trim('<', '>', ' '));
    }

    private Task<ProviderAnswer> PostAsync(OutgoingMessage message, Guid sendId, bool threaded, CancellationToken cancellationToken)
    {
        static object Written(Person person) =>
            new { email = person.Address, name = person.Name is { Length: > MaxName } name ? name[..MaxName] : person.Name };
        static object? Group(IReadOnlyList<Person> people) => people.Count == 0 ? null : people.Select(Written);
        var headers = (threaded ? message.ThreadHeaders() : []).Append(new("idempotencyKey", sendId.ToString("D"))).ToDictionary();
        // It refuses an empty subject and an empty text.
        return _http.CallAsync(HttpMethod.Post, "smtp/email", new
        {
            sender = Written(message.From),
            to = Group(message.Recipients.To),
            cc = Group(message.Recipients.Cc),
            bcc = Group(message.Recipients.Bcc),
            subject = message.Subject.Length == 0 ? "(no subject)" : message.Subject,
            htmlContent = message.Html.Length == 0 ? "<p></p>" : message.Html,
            textContent = message.Text.Length == 0 ? " " : message.Text,
            attachment = message.Files.Count == 0 ? null : message.Files.Select(file => new { name = file.FileName, content = Convert.ToBase64String(file.Content) }),
            headers,
            tags = new[] { SendTag + sendId.ToString("N") },
        }, cancellationToken);
    }

    private async Task<ProviderAnswer> OkAsync(HttpMethod method, string path, object? body, CancellationToken cancellationToken) =>
        Ok(await _http.CallAsync(method, path, body, cancellationToken));

    private ProviderAnswer Ok(ProviderAnswer answer) => answer.IsOk ? answer : throw _http.Refusal(answer, answer.Text("message"));

    private async Task RemoveAsync(string path, CancellationToken cancellationToken)
    {
        var answer = await _http.CallAsync(HttpMethod.Delete, path, null, cancellationToken);
        if (answer.Status is not HttpStatusCode.NotFound)
        {
            Ok(answer);
        }
    }
}
