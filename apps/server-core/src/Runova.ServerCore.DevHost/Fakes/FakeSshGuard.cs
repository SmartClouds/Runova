using System.Net;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.DevHost.Fakes;

/// <summary>
/// sshd's log on the DevHost (T031): empty until /dev/ssh/failures adds wrong passwords or
/// /dev/ssh/sign-ins a sign-in (T033). A position is the number of events read, so the guard goes
/// on from where it stopped like the real reader.
/// </summary>
internal sealed class DevSshLog : ISshLog
{
    private readonly Lock _gate = new();
    private readonly List<SshEvent> _events = [];

    public Task<SshLogBatch> ReadAsync(SshLogPosition position, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(position);
        lock (_gate)
        {
            var from = (int)Math.Clamp(position.File == "/devhost/auth.log" ? position.Offset : 0, 0, _events.Count);
            var batch = _events.Skip(from).ToList();
            return Task.FromResult(new SshLogBatch(batch, position with { File = "/devhost/auth.log", Offset = from + batch.Count }, More: false));
        }
    }

    /// <summary>Wrong passwords from one address, a second apart and ending now, the way sshd logs them.</summary>
    public void AddFailures(IPAddress address, string user, int count, long nowUnixMs)
    {
        lock (_gate)
        {
            for (var i = 0; i < count; i++)
            {
                _events.Add(new SshEvent(SshEventKind.FailedPassword, address, 50000 + i, user, false, "password", nowUnixMs - ((count - 1 - i) * 1000L)));
            }
        }
    }

    /// <summary>One sign-in sshd accepted now (T033).</summary>
    public void AddAccepted(IPAddress address, string user, string method, string? key, long nowUnixMs)
    {
        lock (_gate)
        {
            _events.Add(new SshEvent(SshEventKind.Accepted, address, 50000 + _events.Count, user, false, method, nowUnixMs, key));
        }
    }
}

/// <summary>
/// Countries on the DevHost (T033), which has no country file: only the addresses a sign-in was
/// seeded with have one, so everything else stays as unknown as before.
/// </summary>
internal sealed class DevCountries : IGeoDatabase
{
    private readonly Lock _gate = new();
    private readonly Dictionary<IpKey, string> _countries = [];

    public void Set(IPAddress address, string country)
    {
        lock (_gate)
        {
            _countries[IpKey.FromAddress(address)] = country;
        }
    }

    public string? Country(IpKey key)
    {
        lock (_gate)
        {
            return _countries.GetValueOrDefault(key);
        }
    }
}
