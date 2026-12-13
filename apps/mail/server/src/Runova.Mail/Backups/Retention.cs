using System.Globalization;

namespace Runova.Mail.Backups;

/// <summary>Which backups stay. Days, weeks (from Monday) and months are those of UTC, and today's count.</summary>
internal static class Retention
{
    public const int Days = 7;
    public const int Weeks = 4;
    public const int Months = 6;

    /// <summary>No backup that is kept is older than this, so a mail file nobody has used for as long is in none of them.</summary>
    public const int LongestDays = 190;

    /// <summary>The newest one of each of the last days, weeks and months, and the newest of all in any case.</summary>
    public static IReadOnlyCollection<DateTimeOffset> Kept(IReadOnlyCollection<DateTimeOffset> all, DateTimeOffset now, int days, int weeks, int months)
    {
        var newestFirst = all.OrderDescending().ToList();
        var kept = new HashSet<DateTimeOffset>(newestFirst.Take(1));
        void KeepNewestOf(Func<DateTimeOffset, int> number, int count) => kept.UnionWith(newestFirst
            .Where(at => number(now) - number(at) is >= 0 and var ago && ago < count)
            .GroupBy(number)
            .Select(group => group.First()));
        KeepNewestOf(DayOf, days);
        // The first day there is was a Monday.
        KeepNewestOf(at => DayOf(at) / 7, weeks);
        KeepNewestOf(at => (at.UtcDateTime.Year * 12) + at.UtcDateTime.Month, months);
        return kept;
    }

    private static int DayOf(DateTimeOffset at) => DateOnly.FromDateTime(at.UtcDateTime).DayNumber;
}

/// <summary>A backup's name, which says when it was made.</summary>
internal static class BackupName
{
    private const string Before = "runova-mail-";
    private const string After = ".rmb";
    private const string Format = "yyyyMMdd-HHmmss";

    public static string At(DateTimeOffset time) => Before + time.UtcDateTime.ToString(Format, CultureInfo.InvariantCulture) + After;

    /// <summary>When the backup with this name was made, or null when it is not a name of one.</summary>
    public static DateTimeOffset? TimeOf(string? name) =>
        name?.Length == Before.Length + Format.Length + After.Length
        && name.StartsWith(Before, StringComparison.Ordinal)
        && name.EndsWith(After, StringComparison.Ordinal)
        && DateTimeOffset.TryParseExact(name[Before.Length..^After.Length], Format, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var at)
            ? at
            : null;
}
