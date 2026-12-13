namespace Runova.Mail.Security;

/// <summary>
/// Slows down password guessing. Five wrong tries on one address from one caller lock that pair for
/// 15 minutes, and fifty in an hour from anywhere lock the address itself, so a guesser who spreads
/// out is stopped too while one who wants to lock somebody out needs ten callers to do it.
/// </summary>
/// <remarks>
/// An address nobody has counts just the same. Identity's own lockout only exists for real accounts,
/// which would tell a guesser who has one. The counts are in memory: a restart forgives them.
/// </remarks>
internal sealed class SignInThrottle(TimeProvider time)
{
    public const int PerCaller = 5;
    public const int PerAddress = 50;
    public static readonly TimeSpan CallerWindow = TimeSpan.FromMinutes(15);
    public static readonly TimeSpan AddressWindow = TimeSpan.FromHours(1);

    /// <summary>The most counts held at once, so a flood of made-up addresses can not fill the memory.</summary>
    public const int MaxEntries = 20_000;

    private readonly Lock _gate = new();
    private readonly Dictionary<string, Tries> _tries = new(StringComparer.Ordinal);

    /// <summary>How many counts are held, for a test of the bound.</summary>
    internal int Count
    {
        get
        {
            lock (_gate)
            {
                return _tries.Count;
            }
        }
    }

    private readonly record struct Tries(int Count, DateTimeOffset Ends);

    /// <summary>When this caller may try this address again, or null when they may now.</summary>
    public DateTimeOffset? BlockedUntil(string email, string? caller)
    {
        var now = time.GetUtcNow();
        lock (_gate)
        {
            var byCaller = Read(CallerKey(email, caller), now);
            var byAddress = Read(AddressKey(email), now);
            var ends = DateTimeOffset.MinValue;
            if (byCaller.Count >= PerCaller)
            {
                ends = byCaller.Ends;
            }

            if (byAddress.Count >= PerAddress && byAddress.Ends > ends)
            {
                ends = byAddress.Ends;
            }

            return ends > now ? ends : null;
        }
    }

    public void Failed(string email, string? caller)
    {
        var now = time.GetUtcNow();
        lock (_gate)
        {
            MakeRoom(now);
            Add(CallerKey(email, caller), CallerWindow, now);
            Add(AddressKey(email), AddressWindow, now);
        }
    }

    /// <summary>The right password clears this caller's tries. The address keeps its count.</summary>
    public void Succeeded(string email, string? caller)
    {
        lock (_gate)
        {
            _tries.Remove(CallerKey(email, caller));
        }
    }

    /// <summary>
    /// Drops what ran out, and when a flood fills the window itself, the quarter that ends soonest.
    /// Dropping a quarter at a time keeps the cost of a flood spread over many tries.
    /// </summary>
    private void MakeRoom(DateTimeOffset now)
    {
        if (_tries.Count + 2 <= MaxEntries)
        {
            return;
        }

        foreach (var ended in _tries.Where(pair => pair.Value.Ends <= now).Select(pair => pair.Key).ToList())
        {
            _tries.Remove(ended);
        }

        if (_tries.Count + 2 > MaxEntries)
        {
            foreach (var soonest in _tries.OrderBy(pair => pair.Value.Ends).Take(MaxEntries / 4).Select(pair => pair.Key).ToList())
            {
                _tries.Remove(soonest);
            }
        }
    }

    private Tries Read(string key, DateTimeOffset now) =>
        _tries.TryGetValue(key, out var tries) && tries.Ends > now ? tries : default;

    private void Add(string key, TimeSpan window, DateTimeOffset now)
    {
        var tries = Read(key, now);
        _tries[key] = tries.Count == 0 ? new Tries(1, now + window) : tries with { Count = tries.Count + 1 };
    }

    // A line break is in neither an address nor an IP, so two pairs never share a key.
    private static string CallerKey(string email, string? caller) => $"{email}\n{caller}";

    private static string AddressKey(string email) => email;
}
