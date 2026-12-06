using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Runova.Website.Api.Email;
using Runova.Website.Core.Email;
using Runova.Website.Data;
using Runova.Website.Data.Email;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Accounts;

/// <summary>
/// The outbox with Email__Provider set to Brevo, behind a fake api.brevo.com, and the start guard
/// that keeps production from running without the chosen provider's key.
/// </summary>
public sealed class BrevoOutboxTests(PostgresFixture postgres) : IAsyncLifetime
{
    private const string Key = "xkeysib-outbox-test";
    private readonly FakeBrevo _brevo = new();
    private readonly FakeSendGrid _sendGrid = new();
    private string _connection = null!;
    private WebsiteApiFactory _factory = null!;

    public async ValueTask InitializeAsync()
    {
        _connection = await postgres.CreateDatabaseAsync();
        _factory = Factory(new() { ["Email:Provider"] = "Brevo", ["Email:BrevoApiKey"] = Key, ["Email:SendGridApiKey"] = "SG.unused" });
    }

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    [Theory]
    [InlineData("Brevo")]
    [InlineData("brevo")]
    public void Email_Provider_Brevo_sends_through_Brevo(string provider)
    {
        using var factory = new WebsiteApiFactory(_connection, settings: new Dictionary<string, string> { ["Email:Provider"] = provider });
        using var scope = factory.Services.CreateScope();

        Assert.IsType<BrevoEmailTransport>(scope.ServiceProvider.GetRequiredService<IEmailTransport>());
    }

    [Fact]
    public void Email_Provider_SendGrid_sends_through_SendGrid()
    {
        using var factory = new WebsiteApiFactory(_connection, settings: new Dictionary<string, string> { ["Email:Provider"] = "SendGrid" });
        using var scope = factory.Services.CreateScope();

        Assert.IsType<SendGridEmailTransport>(scope.ServiceProvider.GetRequiredService<IEmailTransport>());
    }

    [Fact]
    public async Task A_queued_email_goes_to_Brevo_only_and_is_marked_sent()
    {
        var id = await QueueAsync(_factory);

        await RunJobAsync(_factory);

        var request = Assert.Single(_brevo.Requests);
        Assert.Equal(Key, request.Headers["api-key"]);
        Assert.Equal("VerifyEmail", Assert.Single(request.Json.GetProperty("tags").EnumerateArray()).GetString());
        Assert.Empty(_sendGrid.Requests);
        var message = await ReadAsync(id);
        Assert.NotNull(message.SentAt);
        Assert.Null(message.TextBody);
        Assert.Null(message.LastError);
    }

    [Fact]
    public async Task A_Brevo_error_keeps_the_email_queued_with_the_reason()
    {
        _brevo.Answers(HttpStatusCode.Unauthorized, "Key not found");
        var id = await QueueAsync(_factory);

        await RunJobAsync(_factory);

        var message = await ReadAsync(id);
        Assert.Null(message.SentAt);
        Assert.Equal(1, message.Attempts);
        Assert.Contains("Brevo answered 401: Key not found", message.LastError, StringComparison.Ordinal);
        Assert.DoesNotContain(Key, message.LastError, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Without_a_Brevo_key_the_email_waits_even_with_a_SendGrid_key()
    {
        using var unconfigured = Factory(new() { ["Email:Provider"] = "Brevo", ["Email:SendGridApiKey"] = "SG.unused" });
        var id = await QueueAsync(unconfigured);

        await RunJobAsync(unconfigured);

        Assert.Empty(_brevo.Requests);
        Assert.Empty(_sendGrid.Requests);
        var waiting = await ReadAsync(id);
        Assert.Null(waiting.SentAt);
        Assert.Equal(0, waiting.Attempts);
        Assert.Contains("Email__BrevoApiKey", waiting.LastError, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Brevo", "Email:SendGridApiKey", "SG.only-the-other-one", "Email__BrevoApiKey")]
    [InlineData("SendGrid", "Email:BrevoApiKey", "xkeysib-only-the-other-one", "Email__SendGridApiKey")]
    public void A_required_email_setup_will_not_start_without_the_chosen_providers_key(string provider, string otherSetting, string otherKey, string named)
    {
        using var factory = Factory(new() { ["Email:Required"] = "true", ["Email:Provider"] = provider, [otherSetting] = otherKey });

        var error = Assert.Throws<OptionsValidationException>(() => factory.Services);

        Assert.Contains(named, error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain(otherKey, error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_required_email_setup_starts_with_the_chosen_providers_key()
    {
        using var factory = Factory(new() { ["Email:Required"] = "true", ["Email:Provider"] = "Brevo", ["Email:BrevoApiKey"] = Key });

        Assert.NotNull(factory.Services);
    }

    private WebsiteApiFactory Factory(Dictionary<string, string> settings) =>
        new(_connection, settings: settings, services: s =>
        {
            _brevo.Register(s);
            _sendGrid.Register(s);
        });

    private static async Task<long> QueueAsync(WebsiteApiFactory factory)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var message = scope.ServiceProvider.GetRequiredService<EmailOutbox>()
            .Add("sam@example.test", new EmailContent("VerifyEmail", "Confirm your email", "Text body", "<p>Html body</p>"));
        await db.SaveChangesAsync(TestContext.Current.CancellationToken);
        return message.Id;
    }

    private static async Task RunJobAsync(WebsiteApiFactory factory)
    {
        using var scope = factory.Services.CreateScope();
        await scope.ServiceProvider.GetRequiredService<EmailOutboxJob>().RunAsync(TestContext.Current.CancellationToken);
    }

    private async Task<EmailMessage> ReadAsync(long id)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        return await db.EmailMessages.AsNoTracking().SingleAsync(m => m.Id == id, TestContext.Current.CancellationToken);
    }
}
