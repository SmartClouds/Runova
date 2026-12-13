using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using MimeKit;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <summary>https://resend.com/docs/api-reference</summary>
internal sealed class Resend(HttpClient http, string key, Uri? api = null) : IMailProvider
{
    private const string SendTag = "runova_send";

    private static readonly string[] _events =
        ["email.sent", "email.delivered", "email.delivery_delayed", "email.bounced", "email.complained", "email.failed", "email.suppressed"];

    private readonly ProviderHttp _http = new(http, "Resend", api ?? new Uri("https://api.resend.com/"), key,
        request => request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key));

    public string Name => "Resend";

    /// <summary>It remembers a key for 24 hours.</summary>
    public TimeSpan SafeToRepeat => TimeSpan.FromHours(23);

    public async Task CheckAsync(CancellationToken cancellationToken)
    {
        // A key that may only send can not list domains.
        foreach (var path in new[] { "domains", "webhooks" })
        {
            var answer = await _http.CallAsync(HttpMethod.Get, path, null, cancellationToken);
            if (!answer.IsOk)
            {
                throw answer.Text("name") == "restricted_api_key"
                    ? new ProviderException(ProviderFault.BadKey, "This key can only send. Make one with full access, so the server can add your domains.")
                    : _http.Refusal(answer, answer.Text("message"));
            }
        }
    }

    public async Task<SentByProvider> SendAsync(OutgoingMessage message, Guid sendId, CancellationToken cancellationToken)
    {
        var answer = await _http.CallAsync(HttpMethod.Post, "emails", new
        {
            from = Written(message.From),
            to = message.Recipients.To.Select(Written),
            cc = message.Recipients.Cc.Count > 0 ? message.Recipients.Cc.Select(Written) : null,
            bcc = message.Recipients.Bcc.Count > 0 ? message.Recipients.Bcc.Select(Written) : null,
            subject = message.Subject,
            html = message.Html,
            text = message.Text,
            headers = message.ThreadHeaders().ToDictionary(),
            attachments = message.Files.Count == 0 ? null : message.Files.Select(file => new
            {
                content = Convert.ToBase64String(file.Content),
                filename = file.FileName,
                content_type = file.ContentType,
                content_id = file.ContentId,
            }),
            tags = new[] { new { name = SendTag, value = sendId.ToString("N") } },
        }, cancellationToken, request => request.Headers.Add("Idempotency-Key", sendId.ToString("N")));
        if (answer.IsOk)
        {
            return new SentByProvider(answer.Text("id") ?? throw _http.NotUnderstood(), null);
        }

        throw answer.Text("name") == "concurrent_idempotent_requests"
            ? new ProviderException(ProviderFault.Unclear, "Resend is still busy with this message.")
            : _http.Refusal(answer, answer.Text("message"));
    }

    public async Task<ProviderDomain> AddDomainAsync(string name, CancellationToken cancellationToken)
    {
        if (await FindAsync(name, cancellationToken) is { } there)
        {
            return await DomainAsync(there, name, again: false, cancellationToken) ?? throw _http.NotUnderstood();
        }

        var answer = await _http.CallAsync(HttpMethod.Post, "domains", new { name, open_tracking = false, click_tracking = false }, cancellationToken);
        return answer.IsOk ? Read(answer.Body, name) with { IsOurs = true } : throw _http.Refusal(answer, answer.Text("message"));
    }

    public async Task<ProviderDomain?> DomainAsync(string id, string name, bool again, CancellationToken cancellationToken)
    {
        var path = "domains/" + Uri.EscapeDataString(id);
        if (again && await _http.CallAsync(HttpMethod.Post, path + "/verify", null, cancellationToken) is { Status: HttpStatusCode.NotFound })
        {
            return null;
        }

        var answer = await _http.CallAsync(HttpMethod.Get, path, null, cancellationToken);
        return answer.Status is HttpStatusCode.NotFound ? null
            : answer.IsOk ? Read(answer.Body, name)
            : throw _http.Refusal(answer, answer.Text("message"));
    }

    public async Task RemoveDomainAsync(string id, CancellationToken cancellationToken) => await RemoveAsync("domains/" + Uri.EscapeDataString(id), cancellationToken);

    public async Task<ProviderHook> AddHookAsync(Uri url, string secret, CancellationToken cancellationToken)
    {
        var answer = await _http.CallAsync(HttpMethod.Post, "webhooks", new { endpoint = url.AbsoluteUri, events = _events }, cancellationToken);
        return !answer.IsOk ? throw _http.Refusal(answer, answer.Text("message"))
            : answer.Text("id") is { } id && answer.Text("signing_secret") is { } signing ? new ProviderHook(id, signing)
            : throw _http.NotUnderstood();
    }

    public async Task RemoveHookAsync(string id, CancellationToken cancellationToken) => await RemoveAsync("webhooks/" + Uri.EscapeDataString(id), cancellationToken);

    /// <summary>
    /// Signed as Svix does it. The time in it is not looked at: an event heard twice changes nothing,
    /// and a server whose clock is off would lose them all.
    /// </summary>
    public IReadOnlyList<ProviderEvent>? ReadEvents(IHeaderDictionary headers, byte[] body, string secret) =>
        IsSigned(headers, body, secret) ? [.. EventOf(body)] : null;

    private static bool IsSigned(IHeaderDictionary headers, byte[] body, string secret)
    {
        const string Prefix = "whsec_";
        var key = new byte[secret.Length];
        if (!secret.StartsWith(Prefix, StringComparison.Ordinal) || !Convert.TryFromBase64String(secret[Prefix.Length..], key, out var length) || length == 0)
        {
            return false;
        }

        byte[] signed = [.. Encoding.UTF8.GetBytes($"{headers["svix-id"]}.{headers["svix-timestamp"]}."), .. body];
        var right = Encoding.ASCII.GetBytes("v1," + Convert.ToBase64String(HMACSHA256.HashData(key.AsSpan(0, length), signed)));
        return headers["svix-signature"].ToString().Split(' ').Any(given => CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), right));
    }

    private static IEnumerable<ProviderEvent> EventOf(byte[] body)
    {
        var said = ProviderEvents.Parse(body);
        var (state, detail) = said.Text("type") switch
        {
            "email.sent" => (RecipientStates.Sent, null),
            "email.delivered" => (RecipientStates.Delivered, null),
            "email.delivery_delayed" => (RecipientStates.Delayed, "The other server does not take it yet."),
            "email.bounced" => (RecipientStates.Bounced, said.Text("data.bounce.message") ?? "The other server refused it."),
            "email.failed" => (RecipientStates.Bounced, said.Text("data.failed.reason") ?? "Resend could not send it."),
            "email.suppressed" => (RecipientStates.Bounced, said.Text("data.suppressed.message") ?? "Resend does not send to this address any more, because mail to it came back before."),
            "email.complained" => (RecipientStates.Complained, "They marked it as spam."),
            _ => (null, (string?)null),
        };
        if (state is null)
        {
            return [];
        }

        var people = said.Items("data.to").Select(person => person.ValueKind is JsonValueKind.String ? person.GetString() : null).ToList();
        var tag = said.At("data.tags") is { ValueKind: JsonValueKind.Array } list
            ? list.Items().Where(item => item.Text("name") == SendTag).Select(item => item.Text("value")).FirstOrDefault()
            : said.Text("data.tags." + SendTag);
        return
        [
            new ProviderEvent(
                ProviderEvents.Id(tag), said.Text("data.email_id"), people is [{ } only] ? ProviderEvents.BareAddress(only) : null, state,
                ProviderEvents.Short(detail), said.Text("data.message_id")?.Trim('<', '>', ' ')),
        ];
    }

    private static string Written(Person person) => new MailboxAddress(person.Name, person.Address).ToString();

    private async Task<string?> FindAsync(string name, CancellationToken cancellationToken)
    {
        string? after = null;
        for (var page = 0; page < 100; page++)
        {
            var answer = await _http.CallAsync(
                HttpMethod.Get, "domains?limit=100" + (after is null ? string.Empty : "&after=" + Uri.EscapeDataString(after)), null, cancellationToken);
            if (!answer.IsOk)
            {
                throw _http.Refusal(answer, answer.Text("message"));
            }

            var all = answer.Body.Items("data").ToList();
            if (all.Find(domain => string.Equals(domain.Text("name"), name, StringComparison.OrdinalIgnoreCase)) is { ValueKind: JsonValueKind.Object } found)
            {
                return found.Text("id");
            }

            if (!answer.Body.IsTrue("has_more") || all.Count == 0)
            {
                return null;
            }

            after = all[^1].Text("id");
        }

        return null;
    }

    private async Task RemoveAsync(string path, CancellationToken cancellationToken)
    {
        var answer = await _http.CallAsync(HttpMethod.Delete, path, null, cancellationToken);
        if (!answer.IsOk && answer.Status is not HttpStatusCode.NotFound)
        {
            throw _http.Refusal(answer, answer.Text("message"));
        }
    }

    private ProviderDomain Read(JsonElement body, string name)
    {
        var status = body.Text("status");
        var records = body.Items("records")
            // Receiving is Cloudflare's, and tracking is off.
            .Where(record => record.Text("record") is "SPF" or "DKIM")
            .Where(record => record.Text("type") is not null && record.Text("value") is not null)
            .Select(record => new ProviderRecord(
                record.Text("type")!, ProviderEvents.FullName(record.Text("name"), name), record.Text("value")!.Trim('"'),
                int.TryParse(record.Text("priority"), out var priority) ? priority : null))
            .ToList();
        return new ProviderDomain(
            body.Text("id") ?? throw _http.NotUnderstood(), status == "verified", records,
            status is "failed" or "partially_failed" ? "Resend did not find the DNS records." : null);
    }
}
