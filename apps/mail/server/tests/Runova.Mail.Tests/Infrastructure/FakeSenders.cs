using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>
/// Resend, SendGrid and Brevo as far as the mail server uses them, with accounts that keep domains,
/// hooks and messages. Paths, fields and error texts are those of their own documentation and SDKs.
/// </summary>
internal sealed class FakeSenders : HttpMessageHandler
{
    public const string ResendKey = "re_test_0123456789abcdef";
    public const string SendGridKey = "SG.test-0123456789abcdef";
    public const string BrevoKey = "xkeysib-test-0123456789abcdef";

    /// <summary>The secret Resend gives for its hook: "whsec_" and 24 bytes.</summary>
    public const string ResendSigning = "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYX";

    private readonly Lock _lock = new();
    private readonly ECDsa _sendGridKey = ECDsa.Create(ECCurve.NamedCurves.nistP256);
    private readonly Dictionary<string, string> _seen = [];
    private int _ids;

    public sealed record Mail(string Provider, string Id, JsonElement Body, string? Key);

    public sealed record Hook(string Provider, string Id, string Url, JsonElement Body);

    public sealed class Domain(string provider, string id, string name)
    {
        public string Provider { get; } = provider;

        public string Id { get; } = id;

        public string Name { get; } = name;

        /// <summary>The provider sees its DNS records.</summary>
        public bool Verified { get; set; }

        public int Asked { get; set; }
    }

    public List<Mail> Sent { get; } = [];

    public List<Hook> Hooks { get; } = [];

    public List<Domain> Domains { get; } = [];

    public List<string> Requests { get; } = [];

    /// <summary>Answers instead of the real one, for calls whose "METHOD path" has the text. Once each.</summary>
    public List<(string Call, Func<HttpResponseMessage> Answer)> Instead { get; } = [];

    /// <summary>Takes the message and then breaks the connection, this many times.</summary>
    public int LoseAnswers { get; set; }

    /// <summary>Set to keep every message waiting for it.</summary>
    public Task? Hold { get; set; }

    /// <summary>Keys that were taken back.</summary>
    public HashSet<string> BadKeys { get; } = [];

    /// <summary>Records of a new domain count as seen when the provider looks.</summary>
    public bool SeesRecords { get; set; } = true;

    /// <summary>Brevo refuses headers it does not know, as its documentation hints it may.</summary>
    public bool RefusesHeaders { get; set; }

    public string SendGridPublicKey => Convert.ToBase64String(_sendGridKey.ExportSubjectPublicKeyInfo());

    public static HttpResponseMessage Json(HttpStatusCode status, object body) =>
        new(status) { Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json") };

    /// <summary>What a provider sends to the hook, signed as it does.</summary>
    public HttpRequestMessage Event(string provider, string path, string body, string? brevoSecret = null)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        switch (provider)
        {
            case "resend":
                var key = Convert.FromBase64String(ResendSigning["whsec_".Length..]);
                request.Headers.Add("svix-id", "msg_1");
                request.Headers.Add("svix-timestamp", "1786611600");
                // Svix sends one for each secret that is valid at the moment.
                request.Headers.Add("svix-signature", "v1,AAAA v1," + Convert.ToBase64String(HMACSHA256.HashData(key, Encoding.UTF8.GetBytes("msg_1.1786611600." + body))));
                break;
            case "sendgrid":
                request.Headers.Add("X-Twilio-Email-Event-Webhook-Timestamp", "1786611600");
                request.Headers.Add("X-Twilio-Email-Event-Webhook-Signature", Convert.ToBase64String(
                    _sendGridKey.SignData(Encoding.UTF8.GetBytes("1786611600" + body), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence)));
                break;
            default:
                request.Headers.Add("X-Runova-Secret", brevoSecret ?? Hooks.Single(h => h.Provider == "brevo").Body.GetProperty("headers")[0].GetProperty("value").GetString());
                break;
        }

        return request;
    }

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var text = request.Content is null ? "{}" : await request.Content.ReadAsStringAsync(cancellationToken);
        var body = JsonSerializer.Deserialize<JsonElement>(text);
        var path = request.RequestUri!.AbsolutePath;
        var call = $"{request.Method} {path}";
        var sends = call is "POST /emails" or "POST /v3/mail/send" or "POST /v3/smtp/email";
        if (sends && Hold is { } hold)
        {
            await hold.WaitAsync(cancellationToken);
        }

