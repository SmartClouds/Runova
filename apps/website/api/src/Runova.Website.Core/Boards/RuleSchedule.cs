using NodaTime;
using NodaTime.TimeZones;

namespace Runova.Website.Core.Boards;

/// <summary>When a rule on a schedule runs: a time of day in the time zone it was made in, on the days its unit names.</summary>
public static class RuleSchedule
{
    private static readonly string[] _units = [CardRepeat.Daily, CardRepeat.Weekdays, CardRepeat.Weekly, CardRepeat.Monthly];

    /// <summary>The zone by its IANA name, or null when there is none. The names come with NodaTime and not from the system, so every server knows the same ones.</summary>
    public static DateTimeZone? Zone(string? name) => name is null ? null : DateTimeZoneProviders.Tzdb.GetZoneOrNull(name);

    internal static string? Problem(RulePart part) => part switch
    {
        { Unit: var unit } when !_units.Contains(unit) => $"unit is one of {string.Join(", ", _units)}.",
        { Every: < 1 or > CardRepeat.MaxEvery } => $"every is from 1 to {CardRepeat.MaxEvery}.",
        { Unit: CardRepeat.Weekly, Day: not (>= 0 and <= 6) } => "day is the weekday, from 0 for Sunday to 6.",
        { Unit: CardRepeat.Monthly, Day: not (>= 1 and <= 31) } => "day is the day of the month, from 1 to 31.",
        _ => null,
    };

    /// <param name="last">The time it ran for last, or null when it never did. "Every second week" counts from there.</param>
    /// <returns>The first time after <paramref name="after"/>. Times that were missed are not made up for.</returns>
    public static DateTimeOffset Next(RulePart schedule, DateTimeOffset after, DateTimeOffset? last)
    {
        var day = Today(last ?? after, schedule.TimeZone);
        for (var date = Fit(last is null ? day : Step(day)); ; date = Fit(last is null ? date.AddDays(1) : Step(date)))
        {
            if (AtTime(date, schedule.Minutes ?? 0, schedule.TimeZone) is var at && at > after)
            {
                return at;
            }
        }

        DateOnly Step(DateOnly date) => schedule.Unit switch
        {
            CardRepeat.Weekdays => date.AddDays(1),
            CardRepeat.Weekly => date.AddDays(7 * (schedule.Every ?? 1)),
            CardRepeat.Monthly => new DateOnly(date.Year, date.Month, 1).AddMonths(schedule.Every ?? 1),
            _ => date.AddDays(schedule.Every ?? 1),
        };

        // The first day from this one on that the schedule names.
        DateOnly Fit(DateOnly date)
        {
            while (!IsOn(date))
            {
                date = date.AddDays(1);
            }

            return date;
        }

        bool IsOn(DateOnly date) => schedule.Unit switch
        {
            CardRepeat.Weekdays => date.DayOfWeek is not (DayOfWeek.Saturday or DayOfWeek.Sunday),
            CardRepeat.Weekly => (int)date.DayOfWeek == schedule.Day,
            CardRepeat.Monthly => date.Day == Math.Min(schedule.Day ?? 1, DateTime.DaysInMonth(date.Year, date.Month)),
            _ => true,
        };
    }

    /// <summary>The date it is in a zone, or in UTC when there is no such zone.</summary>
    public static DateOnly Today(DateTimeOffset now, string? zone) =>
        Instant.FromDateTimeOffset(now).InZone(Zone(zone) ?? DateTimeZone.Utc).Date.ToDateOnly();

    /// <summary>A time of day on a date, where the zone is. One that the clocks skip comes as much later as they skip.</summary>
    public static DateTimeOffset AtTime(DateOnly date, int minutes, string? zone) =>
        (LocalDate.FromDateOnly(date) + LocalTime.FromMinutesSinceMidnight(minutes))
            .InZone(Zone(zone) ?? DateTimeZone.Utc, Resolvers.LenientResolver).ToDateTimeOffset().ToUniversalTime();
}
