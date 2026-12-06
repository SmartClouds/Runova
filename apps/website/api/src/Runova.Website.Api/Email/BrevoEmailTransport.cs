using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace Runova.Website.Api.Email;

/// <summary>
/// Sends through Brevo's transactional email API (POST /v3/smtp/email). Brevo can not turn click
/// tracking off per email, so it has to be off in the Brevo account (Transactional, Settings),
/// or it rewrites the one-time links in verify and reset emails. With no API key it refuses, so
/// messages stay queued.
/// </summary>
internal sealed partial class BrevoEmailTransport(HttpClient http, IOptions<EmailOptions> options, ILogger<BrevoEmailTransport> logger) : IEmailTransport
{
    public const string SendPath = "v3/smtp/email";

    private static readonly JsonSerializerOptions _json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    public static void Configure(HttpClient http)
    {
        http.BaseAddress = new Uri("https://api.brevo.com/");
        http.Timeout = TimeSpan.FromSeconds(30);
    }

    public async Task SendAsync(OutgoingEmail email, CancellationToken cancellationToken)
    {
        var settings = options.Value;
        if (string.IsNullOrWhiteSpace(settings.BrevoApiKey))
        {
            LogNotConfigured(logger);
            throw new EmailNotConfiguredException("Email is not configured. Set Email__BrevoApiKey.");
        }

        var body = new SendEmail(
            new Address(settings.From, settings.FromName),
            [new Address(email.To, null)],
            email.Subject,
            email.TextBody,
            email.HtmlBody,
            [email.Kind]);

        using var request = new HttpRequestMessage(HttpMethod.Post, SendPath)
        {
            Content = JsonContent.Create(body, options: _json),
        };
        request.Headers.Add("api-key", settings.BrevoApiKey);

        using var response = await http.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            var reason = await ReasonAsync(response, cancellationToken);
            throw new HttpRequestException($"Brevo answered {(int)response.StatusCode}: {reason}", null, response.StatusCode);
        }
    }

    /// <summary>What Brevo's <c>message</c> says, or the start of whatever else it sent.</summary>
    private static async Task<string> ReasonAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var text = await response.Content.ReadAsStringAsync(cancellationToken);
        try
        {
            using var json = JsonDocument.Parse(text);
            if (json.RootElement.ValueKind == JsonValueKind.Object
                && json.RootElement.TryGetProperty("message", out var message)
                && message.GetString() is { Length: > 0 } said)
            {
                return said;
            }
        }
        catch (JsonException)
        {
            // Not JSON, so the raw text below says what there is to say.
        }

        return text.Length <= 200 ? text : text[..200];
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "An email is waiting, but Email__BrevoApiKey is not set, so it stays queued")]
    private static partial void LogNotConfigured(ILogger logger);

    // The send request, in Brevo's camelCase names.
    private sealed record SendEmail(
        Address Sender,
        IReadOnlyList<Address> To,
        string Subject,
        string TextContent,
        string? HtmlContent,
        IReadOnlyList<string> Tags);

    private sealed record Address(string Email, string? Name);
}
