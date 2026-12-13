using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text.Json;
using Runova.Mail.Sending;

namespace Runova.Mail.Cloudflare;

/// <summary>Cloudflare's own program, which brings requests to a server without an open port.</summary>
internal sealed class Cloudflared(IConfiguration configuration) : IDisposable
{
    /// <summary>Where it is. The image brings it along.</summary>
    public const string ProgramKey = "Mail:Cloudflared";

    /// <summary>All it gets of the server's environment. The rest has the keys of the mail files in it.</summary>
    private static readonly string[] _passedOn =
        ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "SSL_CERT_FILE", "SSL_CERT_DIR", "HTTPS_PROXY", "NO_PROXY", "PATHEXT", "COMSPEC"];

    private readonly HttpClient _http = new() { Timeout = TimeSpan.FromSeconds(3) };

    public void Dispose() => _http.Dispose();

    /// <param name="arguments">What comes after <c>tunnel</c>. Anybody on the server can read them.</param>
    /// <param name="token">Of the tunnel to run, or null for one without an account.</param>
    /// <param name="hear">Gets every line it writes.</param>
    /// <exception cref="System.ComponentModel.Win32Exception">It is not there.</exception>
    public Running Start(IReadOnlyList<string> arguments, string? token, Action<string?> hear)
    {
        var metrics = string.Create(CultureInfo.InvariantCulture, $"127.0.0.1:{FreePort()}");
        var start = new ProcessStartInfo(configuration[ProgramKey] is { Length: > 0 } program ? program : "cloudflared")
        {
            RedirectStandardError = true,
            RedirectStandardOutput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var argument in (string[])["tunnel", "--no-autoupdate", "--metrics", metrics, .. arguments])
        {
            start.ArgumentList.Add(argument);
        }

        start.Environment.Clear();
        foreach (var name in _passedOn)
        {
            if (Environment.GetEnvironmentVariable(name) is { } value)
            {
                start.Environment[name] = value;
            }
        }

        if (token is not null)
        {
            start.Environment["TUNNEL_TOKEN"] = token;
        }

        var process = new Process { StartInfo = start };
        process.OutputDataReceived += (_, line) => hear(line.Data);
        process.ErrorDataReceived += (_, line) => hear(line.Data);
        try
        {
            process.Start();
        }
        catch
        {
            process.Dispose();
            throw;
        }

        process.BeginOutputReadLine();
        process.BeginErrorReadLine();
        return new Running(process, _http, new Uri($"http://{metrics}"));
    }

    private static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    /// <summary>One that runs. It stops when this goes.</summary>
    internal sealed class Running(Process process, HttpClient http, Uri metrics) : IAsyncDisposable
    {
        private const int Sigterm = 15;

        public bool HasExited => process.HasExited;

        public Task WaitForExitAsync(CancellationToken cancellationToken) => process.WaitForExitAsync(cancellationToken);

        public async Task<bool> IsReadyAsync(CancellationToken cancellationToken) => await AskAsync("ready", cancellationToken) is not null;

        /// <summary>The name Cloudflare gave a tunnel without an account, once there is one.</summary>
        public async Task<string?> TemporaryNameAsync(CancellationToken cancellationToken)
        {
            if (await AskAsync("quicktunnel", cancellationToken) is not { } answer)
            {
                return null;
            }

            try
            {
                using var json = JsonDocument.Parse(answer);
                return json.RootElement.Text("hostname") is { } name && Uri.CheckHostName(name) == UriHostNameType.Dns ? name : null;
            }
            catch (JsonException)
            {
                return null;
            }
        }

        public async ValueTask DisposeAsync()
        {
            await StopAsync();
            process.Dispose();
        }

        private async Task<string?> AskAsync(string path, CancellationToken cancellationToken)
        {
            try
            {
                using var answer = await http.GetAsync(new Uri(metrics, path), cancellationToken);
                return answer.IsSuccessStatusCode ? await answer.Content.ReadAsStringAsync(cancellationToken) : null;
            }
            catch (Exception error) when (error is HttpRequestException || (error is TaskCanceledException && !cancellationToken.IsCancellationRequested))
            {
                return null;
            }
        }

        /// <summary>Asks it to finish what it is passing on, and ends it when it does not.</summary>
        private async Task StopAsync()
        {
            if (process.HasExited)
            {
                return;
            }

            if (!OperatingSystem.IsWindows() && Kill(process.Id, Sigterm) == 0)
            {
                using var patience = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                try
                {
                    await process.WaitForExitAsync(patience.Token);
                    return;
                }
                catch (OperationCanceledException)
                {
                    // The hard way then.
                }
            }

            process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync(CancellationToken.None);
        }

        [DllImport("libc", EntryPoint = "kill")]
        [DefaultDllImportSearchPaths(DllImportSearchPath.SafeDirectories)]
        private static extern int Kill(int process, int signal);
    }
}
