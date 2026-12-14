using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.ComponentModel;
using System.Diagnostics;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Runova.Mail.Messages;

/// <summary>
/// Has HTML that somebody else wrote read in a process of its own, which is this same program with
/// another job. A letter can be built to end the process that parses it, as .NET cannot catch a stack
/// that runs out, or to keep it busy for hours, which nothing can stop from the inside. Here that
/// costs one helper, which the next letter replaces, and the letter is shown as plain text.
/// </summary>
internal sealed partial class HtmlReader : IAsyncDisposable
{
    /// <summary>The argument that makes this program a helper.</summary>
    public const string Command = "read-html";

    /// <summary>In bytes and hexadecimal, as .NET wants it: 400 MB.</summary>
    private const string MostMemory = "0x19000000";

    private const int MaxFrame = 64 * 1024 * 1024;

    /// <summary>All a helper gets of the server's environment. The rest has the keys of the mail files in it.</summary>
    private static readonly string[] _passedOn = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "SystemRoot", "DOTNET_ROOT", "LANG", "TZ"];

    private static readonly TimeSpan _idleFor = TimeSpan.FromMinutes(10);

    private readonly ILogger<HtmlReader> _logger;
    private readonly TimeProvider _time;
    private readonly ITimer _tidying;
    private readonly CancellationTokenSource _closing = new();
    private readonly ConcurrentDictionary<Helper, byte> _all = new();

    /// <summary>Mail that comes in and people who read theirs never wait for each other.</summary>
    private readonly Lane _incoming = new(1);
    private readonly Lane _people = new(2);

    public HtmlReader(ILogger<HtmlReader> logger, TimeProvider time)
    {
        (_logger, _time) = (logger, time);
        _tidying = time.CreateTimer(_ => EndIdle(), null, TimeSpan.FromMinutes(1), TimeSpan.FromMinutes(1));
    }

    /// <summary>How long one letter may take. Honest ones take a few hundredths of a second.</summary>
    public TimeSpan Patience { get; init; } = TimeSpan.FromSeconds(10);

    /// <summary>How long a helper may take to start, on a machine that is busy.</summary>
    private static readonly TimeSpan _startPatience = TimeSpan.FromSeconds(60);

    /// <summary>The program to start, or null for this one.</summary>
    public string? Program { get; init; }

    /// <summary>How many helpers there are right now.</summary>
    public int Running => _all.Count;

    /// <summary>What a letter that came in says, or null when its HTML is nothing to open again.</summary>
    public Task<HtmlLook?> LookAsync(string html, CancellationToken cancellationToken) =>
        AskAsync<HtmlLook>(_incoming, new Question(Job.Look, html), cancellationToken);

    /// <inheritdoc cref="HtmlCleaner.Clean"/>
    public async Task<CleanedHtml> CleanAsync(string html, bool remoteImages, CancellationToken cancellationToken) =>
        html.Length == 0
            ? new CleanedHtml(string.Empty, false)
            : await AskAsync<CleanedHtml>(_people, new Question(Job.Clean, html, remoteImages), cancellationToken)
                ?? new CleanedHtml(AsText(Plain(html)), false);

    /// <inheritdoc cref="HtmlWork.Write"/>
    public async Task<WrittenHtml> WriteAsync(string html, Guid? picturesOf, CancellationToken cancellationToken)
    {
        if (html.Length == 0)
        {
            return new WrittenHtml(string.Empty, string.Empty, []);
        }

        if (await AskAsync<WrittenHtml>(_people, new Question(Job.Write, html, PicturesOf: picturesOf), cancellationToken) is { } written)
        {
            return written;
        }

        var text = Plain(html);
        return new WrittenHtml(AsText(text), text, []);
    }

    /// <summary>The words of HTML no helper could read.</summary>
    public static string Plain(string html) => BoundedHtml.TextWithoutParsing(html);

    private static string AsText(string text) => $"<pre>{WebUtility.HtmlEncode(text)}</pre>";

    public async ValueTask DisposeAsync()
    {
        if (!_closing.IsCancellationRequested)
        {
            await _closing.CancelAsync();
            await _tidying.DisposeAsync();
            foreach (var helper in _all.Keys)
            {
                End(helper);
            }
        }
    }

    /// <summary>The answer, or null when there will not be one for this HTML.</summary>
    private async Task<T?> AskAsync<T>(Lane lane, Question question, CancellationToken cancellationToken)
        where T : class
    {
        await lane.Room.WaitAsync(cancellationToken);
        Helper? helper = null;
        var isFine = false;
        try
        {
            helper = lane.Idle.TryPop(out var waiting) ? waiting : await StartAsync(cancellationToken);
            using var patience = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _closing.Token);
            patience.CancelAfter(Patience);
            var answer = await helper.AskAsync(JsonSerializer.SerializeToUtf8Bytes(question, Words.Default.Question), patience.Token);
            var result = (T?)JsonSerializer.Deserialize(answer, typeof(T), Words.Default);
            isFine = true;
            return result;
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            LogSlow(_logger, question.Html.Length, (int)Patience.TotalSeconds);
            return null;
        }
        // Its end of the pipe closed, or what came is cut off: the process is gone.
        catch (Exception error) when (error is IOException or InvalidDataException or JsonException)
        {
            LogCrashed(_logger, question.Html.Length);
            return null;
        }
        catch (Exception error) when (error is Win32Exception or InvalidOperationException)
        {
            LogNotStarted(_logger, error);
            return null;
        }
        finally
        {
            if (helper is not null)
            {
                if (isFine && !_closing.IsCancellationRequested)
                {
                    helper.Since = _time.GetUtcNow();
                    lane.Idle.Push(helper);
                }
                else
                {
                    End(helper);
                }
            }

            lane.Room.Release();
        }
    }

    private async Task<Helper> StartAsync(CancellationToken cancellationToken)
    {
        var helper = new Helper(Process.Start(StartInfo(Program)) ?? throw new InvalidOperationException("The program did not start."));
        _all[helper] = 0;
        try
        {
            // It says hello once it is ready, so that starting does not count as reading.
            using var patience = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, _closing.Token);
            patience.CancelAfter(_startPatience);
            await helper.AskAsync([], patience.Token);
            return helper;
        }
        catch
        {
            End(helper);
            throw;
        }
    }

    internal static ProcessStartInfo StartInfo(string? program)
    {
        var start = new ProcessStartInfo(program ?? DotNet())
        {
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        start.ArgumentList.Add(typeof(HtmlReader).Assembly.Location);
        start.ArgumentList.Add(Command);
        start.Environment.Clear();
        foreach (var name in _passedOn)
        {
            if (Environment.GetEnvironmentVariable(name) is { } value)
            {
                start.Environment[name] = value;
            }
        }

        start.Environment["DOTNET_GCHeapHardLimit"] = MostMemory;
        start.Environment["DOTNET_gcConcurrent"] = "0";
        // Without it a process leaves a socket in the temporary folder, also one that was ended.
        start.Environment["DOTNET_EnableDiagnostics"] = "0";
        return start;
    }

    /// <summary>The host this process runs on. Its runtime is in shared/Microsoft.NETCore.App/(version) next to it.</summary>
    private static string DotNet()
    {
        var host = Path.GetFullPath(Path.Combine(RuntimeEnvironment.GetRuntimeDirectory(), "..", "..", "..", OperatingSystem.IsWindows() ? "dotnet.exe" : "dotnet"));
        return File.Exists(host) ? host : "dotnet";
    }

    private void End(Helper helper)
    {
        if (_all.TryRemove(helper, out _))
        {
            helper.Dispose();
        }
    }

    private void EndIdle()
    {
        var before = _time.GetUtcNow() - _idleFor;
        foreach (var lane in (Lane[])[_incoming, _people])
        {
            var keep = new List<Helper>();
            while (lane.Idle.TryPop(out var helper))
            {
                if (helper.Since > before)
                {
                    keep.Add(helper);
                }
                else
                {
                    End(helper);
                }
            }

            keep.ForEach(lane.Idle.Push);
        }
    }

    /// <summary>
    /// The helper's side: answers one question after the other until the server closes the pipe. It
    /// ends itself when one takes far too long, for when the server is no longer there to do it.
    /// </summary>
    public static int Serve(Stream input, Stream output)
    {
        using var watch = new Timer(_ => Process.GetCurrentProcess().Kill());
        var head = new byte[sizeof(int)];
        while (ReadFrame(input) is { } asked)
        {
            byte[] answer = [];
            if (asked.Length > 0)
            {
                watch.Change(TimeSpan.FromMinutes(1), Timeout.InfiniteTimeSpan);
                answer = Answer(JsonSerializer.Deserialize(asked, Words.Default.Question)!);
                watch.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            }

            BinaryPrimitives.WriteInt32LittleEndian(head, answer.Length);
            output.Write(head);
            output.Write(answer);
            output.Flush();
        }

        return 0;
    }

    private static byte[] Answer(Question question) => question.Job switch
    {
        Job.Look => JsonSerializer.SerializeToUtf8Bytes(HtmlWork.Look(question.Html), Words.Default.HtmlLook),
        Job.Clean => JsonSerializer.SerializeToUtf8Bytes(HtmlCleaner.Clean(question.Html, question.RemoteImages), Words.Default.CleanedHtml),
        _ => JsonSerializer.SerializeToUtf8Bytes(HtmlWork.Write(question.Html, question.PicturesOf), Words.Default.WrittenHtml),
    };

    private static byte[]? ReadFrame(Stream input)
    {
        Span<byte> head = stackalloc byte[sizeof(int)];
        if (input.ReadAtLeast(head, head.Length, throwOnEndOfStream: false) < head.Length)
        {
            return null;
        }

        var frame = new byte[BinaryPrimitives.ReadInt32LittleEndian(head)];
        input.ReadExactly(frame);
        return frame;
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "The HTML of a message ({Length} characters) was given up on after {Seconds} seconds. It is shown as plain text.")]
    private static partial void LogSlow(ILogger logger, int length, int seconds);

    [LoggerMessage(Level = LogLevel.Warning, Message = "The HTML of a message ({Length} characters) ended the helper that read it. It is shown as plain text.")]
    private static partial void LogCrashed(ILogger logger, int length);

    [LoggerMessage(Level = LogLevel.Error, Message = "The helper that reads HTML does not start, so messages are shown as plain text")]
    private static partial void LogNotStarted(ILogger logger, Exception error);

    internal enum Job
    {
        Look,
        Clean,
        Write,
    }

    internal sealed record Question(Job Job, string Html, bool RemoteImages = false, Guid? PicturesOf = null);

    private sealed class Lane(int places)
    {
        public SemaphoreSlim Room { get; } = new(places, places);

        public ConcurrentStack<Helper> Idle { get; } = new();
    }

    private sealed class Helper : IDisposable
    {
        private readonly Process _process;

        public Helper(Process process)
        {
            _process = process;
            // A stack that ran out is written there frame by frame. It has to be read, and says nothing.
            process.ErrorDataReceived += (_, _) => { };
            process.BeginErrorReadLine();
        }

        public DateTimeOffset Since { get; set; }

        public async Task<byte[]> AskAsync(byte[] question, CancellationToken cancellationToken)
        {
            var (input, output) = (_process.StandardInput.BaseStream, _process.StandardOutput.BaseStream);
            var head = new byte[sizeof(int)];
            BinaryPrimitives.WriteInt32LittleEndian(head, question.Length);
            await input.WriteAsync(head, cancellationToken);
            await input.WriteAsync(question, cancellationToken);
            await input.FlushAsync(cancellationToken);
            await output.ReadExactlyAsync(head, cancellationToken);
            var length = BinaryPrimitives.ReadInt32LittleEndian(head);
            if (length is < 0 or > MaxFrame)
            {
                throw new InvalidDataException("That is no answer.");
            }

            var answer = new byte[length];
            await output.ReadExactlyAsync(answer, cancellationToken);
            return answer;
        }

        public void Dispose()
        {
            try
            {
                _process.Kill();
            }
            catch (Exception error) when (error is InvalidOperationException or Win32Exception)
            {
                // It ended by itself.
            }

            _process.Dispose();
        }
    }

    [JsonSerializable(typeof(Question))]
    [JsonSerializable(typeof(HtmlLook))]
    [JsonSerializable(typeof(CleanedHtml))]
    [JsonSerializable(typeof(WrittenHtml))]
    private sealed partial class Words : JsonSerializerContext;
}
