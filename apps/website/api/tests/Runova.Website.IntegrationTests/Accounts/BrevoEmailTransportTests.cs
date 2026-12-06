using System.Net;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Runova.Website.Api.Email;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Accounts;

/// <summary>The Brevo transport against a fake api.brevo.com. No database needed.</summary>
public sealed class BrevoEmailTransportTests
{
    private const string Key = "xkeysib-test-key-never-shown";
    private readonly FakeBrevo _brevo = new();

    private static readonly OutgoingEmail _email = new(
        "sam@example.test", "VerifyEmail", "Confirm your email", "Open https://runovahq.com/x?token=1", "<p><a href=\"https://runovahq.com/x?token=1\">Confirm</a></p>");

    [Fact]
    public async Task It_posts_to_the_transactional_email_endpoint_with_the_key_in_the_api_key_header()
    {
        await SendAsync(_email);

        var request = Assert.Single(_brevo.Requests);
        Assert.Equal(HttpMethod.Post, request.Method);
        Assert.Equal(new Uri("https://api.brevo.com/v3/smtp/email"), request.Uri);
        Assert.Equal(Key, request.Headers["api-key"]);
        Assert.Null(request.Authorization);
        Assert.Equal("application/json", request.ContentType);
    }

    [Fact]
    public async Task The_body_names_the_recipient_sender_subject_contents_and_kind()
    {
        await SendAsync(_email, o =>
        {
            o.From = "hello@runovahq.com";
            o.FromName = "Runova team";
        });

        var body = Assert.Single(_brevo.Requests).Json;
        Assert.Equal("sam@example.test", Assert.Single(body.GetProperty("to").EnumerateArray()).GetProperty("email").GetString());
        Assert.Equal("hello@runovahq.com", body.GetProperty("sender").GetProperty("email").GetString());
        Assert.Equal("Runova team", body.GetProperty("sender").GetProperty("name").GetString());
        Assert.Equal("Confirm your email", body.GetProperty("subject").GetString());
        Assert.Equal(_email.TextBody, body.GetProperty("textContent").GetString());
        Assert.Equal(_email.HtmlBody, body.GetProperty("htmlContent").GetString());
        Assert.Equal(["VerifyEmail"], body.GetProperty("tags").EnumerateArray().Select(t => t.GetString()));
    }

    [Fact]
    public async Task An_email_without_html_sends_only_the_text()
    {
        await SendAsync(_email with { HtmlBody = null });

        var body = Assert.Single(_brevo.Requests).Json;
        Assert.Equal(_email.TextBody, body.GetProperty("textContent").GetString());
        Assert.False(body.TryGetProperty("htmlContent", out _));
    }

    [Fact]
    public async Task A_refusal_throws_with_the_status_and_what_Brevo_said_but_not_the_key()
    {
        _brevo.Answers(HttpStatusCode.BadRequest, "Sender is not valid. Validate your sender or authenticate your domain.");

        var error = await Assert.ThrowsAsync<HttpRequestException>(() => SendAsync(_email));

        Assert.Equal(HttpStatusCode.BadRequest, error.StatusCode);
        Assert.Contains("Brevo", error.Message, StringComparison.Ordinal);
        Assert.Contains("400", error.Message, StringComparison.Ordinal);
        Assert.Contains("Sender is not valid", error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(Key, error.Message, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    public async Task Without_a_key_it_refuses_and_calls_nobody(string? key)
    {
        var error = await Assert.ThrowsAsync<EmailNotConfiguredException>(() => SendAsync(_email, o => o.BrevoApiKey = key));

        Assert.Contains("Email__BrevoApiKey", error.Message, StringComparison.Ordinal);
        Assert.Empty(_brevo.Requests);
    }

    [Fact]
    public async Task A_SendGrid_key_alone_is_not_enough()
    {
        var error = await Assert.ThrowsAsync<EmailNotConfiguredException>(() => SendAsync(_email, o =>
        {
            o.BrevoApiKey = null;
            o.SendGridApiKey = "SG.some-key";
        }));

        Assert.Contains("Email__BrevoApiKey", error.Message, StringComparison.Ordinal);
        Assert.Empty(_brevo.Requests);
    }

    private async Task SendAsync(OutgoingEmail email, Action<EmailOptions>? configure = null)
    {
        var options = new EmailOptions { Provider = EmailProvider.Brevo, BrevoApiKey = Key };
        configure?.Invoke(options);
        using var http = new HttpClient(_brevo.Handler());
        BrevoEmailTransport.Configure(http);
        var transport = new BrevoEmailTransport(http, Options.Create(options), NullLogger<BrevoEmailTransport>.Instance);
        await transport.SendAsync(email, TestContext.Current.CancellationToken);
    }
}
