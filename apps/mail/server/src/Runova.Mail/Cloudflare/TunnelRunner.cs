using System.ComponentModel;
using Runova.Mail.Security;

namespace Runova.Mail.Cloudflare;

/// <summary><c>State</c> is one of <see cref="TunnelStates"/>. <c>Problem</c> is for an admin to read.</summary>
internal sealed record TunnelStatus(string State, string? Problem = null);

internal static class TunnelStates
{
    /// <summary>The server has no address, so there is nothing to run.</summary>
    public const string Off = "off";
    public const string Starting = "starting";
    public const string Connected = "connected";
    public const string Failed = "failed";
}

/// <summary>
/// Keeps cloudflared running next to the server for as long as there is a tunnel. It dials out to
/// Cloudflare and brings requests back, so the server needs no open port.
/// </summary>
internal sealed partial class TunnelRunner(ServerSecrets secrets, Cloudflared cloudflared, TimeProvider time, ILogger<TunnelRunner> logger)
    : BackgroundService
{
    public const string TokenName = "tunnel.token";

    private static readonly TimeSpan _longestPause = TimeSpan.FromMinutes(1);

    private static readonly TimeSpan _patience = TimeSpan.FromMinutes(2);

    private TaskCompletionSource _changed = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private volatile TunnelStatus _status = new(TunnelStates.Off);
    private volatile string? _lastWords;

    public TunnelStatus Status => _status;

    /// <summary>The token is another one now, or gone.</summary>
    public void Restart() => Volatile.Read(ref _changed).TrySetResult();

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var failures = 0;
        while (!stoppingToken.IsCancellationRequested)
        {
            // Made before the token is read, so a change right after that is not missed.
            var changed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            Volatile.Write(ref _changed, changed);
            using var turn = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            _ = changed.Task.ContinueWith(_ => CancelQuietly(turn), CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            try
            {
                if (await secrets.ReadAsync(TokenName, turn.Token) is not { } token)
                {
                    _status = new TunnelStatus(TunnelStates.Off);
                    await Task.Delay(Timeout.InfiniteTimeSpan, time, turn.Token);
                    continue;
                }

                _status = new TunnelStatus(TunnelStates.Starting);
                var worked = await RunAsync(token, turn.Token);
                failures = worked ? 1 : failures + 1;
            }
            catch (OperationCanceledException)
            {
                failures = 0;
                continue;
            }
            catch (Exception error)
            {
                failures++;
                _lastWords = error is Win32Exception ? "cloudflared is not on this server, or may not be run." : error.Message;
            }

            _status = new TunnelStatus(TunnelStates.Failed, _lastWords ?? "cloudflared stopped without saying why.");
            LogStopped(logger, _status.Problem!);
            try
            {
                var pause = TimeSpan.FromSeconds(Math.Min(_longestPause.TotalSeconds, Math.Pow(2, Math.Min(failures, 10) - 1)));
                await Task.Delay(pause, time, turn.Token);
            }
            catch (OperationCanceledException)
            {
                failures = 0;
            }
        }
    }

    private static void CancelQuietly(CancellationTokenSource turn)
    {
        try
        {
            turn.Cancel();
        }
        catch (ObjectDisposedException)
        {
            // That turn was over already.
        }
    }

    /// <summary>Runs it until it ends by itself, and says whether it was ever connected.</summary>
    private async Task<bool> RunAsync(string token, CancellationToken cancellationToken)
    {
        _lastWords = null;
        await using var program = cloudflared.Start(["run"], token, Hear);
        var connected = false;
        var lastGood = time.GetTimestamp();
        while (!program.HasExited)
        {
            if (await program.IsReadyAsync(cancellationToken))
            {
                connected = true;
                lastGood = time.GetTimestamp();
                _status = new TunnelStatus(TunnelStates.Connected);
            }
            else if (time.GetElapsedTime(lastGood) > _patience)
            {
                // It keeps trying by itself. Where outgoing traffic is blocked, that can go on for ever.
                _status = new TunnelStatus(TunnelStates.Failed, "cloudflared can not reach Cloudflare. " + (_lastWords ?? "The server may not allow outgoing connections to port 7844."));
            }
            else if (_status.State == TunnelStates.Connected)
            {
                _status = new TunnelStatus(TunnelStates.Starting);
            }

            var pause = Task.Delay(TimeSpan.FromMilliseconds(_status.State == TunnelStates.Connected ? 5_000 : 250), time, cancellationToken);
            await Task.WhenAny(program.WaitForExitAsync(cancellationToken), pause);
            cancellationToken.ThrowIfCancellationRequested();
        }

        return connected;
    }

    private void Hear(string? line)
    {
        if (string.IsNullOrWhiteSpace(line))
        {
            return;
        }

        LogLine(logger, line);
        if (line.Contains(" ERR ", StringComparison.Ordinal) || line.Contains("error", StringComparison.OrdinalIgnoreCase))
        {
            // "2026-12-13T09:00:00Z ERR What went wrong"
            var words = line.Split(" ERR ", 2)[^1].Trim();
            _lastWords = words.Length <= 300 ? words : words[..300] + "...";
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The tunnel to Cloudflare stopped and is started again in a moment: {Reason}")]
    private static partial void LogStopped(ILogger logger, string reason);

    [LoggerMessage(Level = LogLevel.Debug, Message = "cloudflared: {Line}")]
    private static partial void LogLine(ILogger logger, string line);
}
