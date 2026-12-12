namespace Runova.Website.Core.Boards;

/// <summary>
/// How often a card comes back. <paramref name="Day"/> is the day of the month it started on, so a
/// card due on the 31st is due then again after a shorter month. <paramref name="OffsetMinutes"/> is
/// the person's distance from UTC when they set it, so a weekday is a weekday where they are.
/// </summary>
public readonly record struct CardRepeat(string Unit, int Every, int Day, int OffsetMinutes)
{
    public const string Daily = "day";
    public const string Weekdays = "weekday";
    public const string Weekly = "week";
    public const string Monthly = "month";
    public const string Yearly = "year";
    public const int MaxEvery = 99;

    /// <summary>The furthest any place is from UTC.</summary>
    public const int MaxOffset = 14 * 60;

    public static IReadOnlyList<string> Units { get; } = [Daily, Weekdays, Weekly, Monthly, Yearly];

    public static bool IsValid(string? unit, int every) => Units.Contains(unit) && every is >= 1 and <= MaxEvery;

    /// <summary>The first time after both <paramref name="due"/> and <paramref name="now"/>.</summary>
    public DateTimeOffset Next(DateTimeOffset due, DateTimeOffset now)
    {
        var offset = TimeSpan.FromMinutes(OffsetMinutes);
        var at = due.ToOffset(offset);
        var start = at;

        // Far behind, skip most of the way at once: a daily card left for years is not worth a loop of thousands.
        if (Unit is Daily or Weekly && now > at)
        {
            var step = (Unit == Weekly ? 7 : 1) * Every;
            at = at.AddDays(Math.Floor((now - at).TotalDays / step) * step);
        }

        do
        {
            at = Step(at);
        }
        while (at <= now || at <= start);
        return at.ToUniversalTime();
    }

    private DateTimeOffset Step(DateTimeOffset at) => Unit switch
    {
        Weekdays => NextWeekday(at),
        Weekly => at.AddDays(7 * Every),
        Monthly => OnDay(at.AddMonths(Every)),
        Yearly => OnDay(at.AddYears(Every)),
        _ => at.AddDays(Every),
    };

    private DateTimeOffset NextWeekday(DateTimeOffset at)
    {
        for (var left = Every; left > 0;)
        {
            at = at.AddDays(1);
            left -= at.DayOfWeek is DayOfWeek.Saturday or DayOfWeek.Sunday ? 0 : 1;
        }

        return at;
    }

    private DateTimeOffset OnDay(DateTimeOffset at) =>
        at.AddDays(Math.Min(Math.Max(Day, 1), DateTime.DaysInMonth(at.Year, at.Month)) - at.Day);
}
