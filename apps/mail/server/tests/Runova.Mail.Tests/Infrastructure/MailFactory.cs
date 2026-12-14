using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Mail.Accounts;
using Runova.Mail.Backups;
using Runova.Mail.Data;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>
/// Boots the real host through its entry point on an empty data folder of its own, with a clock the
/// test moves. Nothing is faked but the time and the cost of hashing a password.
/// </summary>
public sealed class MailFactory : WebApplicationFactory<Program>
{
    public const string SetupCode = "TEST-SETUP-CODE-1234";
    public const string Password = "correct horse battery staple";
    public const string OwnerEmail = "owner@example.com";
    public const string Origin = "https://mail.example.com";

    /// <summary>Stands in for the address a connection comes from, which the in-memory server has none of.</summary>
    public const string CallerHeader = "X-Test-Caller";

    public string DataDirectory { get; init; } = Path.Combine(Path.GetTempPath(), "runova-mail-tests", Guid.NewGuid().ToString("N"));

    public FakeTimeProvider Time { get; init; } = new(new DateTimeOffset(2026, 12, 13, 9, 0, 0, TimeSpan.Zero));

    /// <summary>What answers for Cloudflare. No test ever reaches the real one.</summary>
    internal FakeCloudflare Cloudflare => field ??= new FakeCloudflare(Time);

    internal MemoryObjectStore Store
    {
        get => field ??= new MemoryObjectStore(Time);
        init;
    }

    /// <summary>The buckets somewhere else that backups can go to.</summary>
    internal FakePlaces Places { get; init; } = new();

    /// <summary>What answers for the place that knows the newest version.</summary>
    internal HttpMessageHandler? Updates { get; set; }

    /// <summary>Set to let backups go to a real S3 server.</summary>
    public bool RealPlaces { get; init; }

    /// <summary>Services a test wants besides.</summary>
    internal Action<IServiceCollection>? More { get; set; }

    /// <summary>The setting for that place. Null leaves it out.</summary>
    public string? UpdateFeed { get; init; }

    /// <summary>Where the web app is. Null runs the server without it.</summary>
    public string? WebFolder { get; init; }

    /// <summary>A program that stands in for cloudflared. Null runs the server without a tunnel.</summary>
    public string? Cloudflared { get; init; }

    /// <summary>What lets the first person in.</summary>
    public string Code { get; init; } = SetupCode;

    /// <summary>Set to leave the data folder for the next server.</summary>
    public bool KeepsData { get; set; }

    /// <summary>What answers for the sending services.</summary>
    internal FakeSenders Senders { get; } = new();

    /// <summary>What answers for runovahq.com.</summary>
    internal FakeRunova Runova { get; } = new();

    /// <summary>What answers on the server's public address, when it is not the server itself.</summary>
    internal HttpMessageHandler? PublicSide { get; set; }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        // Looking for the project's folder only works from the tests themselves, and the server reads nothing there.
        builder.UseContentRoot(AppContext.BaseDirectory);
        builder.UseSetting("Mail:DataDirectory", DataDirectory);
        // Any free one. Only a server on a real port listens at all.
        builder.UseSetting("Mail:Port", "0");
        builder.UseSetting("Mail:SetupCode", Code);
        // Not there, so no test starts a real one that happens to be installed.
        builder.UseSetting("Mail:Cloudflared", Cloudflared ?? Path.Combine(DataDirectory, "no-cloudflared"));
        builder.UseSetting(Mail.Hosting.WebApp.FolderKey, WebFolder ?? Path.Combine(DataDirectory, "no-web"));
        // Moving the clock a month ahead would make a month of them in every test.
        builder.UseSetting("Mail:NightlyBackups", "false");
        if ((Updates is null ? string.Empty : UpdateFeed) is { } feed)
        {
            builder.UseSetting("Mail:UpdateFeed", feed);
        }

