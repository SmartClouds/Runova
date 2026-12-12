using Runova.Website.Core.Boards;

namespace Runova.Website.Tests.Boards;

public class CardRepeatTests
{
    private static DateTimeOffset At(string text) => DateTimeOffset.Parse(text, System.Globalization.CultureInfo.InvariantCulture);

    [Theory]
    [InlineData("day", 1, "2026-12-14T09:00Z", "2026-12-14T08:00Z", "2026-12-15T09:00Z")]
    [InlineData("day", 3, "2026-12-14T09:00Z", "2026-12-14T08:00Z", "2026-12-17T09:00Z")]
    [InlineData("weekday", 1, "2026-12-18T09:00Z", "2026-12-18T08:00Z", "2026-12-21T09:00Z")]
    [InlineData("week", 2, "2026-12-14T09:00Z", "2026-12-14T08:00Z", "2026-12-28T09:00Z")]
    [InlineData("month", 1, "2026-12-14T09:00Z", "2026-12-14T08:00Z", "2027-01-14T09:00Z")]
    [InlineData("year", 1, "2028-02-29T09:00Z", "2028-02-29T08:00Z", "2029-02-28T09:00Z")]
    public void The_next_one_is_a_step_after_this_one(string unit, int every, string due, string now, string next) =>
        Assert.Equal(At(next), new CardRepeat(unit, every, At(due).Day, 0).Next(At(due), At(now)));

    [Fact]
    public void A_card_done_late_goes_to_the_next_time_still_to_come()
    {
        Assert.Equal(At("2026-12-20T09:00Z"), new CardRepeat("day", 1, 14, 0).Next(At("2026-12-14T09:00Z"), At("2026-12-19T12:00Z")));
        Assert.Equal(At("2027-01-04T09:00Z"), new CardRepeat("week", 1, 14, 0).Next(At("2026-12-14T09:00Z"), At("2026-12-29T12:00Z")));
    }

    [Fact]
    public void The_thirty_first_comes_back_after_a_short_month()
    {
        var monthly = new CardRepeat("month", 1, 31, 0);

        var february = monthly.Next(At("2027-01-31T09:00Z"), At("2027-01-31T09:00Z"));

        Assert.Equal(At("2027-02-28T09:00Z"), february);
        Assert.Equal(At("2027-03-31T09:00Z"), monthly.Next(february, february));
    }

    [Fact]
    public void A_weekday_is_one_where_the_person_is()
    {
        // Half past midnight on a Monday in Tehran is still Sunday in UTC.
        var next = new CardRepeat("weekday", 1, 14, 210).Next(At("2026-12-18T00:30+03:30"), At("2026-12-17T12:00Z"));

        Assert.Equal(At("2026-12-21T00:30+03:30"), next);
    }

    [Theory]
    [InlineData("hour", 1, false)]
    [InlineData("day", 0, false)]
    [InlineData("day", 100, false)]
    [InlineData("month", 12, true)]
    public void Only_known_steps_are_valid(string unit, int every, bool valid) => Assert.Equal(valid, CardRepeat.IsValid(unit, every));
}
