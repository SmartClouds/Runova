using System.Globalization;
using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public sealed class RuleScheduleTests
{
    private static DateTimeOffset At(string text) => DateTimeOffset.Parse(text, CultureInfo.InvariantCulture);

    private static RulePart Every(string unit, int every = 1, int? day = null, int minutes = 9 * 60, string zone = "Europe/Berlin") =>
        new() { Type = RuleTriggers.Schedule, Unit = unit, Every = every, Day = day, Minutes = minutes, TimeZone = zone };

    [Theory]
    [InlineData("2026-12-14T07:59:00Z", "2026-12-14T08:00:00Z")]
    [InlineData("2026-12-14T08:00:00Z", "2026-12-15T08:00:00Z")]
    public void A_daily_rule_first_runs_at_its_next_time(string now, string expected) =>
        Assert.Equal(At(expected), RuleSchedule.Next(Every(CardRepeat.Daily, 3), At(now), last: null));

    [Fact]
    public void Nine_o_clock_stays_nine_o_clock_through_summer_time()
    {
        // Berlin moves its clocks on 2027-03-28.
        var saturday = RuleSchedule.Next(Every(CardRepeat.Daily), At("2027-03-26T09:00:00Z"), last: null);
        Assert.Equal(At("2027-03-27T08:00:00Z"), saturday);
        Assert.Equal(At("2027-03-28T07:00:00Z"), RuleSchedule.Next(Every(CardRepeat.Daily), saturday, saturday));
    }

    [Fact]
    public void A_time_the_clocks_skip_runs_just_after()
    {
        var next = RuleSchedule.Next(Every(CardRepeat.Daily, minutes: 150), At("2027-03-27T12:00:00Z"), last: null);

        Assert.Equal(At("2027-03-28T01:30:00Z"), next);
    }

    [Fact]
    public void Every_second_week_keeps_to_its_weekday_and_skips_what_was_missed()
    {
        var rule = Every(CardRepeat.Weekly, 2, day: 1);
        var first = RuleSchedule.Next(rule, At("2026-12-16T00:00:00Z"), last: null);
        Assert.Equal(At("2026-12-21T08:00:00Z"), first);
        Assert.Equal(At("2027-01-04T08:00:00Z"), RuleSchedule.Next(rule, first, first));
        Assert.Equal(At("2027-02-01T08:00:00Z"), RuleSchedule.Next(rule, At("2027-01-20T00:00:00Z"), first));
    }

    [Fact]
    public void Weekdays_leave_out_the_weekend()
    {
        var friday = At("2026-12-18T08:00:00Z");
        Assert.Equal(At("2026-12-21T08:00:00Z"), RuleSchedule.Next(Every(CardRepeat.Weekdays), friday, friday));
    }

    [Fact]
    public void The_31st_is_the_last_day_of_a_shorter_month()
    {
        var rule = Every(CardRepeat.Monthly, day: 31, zone: "UTC");
        var january = RuleSchedule.Next(rule, At("2027-01-31T08:00:00Z"), last: null);
        Assert.Equal(At("2027-01-31T09:00:00Z"), january);
        var february = RuleSchedule.Next(rule, january, january);
        Assert.Equal(At("2027-02-28T09:00:00Z"), february);
        Assert.Equal(At("2027-03-31T09:00:00Z"), RuleSchedule.Next(rule, february, february));
    }
}
