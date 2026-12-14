using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.DataProtection.KeyManagement;
using Microsoft.AspNetCore.DataProtection.Repositories;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Accounts;
using Runova.Mail.Admin;
using Runova.Mail.Api;
using Runova.Mail.Audit;
using Runova.Mail.Backups;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Hosting;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Push;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Setup;
using Runova.Mail.Storage;
using Runova.ServerCore.Security;

namespace Runova.Mail;

/// <summary><c>SetupRequired</c> is true until the first owner exists.</summary>
internal sealed record HealthDto(string Status, string Version, bool SetupRequired);

/// <summary>
/// Builds the host. Building has no side effects, so tools and tests can build it without running
/// it. The database is made when the server starts.
/// </summary>
internal static class MailApplication
{
    public const string PortKey = "Mail:Port";
    public const int DefaultPort = 8480;
    public const string HealthPath = "/api/v1/health";

    private const long MaxRequestBytes = 1024 * 1024;

    public static string Version { get; } =
        typeof(MailApplication).Assembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion.Split('+')[0] ?? "0.0.0";

    public static WebApplication Build(string[] args)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { Args = args });
        builder.Logging.AddFilter("Microsoft.EntityFrameworkCore.Database.Command", LogLevel.Warning);
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.AddServerHeader = false;
            kestrel.Limits.MaxRequestBodySize = MaxRequestBytes;
            // The container's own network. Only loopback on the host is published to it.
            kestrel.ListenAnyIP(PortOf(builder.Configuration));
        });

        var services = builder.Services;
        services.AddMailData();
        services.AddHostedService<DatabaseStartup>();
        services.AddHostedService<SetupStartup>();
        services.AddHostedService<Housekeeping>();
        services.AddSingleton<SetupCode>();
        services.AddMailAuthentication();
        services.AddMailboxes();
        services.AddSingleton<IAuthorizationMiddlewareResultHandler, RefusalReasons>();
        services.AddMailRateLimits();
        services.AddSingleton<IProblemDetailsWriter, ProblemWriter>();
        services.AddExceptionHandler<UnavailableHandler>();
        services.AddProblemDetails();
        services.ConfigureHttpJsonOptions(options =>
        {
            options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
            // A field the server does not know is a typo or a newer client, and both should hear about it.
            options.SerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow;
        });
        services.AddOpenApi("v1", options => options.AddDocumentTransformer((document, _, _) =>
        {
            document.Info.Title = "Runova Mail";
            document.Info.Version = "v1";
            document.Servers = [];
            return Task.CompletedTask;
        }));

        var app = builder.Build();
        app.UseExceptionHandler();
        app.UseStatusCodePages();
        app.UseWebFiles();
        app.UseCallerAddress();
        app.UseCrossSiteGuard();
        app.UseRouting();
        app.UseRateLimiter();
        app.UseAuthentication();
        app.UseAuthorization();

        var api = app.MapGroup("/api/v1");
        api.MapGet("/health", HealthAsync).AllowAnonymous().WithTags("Health");
        api.MapSetup();
        api.MapAccounts();
        api.MapAudit();
        api.MapMail();
        api.MapCloudflare();
        api.MapProviders();
        api.MapPeople();
        api.MapStatus();
        api.MapBackups();
        api.MapSetupRestore();
        api.MapUpdates();
        api.MapPush();
        app.MapIngest();
        app.MapHooks();
        app.MapHub<MailHub>(MailHub.Path, options => options.CloseOnAuthenticationExpiration = true)
            .RequireAuthorization(MailPolicies.SignedIn);
        // Without this the fallback policy would answer 401 to a mistyped path, and send somebody to sign in.
        foreach (var rest in (string[])["/api/{**path}", "{**path}"])
        {
            app.MapFallback(rest, () => Problems.Of(Problems.NotFound, "The mail server has no such address.")).AllowAnonymous();
        }

        app.MapWebPage();
        app.MapOpenApi().AllowAnonymous();
        return app;
    }

    /// <summary>The database, people, encryption keys and audit trail: what the server and its command line share.</summary>
    public static IServiceCollection AddMailData(this IServiceCollection services)
    {
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<MailPaths>();
        services.AddDataProtection().SetApplicationName(FrozenIdentifiers.DataProtectionApplicationName);
        services.AddOptions<KeyManagementOptions>().Configure<MailPaths, ILoggerFactory>((options, paths, loggers) =>
        {
            // The container has no key store to wrap these with. The folder's permissions guard them.
            PrivateFiles.CreateDirectory(paths.DataDirectory);
            PrivateFiles.CreateDirectory(paths.Keys);
            options.XmlRepository = new FileSystemXmlRepository(new DirectoryInfo(paths.Keys), loggers);
        });

        services.AddDbContextFactory<MailDbContext>((provider, options) =>
            MailDatabase.Configure(options, provider.GetRequiredService<MailPaths>().Database));
        services.AddIdentityCore<MailUser>(MailIdentity.Configure)
            .AddUserStore<ProtectedUserStore>()
            .AddTokenProvider<OneTimeAuthenticatorTokenProvider>(TokenOptions.DefaultAuthenticatorProvider)
            .AddPasswordValidator<CommonPasswordValidator>();
        services.Configure<PasswordHasherOptions>(options => options.IterationCount = MailIdentity.Pbkdf2Iterations);
        services.AddSingleton<ServerSecrets>();
        services.AddScoped<AddressBook>();
        services.AddMailFiles();
        services.AddBackups();
        services.AddSingleton<SignInThrottle>();
        services.AddScoped<SignIn>();
        services.AddSingleton<Redactor>();
        services.AddSingleton<AuditLog>();
        PushConnection.Add(services);
        return services;
    }

    /// <summary>What reads and changes mailboxes, which only the running server does.</summary>
    private static void AddMailboxes(this IServiceCollection services)
    {
        services.AddSignalR(options =>
        {
            options.EnableDetailedErrors = false;
            // Clients only ever say hello and answer pings.
            options.MaximumReceiveMessageSize = 4 * 1024;
        });
        services.AddScoped<MailboxWriter>();
        services.AddSingleton<HtmlReader>();
        services.AddScoped<Deliverer>();
        services.AddIngest();
        services.AddCloudflare();
        services.AddSending();
        services.AddAdmin();
        services.AddBackupRuns();
        services.AddSingleton<PushRunner>();
        services.AddHostedService(provider => provider.GetRequiredService<PushRunner>());
        UpdateCheck.Add(services);
        services.AddScoped<MailReading>();
        services.AddScoped<MailChanges>();
        services.AddScoped<MailActions>();
        services.AddScoped<MailOrganizing>();
        services.AddScoped<MailSweep>();
    }

    public static int PortOf(IConfiguration configuration) =>
        int.TryParse(configuration[PortKey], CultureInfo.InvariantCulture, out var port) ? port : DefaultPort;

    private static async Task<Ok<HealthDto>> HealthAsync(MailDbContext db, CancellationToken cancellationToken) =>
        TypedResults.Ok(new HealthDto(
            "ok", Version, !await db.Users.AnyAsync(u => u.Role == MailRoles.Owner, cancellationToken)));
}

/// <summary>Once a day: drops sessions that ended long ago, audit events older than a year, and what
/// <see cref="MailSweep"/> is for.</summary>
internal sealed partial class Housekeeping(IServiceScopeFactory scopes, AuditLog audit, TimeProvider time, ILogger<Housekeeping> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromDays(1), time);
        do
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<Sessions>().PruneAsync(stoppingToken);
                await audit.PruneAsync(stoppingToken);
                await scope.ServiceProvider.GetRequiredService<MailSweep>().RunAsync(stoppingToken);
            }
            catch (Exception error) when (error is not OperationCanceledException)
            {
                LogFailed(logger, error);
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The daily cleanup failed. It is tried again tomorrow.")]
    private static partial void LogFailed(ILogger logger, Exception error);
}
