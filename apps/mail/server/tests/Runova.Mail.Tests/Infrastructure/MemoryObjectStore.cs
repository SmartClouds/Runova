using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using Microsoft.Extensions.Time.Testing;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>
/// Stands in for Garage where a test is about something else. It meets the same contract tests, and
/// can be told to fail.
/// </summary>
internal sealed class MemoryObjectStore(TimeProvider? time = null) : IObjectStore
{
    private readonly ConcurrentDictionary<string, (byte[] Content, DateTimeOffset At)> _objects = new(StringComparer.Ordinal);
    private readonly TimeProvider _time = time ?? new FakeTimeProvider();

    /// <summary>Set to make every call fail, as a stopped Garage would.</summary>
    public bool Down { get; set; }

    private int _waiting;

    /// <summary>Set to keep every write waiting for it, so a test can have several at the same point.</summary>
    public Task? Hold { get; set; }

    public int Waiting => Volatile.Read(ref _waiting);

    public IReadOnlyCollection<string> Names => [.. _objects.Keys];

    public byte[] this[string name]
    {
        get => _objects[name].Content;
        set => _objects[name] = (value, _time.GetUtcNow());
    }

    public async Task PutAsync(string name, Stream content, long length, CancellationToken cancellationToken)
    {
        ThrowIfDown();
        if (Hold is { } hold)
        {
            Interlocked.Increment(ref _waiting);
            await hold.WaitAsync(cancellationToken);
            Interlocked.Decrement(ref _waiting);
        }

        using var copy = new MemoryStream();
        await content.CopyToAsync(copy, cancellationToken);
        if (copy.Length != length)
        {
            throw new ArgumentException($"{length} bytes were announced and {copy.Length} came.", nameof(length));
        }

        this[name] = copy.ToArray();
    }

    public Task<Stream?> OpenAsync(string name, CancellationToken cancellationToken)
    {
        ThrowIfDown();
        return Task.FromResult<Stream?>(_objects.TryGetValue(name, out var found) ? new MemoryStream(found.Content, writable: false) : null);
    }

    public Task DeleteAsync(IReadOnlyCollection<string> names, CancellationToken cancellationToken)
    {
        ThrowIfDown();
        foreach (var name in names)
        {
            _objects.TryRemove(name, out _);
        }

        return Task.CompletedTask;
    }

    public async IAsyncEnumerable<StoredObject> ListAsync(string prefix, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        ThrowIfDown();
        foreach (var (name, (content, at)) in _objects.OrderBy(pair => pair.Key, StringComparer.Ordinal))
        {
            if (name.StartsWith(prefix, StringComparison.Ordinal))
            {
                yield return new StoredObject(name, content.Length, at);
            }
        }

        await Task.CompletedTask;
    }

    public Task CheckAsync(CancellationToken cancellationToken)
    {
        ThrowIfDown();
        return Task.CompletedTask;
    }

    private void ThrowIfDown()
    {
        if (Down)
        {
            throw new ObjectStoreUnavailableException("The test turned the store off.");
        }
    }
}
