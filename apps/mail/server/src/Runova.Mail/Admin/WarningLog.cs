using Runova.ServerCore.Security;

namespace Runova.Mail.Admin;

/// <summary>Something the server wrote into its log. <c>Level</c> is <c>warning</c>, <c>error</c> or <c>critical</c>.</summary>
internal sealed record WarningDto(long At, string Level, string Source, string Message, string? Error);

/// <summary>
/// The newest warnings and errors of the server's log, so an owner can look without opening a
/// terminal. They are in memory and start over with the server. The whole log is the container's.
/// </summary>
internal sealed class WarningLog(TimeProvider time, Redactor redactor) : ILoggerProvider
{
    public const int Kept = 500;

    private const string OwnPrefix = "Runova.Mail.";
    private const int MaxMessage = 1000;

    /// <summary>It writes the setup code, which is for whoever can read the container's log and for nobody else.</summary>
    private static readonly string _setupCode = typeof(Setup.SetupCode).FullName!;

    private readonly Queue<WarningDto> _lines = new(Kept);
    private readonly Lock _lock = new();

    public IReadOnlyList<WarningDto> Newest()
    {
        lock (_lock)
        {
            return [.. _lines.Reverse()];
        }
    }

    public ILogger CreateLogger(string categoryName) => new Writer(this, categoryName);

    public void Dispose()
    {
        // Nothing to let go of.
    }

    private static string? Describe(Exception? error)
    {
        var parts = new List<string>();
        for (; error is not null && parts.Count < 3; error = error.InnerException)
        {
            parts.Add($"{error.GetType().Name}: {error.Message}");
        }

        return parts.Count == 0 ? null : string.Join(" < ", parts);
    }

    private string Clean(string text) => redactor.Redact(text.Length > MaxMessage ? text[..MaxMessage] : text);

    private void Add(LogLevel level, string category, string message, Exception? error)
    {
        var line = new WarningDto(
            time.GetUtcNow().ToUnixTimeMilliseconds(),
            level.ToString().ToLowerInvariant(),
            category.StartsWith(OwnPrefix, StringComparison.Ordinal) ? category[OwnPrefix.Length..] : category,
            Clean(message),
            Describe(error) is { } described ? Clean(described) : null);
        lock (_lock)
        {
            if (_lines.Count == Kept)
            {
                _lines.Dequeue();
            }

            _lines.Enqueue(line);
        }
    }

    private sealed class Writer(WarningLog log, string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel is >= LogLevel.Warning and < LogLevel.None && category != _setupCode;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (IsEnabled(logLevel))
            {
                log.Add(logLevel, category, formatter(state, exception), exception);
            }
        }
    }
}
