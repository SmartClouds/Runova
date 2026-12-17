using Microsoft.Extensions.Configuration;
using Runova.Mail.Cli;
using Runova.Mail.Cloudflare;
using Runova.Mail.Hosting;
using Runova.Mail.Setup;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests;

/// <summary>The command line, and what the server does about its setup code on the way up.</summary>
public sealed class ConsoleTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static IConfiguration Settings(params (string Key, string Value)[] values) => new ConfigurationBuilder()
        .AddInMemoryCollection(values.ToDictionary(v => v.Key, v => (string?)v.Value)).Build();

    private static async Task<(int? Code, string Output, string Errors)> RunAsync(params string[] args)
    {
        using var output = new StringWriter();
        using var errors = new StringWriter();
        var code = await MailCommands.RunAsync(args, TextReader.Null, output, errors, Cancel);
        return (code, output.ToString(), errors.ToString());
    }

    [Theory]
    [InlineData]
    [InlineData("--Mail:Port=9000")]
    public async Task With_no_command_the_server_runs(params string[] args) => Assert.Null((await RunAsync(args)).Code);

    [Fact]
    public async Task The_version_is_printed()
    {
        var (code, output, _) = await RunAsync("version");

        Assert.Equal(0, code);
        Assert.Equal(MailApplication.Version, output.Trim());
        Assert.Matches(@"^\d+\.\d+\.\d+", output);
    }

    [Theory]
    [InlineData("help")]
    [InlineData("reset-password")]
    [InlineData("reset-password", "a@example.com", "extra")]
    public async Task Anything_else_explains_itself(params string[] args)
    {
        var (code, _, errors) = await RunAsync(args);

        Assert.Equal(2, code);
        Assert.Contains("reset-password <email>", errors, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Resetting_a_password_where_there_is_no_server_says_so_and_makes_no_database()
    {
        var directory = Path.Combine(Path.GetTempPath(), "runova-mail-tests", Guid.NewGuid().ToString("N"));
        using var errors = new StringWriter();

        var code = await MailCommands.ResetPasswordAsync(
            Settings(("Mail:DataDirectory", directory)), "a@example.com", new StringReader("a fine new phrase\n"), TextWriter.Null, errors, Cancel);

        Assert.Equal(1, code);
        Assert.Contains("no mail database", errors.ToString(), StringComparison.Ordinal);
        Assert.False(Directory.Exists(directory));
    }

    /// <summary>The container's health check runs this, so it has to tell a running server from a stopped one.</summary>
    [Fact]
    public async Task The_health_command_tells_a_running_server_from_a_stopped_one()
    {
        var data = Path.Combine(Path.GetTempPath(), "runova-mail-tests", Guid.NewGuid().ToString("N"));
        var port = FreePort();
        var settings = Settings(("Mail:Port", $"{port}"));
        Assert.Equal(1, await MailCommands.HealthAsync(settings, Cancel));

        await using (var app = MailApplication.Build([$"--Mail:Port={port}", $"--Mail:DataDirectory={data}", "--Logging:LogLevel:Default=Error"]))
        {
            await app.StartAsync(Cancel);
            // The first request of a new server builds its routes, which took longer than the five
            // seconds the command gives on a busy machine. The command is tested, not that start.
            using (var patient = new HttpClient { Timeout = TimeSpan.FromMinutes(2) })
            {
                using var warm = await patient.GetAsync(new Uri($"http://127.0.0.1:{port}{MailApplication.HealthPath}"), Cancel);
                Assert.True(warm.IsSuccessStatusCode);
            }

            Assert.Equal(0, await MailCommands.HealthAsync(settings, Cancel));
            await app.StopAsync(Cancel);
        }

        Assert.Equal(1, await MailCommands.HealthAsync(settings, Cancel));
        Data.MailDatabase.ReleasePool(Data.MailDatabase.PathIn(data));
        Directory.Delete(data, recursive: true);
    }

    [Fact]
    public void Without_a_configured_code_the_server_makes_one_and_logs_it()
    {
        var logger = new ListLogger<SetupCode>();
        var code = new SetupCode(Settings(), logger);

        code.Prepare();

        var message = Assert.Single(logger.Messages);
        var logged = message[(message.LastIndexOf(' ') + 1)..];
        Assert.Matches("^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$", logged);
        Assert.True(code.Matches(logged));
        Assert.False(code.Matches(null));
        Assert.False(code.Matches(string.Empty));
    }

    [Fact]
    public void A_configured_code_is_never_logged_and_a_short_one_stops_the_server()
    {
        var logger = new ListLogger<SetupCode>();
        new SetupCode(Settings((SetupCode.ConfigurationKey, MailFactory.SetupCode)), logger).Prepare();

        Assert.Empty(logger.Messages);
        Assert.Throws<InvalidOperationException>(() => new SetupCode(Settings((SetupCode.ConfigurationKey, "short")), logger).Prepare());
    }

    [Fact]
    public void The_data_folder_is_the_configured_one_or_the_systems_usual_place()
    {
        Assert.Equal(Path.GetFullPath("some/where"), new MailPaths(Settings(("Mail:DataDirectory", "some/where"))).DataDirectory);

        var usual = new MailPaths(Settings()).DataDirectory;
        if (OperatingSystem.IsLinux())
        {
            Assert.Equal("/data", usual);
        }
        else
        {
            Assert.EndsWith(Path.Combine("Runova", "Mail"), usual, StringComparison.Ordinal);
        }
    }

    private static int FreePort()
    {
        using var listener = new System.Net.Sockets.TcpListener(System.Net.IPAddress.Loopback, 0);
        listener.Start();
        return ((System.Net.IPEndPoint)listener.LocalEndpoint).Port;
    }

    /// <summary>The installer asks for it until there is one, and prints it.</summary>
    [Fact]
    public async Task The_address_is_the_servers_own_or_the_temporary_one()
    {
        await using var factory = new MailFactory();
        var settings = Settings(("Mail:DataDirectory", factory.DataDirectory));
        async Task<(int Code, string Output, string Errors)> AskAsync()
        {
            using var output = new StringWriter();
            using var errors = new StringWriter();
            return (await MailCommands.AddressAsync(settings, output, errors, Cancel), output.ToString().Trim(), errors.ToString().Trim());
        }

        Assert.Equal((1, string.Empty, "There is no mail database here yet."), await AskAsync());
        factory.CreateClient();
        Assert.Equal((1, string.Empty, "The server has no address yet."), await AskAsync());
        await File.WriteAllTextAsync(Path.Combine(factory.DataDirectory, "temporary-address"), "https://odd-words.trycloudflare.com", Cancel);
        Assert.Equal((0, "https://odd-words.trycloudflare.com", string.Empty), await AskAsync());
        await factory.WithDbAsync(async db =>
        {
            (await db.CloudflareSetupAsync(Cancel)).Hostname = "mail.example.com";
            return await db.SaveChangesAsync(Cancel);
        });
        Assert.Equal((0, "https://mail.example.com", string.Empty), await AskAsync());
    }
}
