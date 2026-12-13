using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Cloudflare;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>
/// The Worker in Cloudflare's own runtime, passing mail to a real port of a real server. They run where
/// <c>MAIL_WORKER_RUNTIME</c> names a folder with miniflare in it, as CI does, and are skipped elsewhere.
/// </summary>
public sealed class WorkerRuntimeTests : IAsyncLifetime
{
    private readonly MailWorld _world = new(MailFactory.OnRealPort());
    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(60) };
    private Process? _runtime;
    private Uri _worker = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        var folder = Environment.GetEnvironmentVariable("MAIL_WORKER_RUNTIME");
        Assert.SkipUnless(folder is { Length: > 0 }, "MAIL_WORKER_RUNTIME is not set.");
        // The Worker signs with the time of this machine, so the server has to have it too.
        _world.Factory.Time.SetUtcNow(DateTimeOffset.UtcNow);
        await _world.PersonAsync("sam@example.com");
        await StartAsync(folder!, await _world.Factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel));
    }

    private async Task StartAsync(string folder, string secret)
    {
        var start = new ProcessStartInfo("node") { RedirectStandardInput = true, RedirectStandardOutput = true, UseShellExecute = false };
        start.ArgumentList.Add(Path.Combine(AppContext.BaseDirectory, "Worker", "runtime.mjs"));
        start.ArgumentList.Add(folder);
        start.ArgumentList.Add(_world.Factory.RealAddress.GetLeftPart(UriPartial.Authority));
        start.ArgumentList.Add(secret);
        _runtime = Process.Start(start)!;
        var line = await _runtime.StandardOutput.ReadLineAsync(Cancel);
        Assert.NotNull(line);
        _worker = new Uri(line);
    }

    public async ValueTask DisposeAsync()
    {
        if (_runtime is not null)
        {
            _runtime.StandardInput.Close();
            using var patience = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            try
            {
                await _runtime.WaitForExitAsync(patience.Token);
            }
            catch (OperationCanceledException)
            {
                _runtime.Kill(entireProcessTree: true);
            }

            _runtime.Dispose();
        }

        _http.Dispose();
        await _world.DisposeAsync();
    }

    /// <summary>Says how it ended for Cloudflare: ok, a refusal with its reason, or an exception, which makes the sender try again.</summary>
    private async Task<(string Outcome, string? Reason)> SendAsync(byte[] message, string to = "sam@example.com", string from = "kim@elsewhere.example")
    {
        using var response = await _http.PostAsync(
            new Uri(_worker, $"/cdn-cgi/handler/email?format=json&from={Uri.EscapeDataString(from)}&to={Uri.EscapeDataString(to)}"), new ByteArrayContent(message), Cancel);
        var text = await response.Content.ReadAsStringAsync(Cancel);
        Assert.True(text.StartsWith('{'), text);
        var body = JsonSerializer.Deserialize<JsonElement>(text);
        return (body.GetProperty("outcome").GetString()!, body.TryGetProperty("rejectReason", out var reason) ? reason.GetString() : null);
    }

    private static byte[] Message(string id, int size = 0) => Encoding.ASCII.GetBytes(
        $"Message-ID: <{id}@elsewhere.example>\r\nFrom: kim@elsewhere.example\r\nTo: sam@example.com\r\nSubject: Hello\r\n\r\n"
        + string.Concat(Enumerable.Repeat(new string('x', 76) + "\r\n", size / 78)) + "Bye.\r\n");

    [Fact]
    public async Task A_message_arrives()
    {
        Assert.Equal(("ok", null), await SendAsync(Message("one")));
        // Miniflare itself takes no more than 1 MiB.
        Assert.Equal(("ok", null), await SendAsync(Message("two", 900 * 1024)));

        Assert.Equal(2, await _world.Factory.WithDbAsync(db => Task.FromResult(db.Messages.Count())));
    }

    [Fact]
    public async Task An_unknown_address_is_refused_for_good()
    {
        var (outcome, reason) = await SendAsync(Message("one"), to: "nobody@example.com");

        Assert.Equal("ok", outcome);
        Assert.Contains("no such address", reason, StringComparison.Ordinal);
    }

    /// <summary>AC1. An exception is what makes Cloudflare answer with a temporary error.</summary>
    [Fact]
    public async Task With_the_server_away_it_throws_and_refuses_nothing()
    {
        _world.Store.Down = true;
        var (down, reason) = await SendAsync(Message("one"));
        Assert.Equal(("exception", null), (down, reason));

        _world.Store.Down = false;
        Assert.Equal(("ok", null), await SendAsync(Message("one")));

        await _world.Factory.DisposeAsync();
        (down, reason) = await SendAsync(Message("two"));
        Assert.Equal(("exception", null), (down, reason));
    }
}
