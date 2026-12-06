using Hangfire;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Runova.Website.Core.Email;
using Runova.Website.Data;
using Runova.Website.Data.Email;

namespace Runova.Website.Api.Email;

/// <summary>The service that sends the API's emails, chosen with <c>Email__Provider</c>.</summary>
internal enum EmailProvider
{
    SendGrid,
    Brevo,
}

/// <summary>
/// Email settings, from <c>Email__*</c>. <see cref="Provider"/> picks SendGrid or Brevo, and only
/// that one's key is used. With no key for it the API keeps emails queued and logs that it can not
/// send. The From address, or its domain, has to be verified with the provider.
/// </summary>
internal sealed class EmailOptions
{
    public EmailProvider Provider { get; set; } = EmailProvider.SendGrid;

    /// <summary>A SendGrid API key. Mail Send is the only permission it needs.</summary>
    public string? SendGridApiKey { get; set; }

    /// <summary>A Brevo API key (Settings, SMTP and API, API keys).</summary>
    public string? BrevoApiKey { get; set; }

    public string From { get; set; } = "no-reply@runovahq.com";

    public string FromName { get; set; } = "Runova";

    /// <summary>SendGrid checks each email and answers as usual but delivers none. For staging. Brevo has no such mode.</summary>
    public bool SandboxMode { get; set; }

    /// <summary>
    /// The API refuses to start when the chosen provider has no key. Production sets it, so a
    /// deploy that forgot the key stops and names it rather than taking sign-ups that never get
    /// their verify email.
    /// </summary>
    public bool Required { get; set; }

    /// <summary>The key of the chosen provider, or null.</summary>
    public string? ActiveApiKey => Provider == EmailProvider.Brevo ? BrevoApiKey : SendGridApiKey;

    /// <summary>The setting that holds the chosen provider's key, as an environment variable.</summary>
    public string ActiveKeySetting => Provider == EmailProvider.Brevo ? "Email__BrevoApiKey" : "Email__SendGridApiKey";
}

/// <summary>One email on its way out.</summary>
/// <remarks><paramref name="Kind"/> goes to the provider as a category (SendGrid) or tag (Brevo), which splits its stats by kind of email.</remarks>
internal sealed record OutgoingEmail(string To, string Kind, string Subject, string TextBody, string? HtmlBody);

/// <summary>
/// The transport has nothing to send with, such as no API key. Unlike a failed send it is not the
/// email's fault, so the outbox keeps the email waiting without counting a try.
/// </summary>
internal sealed class EmailNotConfiguredException(string message) : InvalidOperationException(message);

/// <summary>Hands an email to SendGrid or Brevo. Tests swap in a fake.</summary>
internal interface IEmailTransport
{
    Task SendAsync(OutgoingEmail email, CancellationToken cancellationToken);
}

internal static class EmailSetup
{
    public static IServiceCollection AddWebsiteEmail(this IServiceCollection services)
    {
        services.AddOptions<EmailOptions>().BindConfiguration("Email").ValidateOnStart();
        services.AddSingleton<IValidateOptions<EmailOptions>, RequiredEmailKey>();
        services.AddHttpClient<SendGridEmailTransport>(SendGridEmailTransport.Configure);
        services.AddHttpClient<BrevoEmailTransport>(BrevoEmailTransport.Configure);
        services.AddTransient<IEmailTransport>(provider =>
            provider.GetRequiredService<IOptions<EmailOptions>>().Value.Provider == EmailProvider.Brevo
                ? provider.GetRequiredService<BrevoEmailTransport>()
                : provider.GetRequiredService<SendGridEmailTransport>());
        services.AddScoped<EmailOutbox>();
        services.AddScoped<EmailOutboxJob>();
        return services;
    }

