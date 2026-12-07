using System.Net;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>One guess: a wrong password, or a connection that only tried a name the server does not have.</summary>
internal sealed record SshAttempt(IpNetwork Visitor, IPAddress Address, string? User, long AtUnixMs);

/// <summary>An address (an IPv6 /64) whose guesses just reached the threshold inside the window.</summary>
internal sealed record SshFlagged(IpNetwork Visitor, IPAddress Address, int Count, long AtUnixMs);

internal sealed record SshDetection(IReadOnlyList<SshAttempt> Attempts, IReadOnlyList<SshFlagged> Flagged);

/// <summary>
/// Counts SSH guesses per address (an IPv4 address, or the /64 of an IPv6 one, as the web
/// detector does) in a sliding window: guessing from the Nth guess inside the last W minutes. It
/// keeps each address's last N guess times, so the count is exact: a guess exactly W old is out.
/// A guess only flags while it is inside the window of the clock, so a day of old lines read
/// after a restart is counted for the card but never raises anything.
/// </summary>
internal sealed class SshGuessDetector(TimeProvider time, int capacity = 50_000, int pendingCapacity = 10_000)
{
    private readonly Dictionary<IpNetwork, LinkedListNode<Guesses>> _tracked = [];
    private readonly LinkedList<Guesses> _byActivity = new();
    private readonly Dictionary<(IpKey Address, int Port), LinkedListNode<Pending>> _pending = [];
    private readonly LinkedList<Pending> _pendingOrder = new();

    private int _attempts = 10;
    private long _windowMs = 10 * 60_000L;

    public int Tracked => _tracked.Count;

    public int Attempts => _attempts;

    public TimeSpan Window => TimeSpan.FromMilliseconds(_windowMs);

    public void Configure(int attempts, int windowMinutes)
    {
        ArgumentOutOfRangeException.ThrowIfLessThan(attempts, 1);
        ArgumentOutOfRangeException.ThrowIfLessThan(windowMinutes, 1);
        _attempts = attempts;
        _windowMs = windowMinutes * 60_000L;
        foreach (var node in _tracked.Values)
        {
            node.Value.Resize(attempts);
        }
    }

    public SshDetection Observe(IReadOnlyList<SshEvent> events)
    {
        ArgumentNullException.ThrowIfNull(events);
        var attempts = new List<SshAttempt>();
        var flagged = new List<SshFlagged>();
        foreach (var found in events)
        {
            var key = IpKey.FromAddress(found.Address);
            switch (found.Kind)
            {
                case SshEventKind.FailedPassword:
                    Forget(key, found.Port);
                    Count(key, found, attempts, flagged);
                    break;
                case SshEventKind.InvalidUser:
                    Remember(key, found);
                    break;
                case SshEventKind.ClosedPreauth or SshEventKind.ResetPreauth or SshEventKind.DisconnectPreauth or SshEventKind.TooManyFailures:
                    if (Forget(key, found.Port) is { } pending)
                    {
                        Count(key, found with { User = pending.User }, attempts, flagged);
                    }

                    break;
                default:
                    break;
            }
        }

        return new SshDetection(attempts, flagged);
    }

    /// <summary>Whether the address (or its /64) has N guesses inside the window that ends now.</summary>
    public bool IsGuessing(IpNetwork visitor) =>
        _tracked.TryGetValue(visitor, out var node) && node.Value.CountSince(time.GetUtcNow().ToUnixTimeMilliseconds() - _windowMs) >= _attempts;

    private void Count(IpKey key, SshEvent found, List<SshAttempt> attempts, List<SshFlagged> flagged)
    {
        var visitor = key.Visitor;
        attempts.Add(new SshAttempt(visitor, found.Address, found.User, found.AtUnixMs));
        var tracked = Track(visitor);
        var at = found.AtUnixMs;
        if (tracked.Flagged && tracked.CountSince(at - _windowMs) < _attempts)
        {
            tracked.Flagged = false;
        }

        tracked.Add(at);
        var count = tracked.CountSince(at - _windowMs);
        if (!tracked.Flagged && count >= _attempts && at > time.GetUtcNow().ToUnixTimeMilliseconds() - _windowMs)
        {
            tracked.Flagged = true;
            flagged.Add(new SshFlagged(visitor, found.Address, count, at));
        }
    }

    private Guesses Track(IpNetwork visitor)
    {
        if (_tracked.TryGetValue(visitor, out var node))
        {
            _byActivity.Remove(node);
            _byActivity.AddLast(node);
            return node.Value;
        }

        if (_tracked.Count >= capacity && _byActivity.First is { } quietest)
        {
            _byActivity.RemoveFirst();
            _tracked.Remove(quietest.Value.Visitor);
        }

        var tracked = new Guesses(visitor, _attempts);
        _tracked[visitor] = _byActivity.AddLast(tracked);
        return tracked;
    }

    private void Remember(IpKey key, SshEvent found)
    {
        Forget(key, found.Port);
        if (_pending.Count >= pendingCapacity && _pendingOrder.First is { } oldest)
        {
            _pendingOrder.RemoveFirst();
            _pending.Remove(oldest.Value.Key);
        }

        _pending[(key, found.Port)] = _pendingOrder.AddLast(new Pending((key, found.Port), found.User));
    }

    private Pending? Forget(IpKey key, int port)
    {
        if (!_pending.Remove((key, port), out var node))
        {
            return null;
        }

        _pendingOrder.Remove(node);
        return node.Value;
    }

    private sealed record Pending((IpKey Address, int Port) Key, string? User);

    /// <summary>The newest guess times of one address, at most N of them, in a ring.</summary>
    private sealed class Guesses(IpNetwork visitor, int size)
    {
        private long[] _times = new long[size];
        private int _count;
        private int _next;

        public IpNetwork Visitor { get; } = visitor;

        public bool Flagged { get; set; }

        public void Add(long at)
        {
            _times[_next] = at;
            _next = (_next + 1) % _times.Length;
            _count = Math.Min(_count + 1, _times.Length);
        }

        /// <summary>How many of the kept times are after <paramref name="after"/> (strictly).</summary>
        public int CountSince(long after)
        {
            var count = 0;
            for (var i = 0; i < _count; i++)
            {
                if (_times[i] > after)
                {
                    count++;
                }
            }

            return count;
        }

        public void Resize(int size)
        {
            var kept = Enumerable.Range(0, _count)
                .Select(i => _times[i])
                .Order()
                .TakeLast(size)
                .ToArray();
            _times = new long[size];
            kept.CopyTo(_times, 0);
            _count = kept.Length;
            _next = _count % size;
        }
    }
}
