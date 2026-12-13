namespace Runova.Mail.Cloudflare;

/// <summary>
/// Remembers each nonce for as long as a request with it could still be fresh. Only signed requests
/// get this far, so nobody else can fill it.
/// </summary>
internal sealed class UsedNonces(TimeProvider time)
{
    /// <summary>A request counts from this long before its time to this long after.</summary>
    public static readonly TimeSpan Window = TimeSpan.FromMinutes(5);

    public static readonly TimeSpan Keep = Window * 2;

    private readonly Lock _lock = new();
    private readonly HashSet<string> _used = new(StringComparer.Ordinal);
    private readonly Queue<(DateTimeOffset At, string Nonce)> _order = new();

    public int Count
    {
        get
        {
            lock (_lock)
            {
                return _used.Count;
            }
        }
    }

    /// <summary>False when it was used before.</summary>
    public bool Use(string nonce)
    {
        var now = time.GetUtcNow();
        lock (_lock)
        {
            while (_order.TryPeek(out var oldest) && oldest.At + Keep < now)
            {
                _used.Remove(_order.Dequeue().Nonce);
            }

            if (!_used.Add(nonce))
            {
                return false;
            }

            _order.Enqueue((now, nonce));
            return true;
        }
    }
}
