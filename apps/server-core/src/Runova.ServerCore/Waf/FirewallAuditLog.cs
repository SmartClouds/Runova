using Runova.ServerCore.Execution;
using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Waf;

/// <summary>
/// Follows the firewall's audit log (T041) as ModSecurity appends to it, one JSON entry a line.
/// When the core starts it begins at the end, so a restart does not report old requests again; a
/// log that appears later is read from its start. Only whole lines are read, at most
/// <see cref="DefaultChunk"/> bytes a call, and a line longer than that is skipped whole. A log
/// shorter than the offset was cut back by someone else and is read again from its start. Once
/// everything in it is read and it has passed <see cref="DefaultTruncateAt"/>, it is emptied in
/// place (<c>truncate</c>, so ModSecurity keeps appending to the same file); a line written between
/// the read and the truncate is lost, which the cap makes rare.
/// </summary>
internal sealed class FirewallAuditLog(INginxMachine machine, NginxLayout layout, long truncateAt = FirewallAuditLog.DefaultTruncateAt, int chunk = FirewallAuditLog.DefaultChunk)
{
    public const long DefaultTruncateAt = 16L * 1024 * 1024;

    public const int DefaultChunk = 1024 * 1024;

    private readonly Lock _gate = new();
    private long? _offset;
    private bool _align;
    private long _badLines;

    public string Path => layout.FirewallAuditLog;

    /// <summary>Lines that were not entries of ours, skipped.</summary>
    public long BadLines => Interlocked.Read(ref _badLines);

    /// <summary>
    /// Reads from <paramref name="offset"/> on, where the log ended when detection was turned on, so
    /// an entry written the moment after is read, and nothing from while detection was off is.
    /// </summary>
    public void StartAt(long offset) => Set(offset, align: false);

    public async Task<IReadOnlyList<FirewallFinding>> ReadAsync(CancellationToken cancellationToken)
    {
        if (await machine.LengthAsync(Path, cancellationToken) is not { } length)
        {
            // Not there (yet): when it comes, all of it is new.
            Set(0, align: false);
            return [];
        }

        long offset;
        lock (_gate)
        {
            if (_offset is null)
            {
                _offset = length;
                return [];
            }

            if (length < _offset)
            {
                _offset = 0;
                _align = false;
            }

            offset = _offset.Value;
        }

        var findings = new List<FirewallFinding>();
        if (offset < length)
        {
            var bytes = await machine.ReadRangeAsync(Path, offset, (int)Math.Min(chunk, length - offset), cancellationToken);
            offset += Lines(bytes, findings, full: bytes.Length >= chunk);
            Set(offset, _align);
        }

        if (offset >= length && length > truncateAt)
        {
            await machine.RunAsync(new ProcessSpec { Program = "truncate", Arguments = ["-s", "0", Path] }, cancellationToken);
            Set(0, align: false);
        }

        return findings;
    }

    /// <summary>Takes every whole line; returns how many bytes that used up.</summary>
    private int Lines(byte[] bytes, List<FirewallFinding> findings, bool full)
    {
        var span = bytes.AsSpan();
        var start = 0;
        if (_align)
        {
            // The rest of a line too long to read: skipped up to its end.
            var first = span.IndexOf((byte)'\n');
            if (first < 0)
            {
                return bytes.Length;
            }

            start = first + 1;
            _align = false;
        }

        while (true)
        {
            var end = span[start..].IndexOf((byte)'\n');
            if (end < 0)
            {
                if (start == 0 && full)
                {
                    // One line longer than a whole chunk: not an entry of ours.
                    Interlocked.Increment(ref _badLines);
                    _align = true;
                    return bytes.Length;
                }

                return start;
            }

            var line = span.Slice(start, end);
            if (!line.Trim((byte)'\r').IsEmpty)
            {
                if (FirewallAuditParser.Parse(line) is { } finding)
                {
                    findings.Add(finding);
                }
                else
                {
                    Interlocked.Increment(ref _badLines);
                }
            }

            start += end + 1;
        }
    }

    private void Set(long offset, bool align)
    {
        lock (_gate)
        {
            _offset = offset;
            _align = align;
        }
    }
}
