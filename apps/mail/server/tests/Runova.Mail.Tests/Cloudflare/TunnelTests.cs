using System.Diagnostics;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Mail.Cloudflare;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>AC6. A real child process, which only pretends to be cloudflared.</summary>
public sealed class TunnelTests : IAsyncLifetime
{
    private const string Secret = "RUNOVA_MAIL_TEST_SECRET";

    // What it does is in its token. It writes down how it was started, and serves /ready as cloudflared does.
    private const string FakeProgram = """
        import { appendFileSync } from 'node:fs';
        import { createServer } from 'node:http';
        const token = process.env.TUNNEL_TOKEN;
        appendFileSync(new URL('./starts.jsonl', import.meta.url), JSON.stringify({ pid: process.pid, args: process.argv.slice(2), env: process.env }) + '\n');
        if (token === 'bad') {
          console.error('2026-12-13T09:00:00Z ERR Provided Tunnel token is not valid.');
          process.exit(1);
        }
        const [, port] = process.argv[process.argv.indexOf('--metrics') + 1].split(':');
        createServer((request, response) => {
          if (request.url === '/crash') process.exit(1);
          response.writeHead(token === 'cut-off' ? 503 : 200).end('{}');
        }).listen(Number(port), '127.0.0.1');
        """;

    private readonly MailFactory _factory = new();
    private readonly ListLogger<TunnelRunner> _log = new();
    private readonly string _folder = Path.Combine(Path.GetTempPath(), "runova-mail-tests", "tunnel-" + Guid.NewGuid().ToString("N"));
    private TunnelRunner _runner = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private ServerSecrets Secrets => _factory.Services.GetRequiredService<ServerSecrets>();

    private sealed record Start(int Pid, string[] Args, Dictionary<string, string> Env);

    public async ValueTask InitializeAsync()
    {
        Environment.SetEnvironmentVariable(Secret, "storage key");
        Directory.CreateDirectory(_folder);
        await File.WriteAllTextAsync(Path.Combine(_folder, "fake.mjs"), FakeProgram, Cancel);
        var program = Path.Combine(_folder, OperatingSystem.IsWindows() ? "cloudflared.cmd" : "cloudflared");
        await File.WriteAllTextAsync(
            program, OperatingSystem.IsWindows() ? "@node \"%~dp0fake.mjs\" %*\r\n" : "#!/bin/sh\nexec node \"$(dirname \"$0\")/fake.mjs\" \"$@\"\n", Cancel);
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(program, UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute);
        }

