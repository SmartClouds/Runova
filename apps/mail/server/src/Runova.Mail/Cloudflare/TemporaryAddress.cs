using System.ComponentModel;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Hosting;
using Runova.Mail.Security;

namespace Runova.Mail.Cloudflare;

/// <summary>
/// An address from Cloudflare that needs no account, for a server that has none of its own yet. The
/// setup page is reached through it, so it stays a while after the real address works. The installer
/// turns it on. A server that Runova installed is reached another way and does not need it.
/// </summary>
internal sealed partial class TemporaryAddress(
    Cloudflared cloudflared, TunnelRunner tunnel, ServerSecrets secrets, MailPaths paths, IConfiguration configuration, TimeProvider time, ILogger<TemporaryAddress> logger)
    : BackgroundService
{
    public const string Setting = "Mail:TemporaryAddress";

    private const string FileName = "temporary-address";

    /// <summary>Whoever set the address is still on this one, and has to read where to go.</summary>
    private static readonly TimeSpan _afterwards = TimeSpan.FromMinutes(10);

    private static readonly TimeSpan _pause = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan _look = TimeSpan.FromSeconds(1);

    private string FilePath => FileIn(paths.DataDirectory);

    /// <summary>Where the server can be reached, as somebody on the server itself asks. Null when it cannot.</summary>
    public static async Task<string?> ReadAsync(MailDbContext db, MailPaths paths, CancellationToken cancellationToken) =>
        await db.CloudflareSetups.AsNoTracking().Select(s => s.Hostname).SingleOrDefaultAsync(cancellationToken) is { } name
            ? "https://" + name
            : await ReadFileAsync(FileIn(paths.DataDirectory), cancellationToken);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Of the run before, and good for nothing now.
        File.Delete(FilePath);
        if (!configuration.GetValue<bool>(Setting) || await secrets.ReadAsync(TunnelRunner.TokenName, stoppingToken) is not null)
        {
            return;
        }

        var isOver = false;
        while (!isOver)
        {
            try
            {
                isOver = await RunAsync(stoppingToken);
            }
            catch (Win32Exception error)
            {
                // It will not appear by itself either.
                LogFailed(logger, error.Message);
                return;
            }
            finally
            {
                File.Delete(FilePath);
            }

            await Task.Delay(_pause, time, stoppingToken);
        }
    }

    /// <summary>Runs it until the server has had its own address for long enough. False when it ended by itself before that.</summary>
    private async Task<bool> RunAsync(CancellationToken cancellationToken)
    {
        await using var program = cloudflared.Start(["--url", $"http://127.0.0.1:{MailApplication.PortOf(configuration)}"], token: null, line => LogLine(logger, line));
        string? known = null;
        long? since = null;
        while (!program.HasExited)
        {
            if (await program.TemporaryNameAsync(cancellationToken) is { } name && name != known)
            {
                known = name;
                await File.WriteAllTextAsync(FilePath, "https://" + name, cancellationToken);
                LogAddress(logger, name);
            }

            since = tunnel.Status.State == TunnelStates.Connected ? since ?? time.GetTimestamp() : null;
            if (since is { } start && time.GetElapsedTime(start) >= _afterwards)
            {
                return true;
            }

            var pause = Task.Delay(_look, time, cancellationToken);
            await Task.WhenAny(program.WaitForExitAsync(cancellationToken), pause);
            cancellationToken.ThrowIfCancellationRequested();
        }

        return false;
    }

    /// <summary>The server may write the file or take it away this very moment, and reading must not stop it.</summary>
    private static async Task<string?> ReadFileAsync(string file, CancellationToken cancellationToken)
    {
        try
        {
            using var reader = new StreamReader(new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
            return await reader.ReadToEndAsync(cancellationToken) is { Length: > 0 } address ? address : null;
        }
        catch (Exception error) when (error is FileNotFoundException or UnauthorizedAccessException)
        {
            // Windows refuses a file that is halfway gone, where Linux says it is not there.
            return null;
        }
    }

    private static string FileIn(string dataDirectory) => Path.Combine(dataDirectory, FileName);

    [LoggerMessage(Level = LogLevel.Information, Message = "Until the server has an address of its own it is at https://{Name}")]
    private static partial void LogAddress(ILogger logger, string name);

    [LoggerMessage(Level = LogLevel.Warning, Message = "There is no temporary address. {Problem}")]
    private static partial void LogFailed(ILogger logger, string problem);

    [LoggerMessage(Level = LogLevel.Debug, Message = "cloudflared: {Line}")]
    private static partial void LogLine(ILogger logger, string? line);
}