    /// <summary>With <see cref="EmailOptions.Required"/> on, the chosen provider's key has to be set.</summary>
    private sealed class RequiredEmailKey : IValidateOptions<EmailOptions>
    {
        public ValidateOptionsResult Validate(string? name, EmailOptions options) =>
            !options.Required || !string.IsNullOrWhiteSpace(options.ActiveApiKey)
                ? ValidateOptionsResult.Success
                : ValidateOptionsResult.Fail(
                    $"Email__Provider is {options.Provider} but {options.ActiveKeySetting} is not set, so no email could be sent. Set it, or pick the other provider.");
    }
}

/// <summary>
/// Queues emails in the request's <see cref="AppDbContext"/>, so they are saved with the change that
/// sends them, and asks for the outbox to run once that change is committed. The job client is
/// looked up only then: Hangfire keeps a process-wide logger, which a second host in one process
/// (the tests have many) can find disposed.
/// </summary>
internal sealed class EmailOutbox(AppDbContext db, TimeProvider time, IServiceProvider services)
{
    private bool _added;

    public EmailMessage Add(string to, EmailContent content)
    {
        var now = time.GetUtcNow();
        var message = new EmailMessage
        {
            To = to,
            Kind = content.Kind,
            Subject = content.Subject,
            TextBody = content.TextBody,
            HtmlBody = content.HtmlBody,
            CreatedAt = now,
            NextAttemptAt = now,
        };
        db.EmailMessages.Add(message);
        _added = true;
        return message;
    }

    /// <summary>Starts the outbox job now rather than at its next minute. Call after the commit.</summary>
    public void SendSoon()
    {
        if (!_added)
        {
            return;
        }

        try
        {
            services.GetService<IBackgroundJobClient>()?.Enqueue<EmailOutboxJob>(job => job.RunAsync(CancellationToken.None));
        }
        catch (Exception e) when (e is InvalidOperationException or ObjectDisposedException or Npgsql.NpgsqlException)
        {
            // The recurring run picks the message up within a minute.
        }
    }
}

/// <summary>
/// Sends what the outbox holds, oldest first. A failure waits a little longer each time (1, 2, 4
/// minutes and so on, up to an hour) and gives up after ten tries. While email is not configured
/// nothing is tried and nothing counts, so what is queued goes out once a deploy brings the key.
/// A sent message keeps its subject and kind but loses its bodies, which held one-time links.
/// </summary>
internal sealed partial class EmailOutboxJob(AppDbContext db, IEmailTransport transport, TimeProvider time, ILogger<EmailOutboxJob> logger)
{
    public const int MaxAttempts = 10;
    private const int Batch = 50;

    [DisableConcurrentExecution(timeoutInSeconds: 60)]
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var due = await db.EmailMessages
            .Where(m => m.SentAt == null && m.Attempts < MaxAttempts && m.NextAttemptAt <= now)
            .OrderBy(m => m.Id)
            .Take(Batch)
            .ToListAsync(cancellationToken);

        foreach (var message in due)
        {
            try
            {
                await transport.SendAsync(EmailMapper.ToOutgoing(message), cancellationToken);
                message.SentAt = time.GetUtcNow();
                message.TextBody = null;
                message.HtmlBody = null;
                message.LastError = null;
            }
            catch (EmailNotConfiguredException e)
            {
                // The rest of the batch would fail the same way, so the run stops here.
                message.LastError = e.Message;
                await db.SaveChangesAsync(cancellationToken);
                return;
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                message.Attempts++;
                message.LastError = e.GetType().Name + ": " + Truncate(e.Message, 400);
                var wait = TimeSpan.FromMinutes(Math.Min(60, Math.Pow(2, message.Attempts - 1)));
                message.NextAttemptAt = time.GetUtcNow() + wait;
                LogFailed(logger, message.Id, message.Kind, message.Attempts, e);
            }

            await db.SaveChangesAsync(cancellationToken);
        }
    }

    private static string Truncate(string text, int length) => text.Length <= length ? text : text[..length];

    [LoggerMessage(Level = LogLevel.Warning, Message = "Email {Id} ({Kind}) failed on attempt {Attempt}")]
    private static partial void LogFailed(ILogger logger, long id, string kind, int attempt, Exception exception);
}