        _runner = Runner(program);
    }

    private TunnelRunner Runner(string program, TimeProvider? time = null) => new(
        Secrets,
        new ConfigurationBuilder().AddInMemoryCollection([KeyValuePair.Create<string, string?>(TunnelRunner.ProgramKey, program)]).Build(),
        time ?? TimeProvider.System,
        _log);

    public async ValueTask DisposeAsync()
    {
        await _runner.StopAsync(CancellationToken.None);
        _runner.Dispose();
        await _factory.DisposeAsync();
        Directory.Delete(_folder, recursive: true);
    }

    private List<Start> Starts()
    {
        var file = Path.Combine(_folder, "starts.jsonl");
        if (!File.Exists(file))
        {
            return [];
        }

        // The other process may be writing to it this very moment, and a line counts once it is whole.
        using var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        using var reader = new StreamReader(stream);
        return [.. reader.ReadToEnd().Split('\n')[..^1].Select(line => JsonSerializer.Deserialize<Start>(line, JsonSerializerOptions.Web)!)];
    }

    private static async Task UntilAsync(Func<bool> reached, string what)
    {
        var limit = Stopwatch.StartNew();
        while (!reached())
        {
            Assert.True(limit.Elapsed < TimeSpan.FromSeconds(40), $"It took too long until {what}.");
            await Task.Delay(50, Cancel);
        }
    }

    private Task StateAsync(string state) => UntilAsync(() => _runner.Status.State == state, $"it was {state}");

    private static bool Runs(int pid)
    {
        try
        {
            using var process = Process.GetProcessById(pid);
            return !process.HasExited;
        }
        catch (ArgumentException)
        {
            return false;
        }
    }

    private async Task StartAsync(string? token)
    {
        if (token is not null)
        {
            await Secrets.WriteAsync(TunnelRunner.TokenName, token, Cancel);
        }

        await _runner.StartAsync(Cancel);
    }

    [Fact]
    public async Task Without_an_address_nothing_runs_until_there_is_one()
    {
        await StartAsync(token: null);
        await StateAsync("off");
        Assert.Empty(Starts());

        await Secrets.WriteAsync(TunnelRunner.TokenName, "good", Cancel);
        _runner.Restart();

        await StateAsync("connected");
        Assert.Null(_runner.Status.Problem);
    }

    /// <summary>AC3, and none of the mail server's own secrets either: anybody on the server can list arguments.</summary>
    [Fact]
    public async Task The_token_is_in_its_environment_and_nothing_else_of_the_server_is()
    {
        await StartAsync("good");
        await StateAsync("connected");

        var start = Assert.Single(Starts());
        Assert.Equal("good", start.Env["TUNNEL_TOKEN"]);
        Assert.DoesNotContain(start.Args, arg => arg.Contains("good", StringComparison.Ordinal));
        Assert.DoesNotContain(Secret, start.Env.Keys);
        Assert.Equal(["tunnel", "--no-autoupdate", "--metrics"], start.Args[..3]);
        Assert.StartsWith("127.0.0.1:", start.Args[3], StringComparison.Ordinal);
        Assert.Equal("run", start.Args[4]);
    }

    [Fact]
    public async Task After_a_crash_it_comes_back()
    {
        await StartAsync("good");
        await StateAsync("connected");
        using var http = new HttpClient();

        await Assert.ThrowsAnyAsync<HttpRequestException>(() => http.GetAsync($"http://{Starts()[0].Args[3]}/crash", Cancel));

        await UntilAsync(() => Starts().Count == 2 && _runner.Status.State == "connected", "it ran again");
    }

    [Fact]
    public async Task A_new_token_takes_the_place_of_the_old_one()
    {
        await StartAsync("good");
        await StateAsync("connected");

        await Secrets.WriteAsync(TunnelRunner.TokenName, "better", Cancel);
        _runner.Restart();

        await UntilAsync(() => Starts().Count == 2 && _runner.Status.State == "connected", "the new one ran");
        Assert.Equal("better", Starts()[1].Env["TUNNEL_TOKEN"]);
        await UntilAsync(() => !Runs(Starts()[0].Pid), "the old one was gone");
    }

    [Fact]
    public async Task It_stops_with_the_server()
    {
        await StartAsync("good");
        await StateAsync("connected");

        await _runner.StopAsync(Cancel);

        await UntilAsync(() => !Runs(Starts()[0].Pid), "it was gone");
    }

    [Fact]
    public async Task What_it_said_last_is_the_problem()
    {
        await StartAsync("bad");

        await StateAsync("failed");

        Assert.Contains("Provided Tunnel token is not valid", _runner.Status.Problem, StringComparison.Ordinal);
        // It is not started again and again without a pause.
        await Task.Delay(500, Cancel);
        Assert.True(Starts().Count <= 2);
    }

    [Fact]
    public async Task Running_without_a_connection_is_not_connected()
    {
        await StartAsync("cut-off");
        await UntilAsync(() => Starts().Count == 1, "it ran");
        await Task.Delay(1_500, Cancel);

        Assert.Equal("starting", _runner.Status.State);
    }

    [Fact]
    public async Task A_server_without_cloudflared_says_so()
    {
        await Secrets.WriteAsync(TunnelRunner.TokenName, "good", Cancel);
        using var runner = Runner(Path.Combine(_folder, "nothing-here"));
        await runner.StartAsync(Cancel);

        await UntilAsync(() => runner.Status.State == "failed", "it gave up");

        Assert.Contains("cloudflared", runner.Status.Problem, StringComparison.Ordinal);
        await runner.StopAsync(Cancel);
    }

    /// <summary>Where a firewall lets nothing out, it tries for ever. Somebody has to hear about that.</summary>
    [Fact]
    public async Task Two_minutes_without_a_connection_are_a_problem()
    {
        await Secrets.WriteAsync(TunnelRunner.TokenName, "cut-off", Cancel);
        var time = new FakeTimeProvider();
        using var runner = Runner(Path.Combine(_folder, OperatingSystem.IsWindows() ? "cloudflared.cmd" : "cloudflared"), time);
        await runner.StartAsync(Cancel);
        await UntilAsync(() => Starts().Count == 1, "it ran");

        await UntilAsync(
            () =>
            {
                time.Advance(TimeSpan.FromSeconds(5));
                return runner.Status.State == "failed";
            },
            "it was a problem");

        Assert.Contains("7844", runner.Status.Problem, StringComparison.Ordinal);
        await runner.StopAsync(Cancel);
    }
}
