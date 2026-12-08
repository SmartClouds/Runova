namespace Runova.ServerCore.Traffic;

/// <summary>A path a person wrote for a trap: the stored form, or why it cannot be one.</summary>
internal readonly record struct TrapShape(string? Path, string? Problem);

/// <summary>One trap of one site. Path is stored the way it is matched (<see cref="TrapPaths.Check"/>).</summary>
internal readonly record struct TrapRule(long Id, string SiteId, string Path, bool Prefix);

/// <summary>
/// Trap paths (T035): paths no real visitor of a site asks for, so the first request to one gives
/// the address away. Matching is on the path as nginx serves it (<see cref="AttackDetector.Served"/>),
/// and on that path decoded once more for double encoding, lowercase. A trailing slash never
/// matters. An exact trap matches its path; a prefix trap matches its path and everything under it,
/// cut at a slash, so /wp-admin never catches /wp-admin-guide.
/// </summary>
internal static class TrapPaths
{
    public const int MaxLength = 200;

    /// <summary>At most this many traps on one site.</summary>
    public const int MaxPerSite = 50;

    /// <summary>Whether the trap is <paramref name="written"/>'s stored form, and if not, why not.</summary>
    public static TrapShape Check(string? written)
    {
        var text = written?.Trim() ?? "";
        if (!text.StartsWith('/'))
        {
            return new(null, "Write a path that starts with /.");
        }

        if (text.Length > MaxLength)
        {
            return new(null, $"Keep the path to {MaxLength} characters.");
        }

        if (text.Contains('?', StringComparison.Ordinal))
        {
            return new(null, "Leave out the query (after ?). A trap matches the path only.");
        }

        if (text.Contains('#', StringComparison.Ordinal))
        {
            return new(null, "Leave out the part after #. Browsers never send it.");
        }

        foreach (var c in text)
        {
            if (char.IsWhiteSpace(c) || char.IsControl(c))
            {
                return new(null, "A path cannot hold spaces or control characters.");
            }
        }

        var path = Normalise(text);
        return path == "/"
            ? new(null, "A trap on / would catch every visitor. Name a path under it.")
            : new(path, null);
    }

    /// <summary>A path from the log the way traps are stored and matched: served, lowercase, no trailing slash.</summary>
    public static string Normalise(string requested)
    {
        ArgumentNullException.ThrowIfNull(requested);
        return Trimmed(AttackDetector.Served(requested).ToLowerInvariant());
    }

    /// <summary>Whether a request for <paramref name="requested"/> (as the log has it) walks into the trap.</summary>
    public static bool Matches(string requested, string trap, bool prefix)
    {
        ArgumentNullException.ThrowIfNull(trap);
        var served = Normalise(requested);
        if (Hits(served, trap, prefix))
        {
            return true;
        }

        if (!served.Contains('%', StringComparison.Ordinal))
        {
            return false;
        }

        var again = Trimmed(AttackDetector.Served(served));
        return again != served && Hits(again, trap, prefix);
    }

    private static bool Hits(string served, string trap, bool prefix) =>
        served == trap || (prefix && served.Length > trap.Length && served[trap.Length] == '/' && served.StartsWith(trap, StringComparison.Ordinal));

    /// <summary>Without its trailing slash. Served leaves at most one.</summary>
    private static string Trimmed(string path) => path.Length > 1 && path.EndsWith('/') ? path[..^1] : path;
}

/// <summary>Every site's traps, as the detector reads them on each request. Immutable: a change makes a new set.</summary>
internal sealed class TrapSet
{
    public static readonly TrapSet Empty = new([]);

    private readonly Dictionary<string, TrapRule[]> _bySite;

    public TrapSet(IEnumerable<TrapRule> rules)
    {
        ArgumentNullException.ThrowIfNull(rules);
        _bySite = rules.GroupBy(rule => rule.SiteId, StringComparer.Ordinal).ToDictionary(group => group.Key, group => group.ToArray(), StringComparer.Ordinal);
        Count = _bySite.Values.Sum(traps => traps.Length);
    }

    public int Count { get; }

    public bool Has(string siteId) => _bySite.ContainsKey(siteId);

    /// <summary>The site's trap the request walked into, if any.</summary>
    public TrapRule? Match(string siteId, string requested)
    {
        if (!_bySite.TryGetValue(siteId, out var traps))
        {
            return null;
        }

        foreach (var trap in traps)
        {
            if (TrapPaths.Matches(requested, trap.Path, trap.Prefix))
            {
                return trap;
            }
        }

        return null;
    }
}