        // A line per request buries the one that matters.
        builder.UseSetting("Logging:LogLevel:Default", "Warning");
        builder.UseSetting("Logging:LogLevel:Microsoft.AspNetCore.DataProtection", "Error");
        builder.UseSetting("Logging:LogLevel:Runova.Mail.Cloudflare", "Error");
        builder.UseSetting("Logging:LogLevel:Runova.Mail.Sending", "Error");
        builder.UseSetting("Logging:LogLevel:Runova.Mail.Backups", "Error");
        builder.UseSetting("Logging:LogLevel:Runova.Mail.Push", "Error");
        // The in-memory server has no limits to set, and says so each time.
        builder.UseSetting("Logging:LogLevel:Microsoft.AspNetCore.Routing", "Error");
        builder.ConfigureTestServices(services =>
        {
            services.AddSingleton<TimeProvider>(Time);
            services.AddSingleton<IStartupFilter, TestCaller>();
            services.AddSingleton<IObjectStore>(Store);
            More?.Invoke(services);
            if (!RealPlaces)
            {
                services.AddSingleton<OpenPlace>(Places.Open);
            }

            services.AddHttpClient(Mail.Cloudflare.CloudflareAccess.HttpName).ConfigurePrimaryHttpMessageHandler(() => Cloudflare);
            services.AddHttpClient(Mail.Sending.SendingAccounts.HttpName).ConfigurePrimaryHttpMessageHandler(() => Senders);
            services.AddHttpClient(Mail.Push.PushConnection.HttpName).ConfigurePrimaryHttpMessageHandler(() => Runova);
            if (Updates is not null)
            {
                services.AddHttpClient(Mail.Admin.UpdateCheck.HttpName).ConfigurePrimaryHttpMessageHandler(() => Updates);
            }

            // The server's public address leads back to the server, as it does through a tunnel that works.
            services.AddHttpClient(Mail.Cloudflare.MailDoctor.HttpName).ConfigurePrimaryHttpMessageHandler(() => PublicSide ?? Server.CreateHandler());
            // The real count is the point in production and only CPU here. A hash names its own count.
            services.Configure<PasswordHasherOptions>(options => options.IterationCount = 1_000);
        });
    }

    /// <summary>On a real port of this machine, for what the in-memory server leaves out, such as limits.</summary>
    public static MailFactory OnRealPort()
    {
        var factory = new MailFactory();
        factory.UseKestrel(0);
        factory.StartServer();
        return factory;
    }

    /// <summary>Where a server made by <see cref="OnRealPort"/> listens.</summary>
    public Uri RealAddress
    {
        get
        {
            var addresses = Services.GetRequiredService<IServer>().Features.GetRequiredFeature<IServerAddressesFeature>().Addresses;
            return new Uri($"http://127.0.0.1:{new Uri(addresses.First().Replace("[::]", "localhost", StringComparison.Ordinal)).Port}");
        }
    }

    /// <summary>A client at the server's public address that sends what a browser there would.</summary>
    public HttpClient Browser()
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(Origin), HandleCookies = true });
        client.DefaultRequestHeaders.Add("Origin", Origin);
        return client;
    }

    /// <summary>A client with no cookies and no Origin, as an app has.</summary>
    public HttpClient App(string? accessToken = null)
    {
        var client = CreateClient(new WebApplicationFactoryClientOptions { BaseAddress = new Uri(Origin), HandleCookies = false });
        if (accessToken is not null)
        {
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        }

        return client;
    }

    internal async Task<MailUser> AddUserAsync(string email, string role = MailRoles.User, Action<MailUser>? change = null)
    {
        await using var scope = Services.CreateAsyncScope();
        var user = AccountMapper.NewUser(email, email.Split('@')[0], role, Time.GetUtcNow().ToUnixTimeMilliseconds());
        change?.Invoke(user);
        var created = await scope.ServiceProvider.GetRequiredService<UserManager<MailUser>>().CreateAsync(user, Password);
        Assert.True(created.Succeeded, string.Join(' ', created.Errors.Select(e => e.Description)));
        return user;
    }

    /// <summary>An app signed in as a new person with this role.</summary>
    internal async Task<(HttpClient Client, TokensDto Tokens)> SignedInAsync(string email, string role = MailRoles.User)
    {
        await AddUserAsync(email, role);
        var tokens = await SignInAsync(email);
        return (App(tokens.AccessToken), tokens);
    }

    internal async Task<TokensDto> SignInAsync(string email, string password = Password, string client = "android")
    {
        using var app = App();
        var response = await app.PostAsJsonAsync(
            "/api/v1/auth/tokens", new { email, password, client, deviceName = "Test phone" }, TestContext.Current.CancellationToken);
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
        return (await response.Content.ReadFromJsonAsync<TokensDto>(TestContext.Current.CancellationToken))!;
    }

    internal async Task<T> WithDbAsync<T>(Func<MailDbContext, Task<T>> read)
    {
        await using var db = await Services.GetRequiredService<IDbContextFactory<MailDbContext>>()
            .CreateDbContextAsync(TestContext.Current.CancellationToken);
        return await read(db);
    }

    private sealed class TestCaller : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((http, rest) =>
            {
                if (IPAddress.TryParse(http.Request.Headers[CallerHeader].ToString(), out var caller))
                {
                    http.Connection.RemoteIpAddress = caller;
                }

                return rest(http);
            });
            next(app);
        };
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing && Directory.Exists(DataDirectory))
        {
            MailDatabase.ReleasePool(MailDatabase.PathIn(DataDirectory));
            if (!KeepsData)
            {
                Directory.Delete(DataDirectory, recursive: true);
            }
        }
    }
}

internal static class ProblemReading
{
    /// <summary>The slug of a problem answer, after checking it has the one shape every error has.</summary>
    public static async Task<string> ProblemAsync(this HttpResponseMessage response)
    {
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType?.MediaType);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(TestContext.Current.CancellationToken);
        Assert.Equal((int)response.StatusCode, body.GetProperty("status").GetInt32());
        Assert.False(string.IsNullOrEmpty(body.GetProperty("title").GetString()));
        var type = body.GetProperty("type").GetString()!;
        Assert.StartsWith("https://runovahq.com/problems/", type, StringComparison.Ordinal);
        return type["https://runovahq.com/problems/".Length..];
    }
}