        lock (_lock)
        {
            Requests.Add(call);
            var instead = Instead.FindIndex(one => call.Contains(one.Call, StringComparison.Ordinal));
            if (instead >= 0)
            {
                var answer = Instead[instead].Answer;
                Instead.RemoveAt(instead);
                return answer();
            }

            var response = request.RequestUri.Host switch
            {
                "api.resend.com" => Resend(request, path, body),
                "api.sendgrid.com" => SendGrid(request, path, body),
                "api.brevo.com" => Brevo(request, path["/v3".Length..], body),
                var host => throw new InvalidOperationException($"Nothing should call {host}."),
            };
            if (sends && LoseAnswers > 0)
            {
                LoseAnswers--;
                throw new HttpRequestException(HttpRequestError.ResponseEnded, "The answer never came.");
            }

            return response;
        }
    }

    protected override void Dispose(bool disposing)
    {
        _sendGridKey.Dispose();
        base.Dispose(disposing);
    }

    private static bool Has(AuthenticationHeaderValue? header, string key) => header is { Scheme: "Bearer" } && header.Parameter == key;

    private string NewId(string prefix) => $"{prefix}{++_ids}";

    private Domain? Find(string provider, string idOrName) => Domains.Find(d => d.Provider == provider && (d.Id == idOrName || d.Name == idOrName));

    private Domain Look(Domain domain)
    {
        domain.Asked++;
        domain.Verified |= SeesRecords;
        return domain;
    }

    private HttpResponseMessage Resend(HttpRequestMessage request, string path, JsonElement body)
    {
        static HttpResponseMessage No(HttpStatusCode status, string name, string message) => Json(status, new { statusCode = (int)status, name, message });
        if (!Has(request.Headers.Authorization, ResendKey) || BadKeys.Contains(ResendKey))
        {
            return No(HttpStatusCode.Forbidden, "invalid_api_key", "API key is invalid");
        }

        object Shown(Domain domain) => new
        {
            id = domain.Id,
            name = domain.Name,
            status = domain.Verified ? "verified" : "pending",
            records = new object[]
            {
                new { record = "SPF", name = "send", type = "MX", ttl = "Auto", status = "pending", value = "feedback-smtp.us-east-1.amazonses.com", priority = 10 },
                new { record = "SPF", name = "send", type = "TXT", ttl = "Auto", status = "pending", value = "\"v=spf1 include:amazonses.com ~all\"" },
                new { record = "DKIM", name = "resend._domainkey", type = "TXT", ttl = "Auto", status = "pending", value = "p=RESENDKEY" },
                new { record = "Receiving", name = domain.Name, type = "MX", ttl = "Auto", status = "pending", value = "inbound-smtp.amazonaws.com", priority = 10 },
                // The same under a label that is one for sending.
                new { record = "SPF", name = domain.Name, type = "MX", ttl = "Auto", status = "pending", value = "mx.elsewhere.example", priority = 10 },
            },
        };
        var parts = path.Trim('/').Split('/');
        switch (request.Method.Method, parts)
        {
            case ("POST", ["emails"]):
                var key = request.Headers.GetValues("Idempotency-Key").Single();
                if (_seen.TryGetValue(key, out var known))
                {
                    return Json(HttpStatusCode.OK, new { id = known });
                }

                _seen[key] = NewId("resend-mail-");
                Sent.Add(new Mail("resend", _seen[key], body, key));
                return Json(HttpStatusCode.OK, new { id = _seen[key] });
            case ("GET", ["domains"]):
                return Json(HttpStatusCode.OK, new { @object = "list", has_more = false, data = Domains.Where(d => d.Provider == "resend").Select(Shown) });
            case ("POST", ["domains"]):
                var made = new Domain("resend", NewId("resend-domain-"), body.GetProperty("name").GetString()!);
                Domains.Add(made);
                return Json(HttpStatusCode.Created, Shown(made));
            case ("GET", ["domains", var id]):
                return Find("resend", id) is { } domain ? Json(HttpStatusCode.OK, Shown(domain)) : No(HttpStatusCode.NotFound, "not_found", "Domain not found");
            case ("POST", ["domains", var id, "verify"]):
                return Find("resend", id) is { } asked ? Json(HttpStatusCode.OK, new { @object = "domain", id = Look(asked).Id }) : No(HttpStatusCode.NotFound, "not_found", "Domain not found");
            case ("DELETE", ["domains", var id]):
                return Domains.RemoveAll(d => d.Id == id) > 0 ? Json(HttpStatusCode.OK, new { deleted = true }) : No(HttpStatusCode.NotFound, "not_found", "Domain not found");
            case ("GET", ["webhooks"]):
                return Json(HttpStatusCode.OK, new { data = Array.Empty<object>() });
            case ("POST", ["webhooks"]):
                Hooks.Add(new Hook("resend", NewId("resend-hook-"), body.GetProperty("endpoint").GetString()!, body));
                return Json(HttpStatusCode.Created, new { id = Hooks[^1].Id, signing_secret = ResendSigning });
            case ("DELETE", ["webhooks", var id]):
                return Hooks.RemoveAll(h => h.Id == id) > 0 ? Json(HttpStatusCode.OK, new { deleted = true }) : No(HttpStatusCode.NotFound, "not_found", "Webhook not found");
            default:
                throw new InvalidOperationException($"Resend has no {request.Method} {path}.");
        }
    }

    private HttpResponseMessage SendGrid(HttpRequestMessage request, string path, JsonElement body)
    {
        static HttpResponseMessage No(HttpStatusCode status, string message) => Json(status, new { errors = new[] { new { message, field = (string?)null } } });
        if (!Has(request.Headers.Authorization, SendGridKey) || BadKeys.Contains(SendGridKey))
        {
            return No(HttpStatusCode.Unauthorized, "The provided authorization grant is invalid, expired, or revoked");
        }

        object Shown(Domain domain) => new
        {
            id = int.Parse(domain.Id, System.Globalization.CultureInfo.InvariantCulture),
            domain = domain.Name,
            automatic_security = true,
            valid = domain.Verified,
            dns = new
            {
                mail_cname = new { valid = domain.Verified, type = "cname", host = "em1." + domain.Name, data = "u1.wl.sendgrid.net" },
                dkim1 = new { valid = domain.Verified, type = "cname", host = "s1._domainkey." + domain.Name, data = "s1.domainkey.u1.wl.sendgrid.net" },
                dkim2 = new { valid = domain.Verified, type = "cname", host = "s2._domainkey." + domain.Name, data = "s2.domainkey.u1.wl.sendgrid.net" },
            },
        };
        switch (request.Method.Method, path["/v3/".Length..].Split('/'))
        {
            case ("GET", ["scopes"]):
                return Json(HttpStatusCode.OK, new { scopes = new[] { "mail.send", "whitelabel.create" } });
            case ("POST", ["mail", "send"]):
                Sent.Add(new Mail("sendgrid", NewId("sendgrid-mail-"), body, null));
                var accepted = new HttpResponseMessage(HttpStatusCode.Accepted);
                accepted.Headers.Add("X-Message-Id", Sent[^1].Id);
                return accepted;
            case ("GET", ["whitelabel", "domains"]):
                return Json(HttpStatusCode.OK, Domains.Where(d => d.Provider == "sendgrid").Select(Shown));
            case ("POST", ["whitelabel", "domains"]):
                var made = new Domain("sendgrid", NewId(string.Empty), body.GetProperty("domain").GetString()!);
                Domains.Add(made);
                return Json(HttpStatusCode.Created, Shown(made));
            case ("GET", ["whitelabel", "domains", var id]):
                return Find("sendgrid", id) is { } domain ? Json(HttpStatusCode.OK, Shown(domain)) : No(HttpStatusCode.NotFound, "not found");
            case ("POST", ["whitelabel", "domains", var id, "validate"]):
                var valid = Look(Find("sendgrid", id)!).Verified;
                return Json(HttpStatusCode.OK, new
                {
                    id = 1,
                    valid,
                    validation_results = new { dkim1 = new { valid, reason = valid ? null : "Expected CNAME for \"s1._domainkey\" to match \"s1.domainkey.u1.wl.sendgrid.net\"." } },
                });
            case ("DELETE", ["whitelabel", "domains", var id]):
                return Domains.RemoveAll(d => d.Id == id) > 0 ? new HttpResponseMessage(HttpStatusCode.NoContent) : No(HttpStatusCode.NotFound, "not found");
            case ("GET", ["user", "webhooks", "event", "settings", "all"]):
                return Json(HttpStatusCode.OK, new { webhooks = Array.Empty<object>() });
            case ("POST", ["user", "webhooks", "event", "settings"]):
                Hooks.Add(new Hook("sendgrid", NewId("sendgrid-hook-"), body.GetProperty("url").GetString()!, body));
                return Json(HttpStatusCode.Created, new { id = Hooks[^1].Id });
            case ("PATCH", ["user", "webhooks", "event", "settings", "signed", var id]):
                return Json(HttpStatusCode.OK, new { id, public_key = SendGridPublicKey });
            case ("DELETE", ["user", "webhooks", "event", "settings", var id]):
                return Hooks.RemoveAll(h => h.Id == id) > 0 ? new HttpResponseMessage(HttpStatusCode.NoContent) : No(HttpStatusCode.NotFound, "not found");
            default:
                throw new InvalidOperationException($"SendGrid has no {request.Method} {path}.");
        }
    }

    private HttpResponseMessage Brevo(HttpRequestMessage request, string path, JsonElement body)
    {
        static HttpResponseMessage No(HttpStatusCode status, string code, string message) => Json(status, new { code, message });
        if (!request.Headers.TryGetValues("api-key", out var keys) || keys.Single() != BrevoKey || BadKeys.Contains(BrevoKey))
        {
            return No(HttpStatusCode.Unauthorized, "unauthorized", "Key not found");
        }

        switch (request.Method.Method, path.Trim('/').Split('/'))
        {
            case ("GET", ["account"]):
                return Json(HttpStatusCode.OK, new { email = "owner@example.com" });
            case ("POST", ["smtp", "email"]):
                var headers = JsonNode.Parse(body.GetProperty("headers").GetRawText())!.AsObject();
                var key = headers["idempotencyKey"]!.GetValue<string>();
                if (RefusesHeaders && headers.Count > 1)
                {
                    return No(HttpStatusCode.BadRequest, "invalid_parameter", "Unsupported header: References");
                }

                if (_seen.ContainsKey(key))
                {
                    return No(HttpStatusCode.BadRequest, "duplicate_parameter", "idempotencyKey was used already");
                }

                _seen[key] = $"<{NewId("brevo-mail-")}@smtp-relay.mailin.fr>";
                Sent.Add(new Mail("brevo", _seen[key], body, key));
                return Json(HttpStatusCode.Created, new { messageId = _seen[key] });
            case ("GET", ["senders", "domains"]):
                return Json(HttpStatusCode.OK, new { domains = Array.Empty<object>() });
            case ("POST", ["senders", "domains"]):
                Domains.Add(new Domain("brevo", NewId("brevo-domain-"), body.GetProperty("name").GetString()!));
                return Json(HttpStatusCode.Created, new { id = Domains[^1].Id });
            case ("GET", ["senders", "domains", var name]):
                return Find("brevo", name) is not { } domain
                    ? No(HttpStatusCode.NotFound, "document_not_found", "Domain not found")
                    : Json(HttpStatusCode.OK, new
                    {
                        domain = name,
                        verified = domain.Verified,
                        authenticated = domain.Verified,
                        dns_records = new
                        {
                            dkim_record = new { type = "TXT", value = "k=rsa;p=BREVOKEY", host_name = "mail._domainkey", status = domain.Verified },
                            brevo_code = new { type = "TXT", value = "brevo-code:1234", host_name = "@", status = domain.Verified },
                            dmarc_record = new { type = "TXT", value = "v=DMARC1; p=none; rua=mailto:rua@dmarc.brevo.com", host_name = "_dmarc", status = domain.Verified },
                        },
                    });
            case ("PUT", ["senders", "domains", var name, "authenticate"]):
                if (Find("brevo", name) is not { } asked)
                {
                    return No(HttpStatusCode.NotFound, "document_not_found", "Domain not found");
                }

                return Look(asked).Verified ? Json(HttpStatusCode.OK, new { domain_name = name }) : No(HttpStatusCode.BadRequest, "invalid_parameter", "Domain is not found or not verified");
            case ("DELETE", ["senders", "domains", var name]):
                return Domains.RemoveAll(d => d.Provider == "brevo" && d.Name == name) > 0
                    ? new HttpResponseMessage(HttpStatusCode.NoContent)
                    : No(HttpStatusCode.NotFound, "document_not_found", "Domain not found");
            case ("POST", ["webhooks"]):
                Hooks.Add(new Hook("brevo", NewId(string.Empty), body.GetProperty("url").GetString()!, body));
                return Json(HttpStatusCode.Created, new { id = int.Parse(Hooks[^1].Id, System.Globalization.CultureInfo.InvariantCulture) });
            case ("DELETE", ["webhooks", var id]):
                return Hooks.RemoveAll(h => h.Provider == "brevo" && h.Id == id) > 0
                    ? new HttpResponseMessage(HttpStatusCode.NoContent)
                    : No(HttpStatusCode.NotFound, "document_not_found", "Webhook not found");
            default:
                throw new InvalidOperationException($"Brevo has no {request.Method} {path}.");
        }
    }
}
