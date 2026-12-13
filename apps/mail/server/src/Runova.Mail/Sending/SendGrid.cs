using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <summary>https://www.twilio.com/docs/sendgrid/api-reference</summary>
internal sealed class SendGrid(HttpClient http, string key, Uri? api = null) : IMailProvider
{
    private const string SendArgument = "runova_send";

    private readonly ProviderHttp _http = new(http, "SendGrid", api ?? new Uri("https://api.sendgrid.com/"), key,
        request => request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key));

    public string Name => "SendGrid";

    /// <summary>It has nothing that tells a second try from a second message.</summary>
    public TimeSpan SafeToRepeat => TimeSpan.Zero;

    public async Task CheckAsync(CancellationToken cancellationToken)
    {
        var scopes = await OkAsync(HttpMethod.Get, "v3/scopes", null, cancellationToken);
        if (!scopes.Body.Items("scopes").Any(scope => scope.ValueKind is JsonValueKind.String && scope.GetString() == "mail.send"))
        {
            throw new ProviderException(ProviderFault.BadKey, "This key may not send mail. Make one with full access.");
        }

        await OkAsync(HttpMethod.Get, "v3/whitelabel/domains?limit=1", null, cancellationToken);
        await OkAsync(HttpMethod.Get, "v3/user/webhooks/event/settings/all", null, cancellationToken);
    }

    public async Task<SentByProvider> SendAsync(OutgoingMessage message, Guid sendId, CancellationToken cancellationToken)
    {
        static object Written(Person person) => new { email = person.Address, name = person.Name };
        static object? Group(IReadOnlyList<Person> people) => people.Count == 0 ? null : people.Select(Written);
        var headers = message.ThreadHeaders().Append(new("Message-ID", $"<{message.HeaderId}>")).ToDictionary();
        // It refuses an empty text.
        static string Filled(string text) => text.Length == 0 ? " " : text;
        var answer = await OkAsync(HttpMethod.Post, "v3/mail/send", new
        {
            personalizations = new[]
            {
                new
                {
                    to = Group(message.Recipients.To),
                    cc = Group(message.Recipients.Cc),
                    bcc = Group(message.Recipients.Bcc),
                    custom_args = new Dictionary<string, string> { [SendArgument] = sendId.ToString("N") },
                },
            },
            from = Written(message.From),
            subject = Filled(message.Subject),
            content = new[] { new { type = "text/plain", value = Filled(message.Text) }, new { type = "text/html", value = Filled(message.Html) } },
            attachments = message.Files.Count == 0 ? null : message.Files.Select(file => new
            {
                content = Convert.ToBase64String(file.Content),
                type = file.ContentType,
                filename = file.FileName,
                disposition = file.Inline ? "inline" : "attachment",
                content_id = file.ContentId,
            }),
            headers,
            tracking_settings = new
            {
                click_tracking = new { enable = false, enable_text = false },
                open_tracking = new { enable = false },
                subscription_tracking = new { enable = false },
            },
        }, cancellationToken);
        return new SentByProvider(answer.Headers.TryGetValues("X-Message-Id", out var ids) ? ids.First() : sendId.ToString("N"), null);
    }

    public async Task<ProviderDomain> AddDomainAsync(string name, CancellationToken cancellationToken)
    {
        var there = await OkAsync(HttpMethod.Get, "v3/whitelabel/domains?limit=50&domain=" + Uri.EscapeDataString(name), null, cancellationToken);
        // One without automatic security has other records, and a search can find names that only contain this one.
        if (there.Body.Items().FirstOrDefault(domain => domain.Text("domain") == name && domain.IsTrue("automatic_security"))
            is { ValueKind: JsonValueKind.Object } found)
        {
            return Read(found, null);
        }

        var made = await OkAsync(HttpMethod.Post, "v3/whitelabel/domains", new { domain = name, automatic_security = true, @default = false }, cancellationToken);
        return Read(made.Body, null) with { IsOurs = true };
    }

    public async Task<ProviderDomain?> DomainAsync(string id, string name, bool again, CancellationToken cancellationToken)
    {
        var path = "v3/whitelabel/domains/" + Uri.EscapeDataString(id);
        var answer = await _http.CallAsync(HttpMethod.Get, path, null, cancellationToken);
        if (answer.Status is HttpStatusCode.NotFound)
        {
            return null;
        }

        var domain = Read(Ok(answer).Body, null);
        if (!again && domain.IsVerified)
        {
            return domain;
        }

        // Only this makes it look. Reading the domain gives what it saw the last time.
        var seen = (await OkAsync(HttpMethod.Post, path + "/validate", null, cancellationToken)).Body;
        var reasons = seen.At("validation_results") is { ValueKind: JsonValueKind.Object } results
            ? string.Join(" ", results.EnumerateObject().Select(part => part.Value.Text("reason")).OfType<string>())
            : null;
        return domain with { IsVerified = seen.IsTrue("valid"), Problem = ProviderEvents.Short(reasons) };
    }

    public Task RemoveDomainAsync(string id, CancellationToken cancellationToken) => RemoveAsync("v3/whitelabel/domains/" + Uri.EscapeDataString(id), cancellationToken);

    public async Task<ProviderHook> AddHookAsync(Uri url, string secret, CancellationToken cancellationToken)
    {
        var made = await OkAsync(HttpMethod.Post, "v3/user/webhooks/event/settings", new
        {
            enabled = true,
            url = url.AbsoluteUri,
            friendly_name = "Runova Mail",
            delivered = true,
            bounce = true,
            dropped = true,
            deferred = true,
            spam_report = true,
            processed = false,
            open = false,
            click = false,
            unsubscribe = false,
            group_unsubscribe = false,
            group_resubscribe = false,
        }, cancellationToken);
        var id = made.Text("id") ?? throw _http.NotUnderstood();
        try
        {
            var signed = await OkAsync(HttpMethod.Patch, "v3/user/webhooks/event/settings/signed/" + Uri.EscapeDataString(id), new { enabled = true }, cancellationToken);
            return new ProviderHook(id, signed.Text("public_key") ?? throw _http.NotUnderstood());
        }
        catch (ProviderException)
        {
            // Without a signature its events are worth nothing.
            await RemoveHookAsync(id, cancellationToken);
            throw;
        }
    }

    public Task RemoveHookAsync(string id, CancellationToken cancellationToken) =>
        RemoveAsync("v3/user/webhooks/event/settings/" + Uri.EscapeDataString(id), cancellationToken);

    /// <summary>Signed with a key of SendGrid's own. The <paramref name="secret"/> is its public half.</summary>
    public IReadOnlyList<ProviderEvent>? ReadEvents(IHeaderDictionary headers, byte[] body, string secret) =>
        IsSigned(headers, body, secret) ? [.. ProviderEvents.Parse(body).Items().Select(EventOf).OfType<ProviderEvent>()] : null;

    private static bool IsSigned(IHeaderDictionary headers, byte[] body, string publicKey)
    {
        try
        {
            using var key = ECDsa.Create();
            key.ImportSubjectPublicKeyInfo(Convert.FromBase64String(publicKey), out _);
            byte[] signed = [.. Encoding.UTF8.GetBytes(headers["X-Twilio-Email-Event-Webhook-Timestamp"].ToString()), .. body];
            return key.VerifyData(
                signed, Convert.FromBase64String(headers["X-Twilio-Email-Event-Webhook-Signature"].ToString()),
                HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        }
        catch (Exception error) when (error is FormatException or CryptographicException)
        {
            return false;
        }
    }

    private static ProviderEvent? EventOf(JsonElement said)
    {
        var words = said.Text("reason") ?? said.Text("response");
        var (state, detail) = said.Text("event") switch
        {
            "delivered" => (RecipientStates.Delivered, null),
            "deferred" => (RecipientStates.Delayed, words ?? "The other server does not take it yet."),
            "bounce" => (RecipientStates.Bounced, words ?? "The other server refused it."),
            "dropped" => (RecipientStates.Bounced, words ?? "SendGrid did not send it."),
            "spamreport" => (RecipientStates.Complained, "They marked it as spam."),
            _ => (null, null),
        };
        // Its name starts with the one it gave when it took the message.
        return state is null ? null : new ProviderEvent(
            ProviderEvents.Id(said.Text(SendArgument)), said.Text("sg_message_id")?.Split('.')[0], said.Text("email"), state, ProviderEvents.Short(detail));
    }

    private async Task<ProviderAnswer> OkAsync(HttpMethod method, string path, object? body, CancellationToken cancellationToken) =>
        Ok(await _http.CallAsync(method, path, body, cancellationToken));

    private ProviderAnswer Ok(ProviderAnswer answer) => answer.IsOk
        ? answer
        : throw _http.Refusal(answer, string.Join(" ", answer.Body.Items("errors").Select(error => error.Text("message")).OfType<string>()));

    private async Task RemoveAsync(string path, CancellationToken cancellationToken)
    {
        var answer = await _http.CallAsync(HttpMethod.Delete, path, null, cancellationToken);
        if (answer.Status is not HttpStatusCode.NotFound)
        {
            Ok(answer);
        }
    }

    private ProviderDomain Read(JsonElement domain, string? problem)
    {
        var records = domain.At("dns") is { ValueKind: JsonValueKind.Object } dns
            ? dns.EnumerateObject().Select(part => part.Value)
                .Where(record => record.Text("host") is not null && record.Text("data") is not null)
                .Select(record => new ProviderRecord(
                    (record.Text("type") ?? "cname").ToUpperInvariant(), record.Text("host")!.TrimEnd('.').ToLowerInvariant(), record.Text("data")!.TrimEnd('.')))
                .ToList()
            : [];
        return new ProviderDomain(domain.Text("id") ?? throw _http.NotUnderstood(), domain.IsTrue("valid"), records, problem);
    }
}
