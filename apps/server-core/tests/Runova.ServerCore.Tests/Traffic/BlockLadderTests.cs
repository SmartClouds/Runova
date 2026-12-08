using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T034: the ladder that makes a repeat attacker's block longer. Offence N is one more than the
/// unforgiven blocks that began inside the lookback; its length is step N, the last step repeating,
/// and a 0 step blocks for good.
/// </summary>
public sealed class BlockLadderTests
{
    private static readonly int[] _steps = [60, 1440, 10080];

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_794_996_000_000));

    private long DaysAgo(double days) => _clock.GetUtcNow().AddDays(-days).ToUnixTimeMilliseconds();

    [Fact]
    public void A_first_offence_takes_the_first_step()
    {
        var offence = BlockLadder.Offence([], _clock, lookbackDays: 30);

        Assert.Equal(1, offence);
        Assert.Equal(60, BlockLadder.Minutes(offence, _steps));
    }

    [Fact]
    public void A_block_just_inside_the_lookback_counts()
    {
        var justInside = _clock.GetUtcNow().AddDays(-30).ToUnixTimeMilliseconds() + 1;

        var offence = BlockLadder.Offence([justInside], _clock, lookbackDays: 30);

        Assert.Equal(2, offence);
        Assert.Equal(1440, BlockLadder.Minutes(offence, _steps));
    }

    [Fact]
    public void A_block_just_outside_the_lookback_is_forgotten()
    {
        var justOutside = DaysAgo(30);

        Assert.Equal(1, BlockLadder.Offence([justOutside, DaysAgo(45)], _clock, lookbackDays: 30));
    }

    [Fact]
    public void Time_passing_moves_a_block_out_of_the_lookback()
    {
        long[] earlier = [DaysAgo(29)];
        Assert.Equal(2, BlockLadder.Offence(earlier, _clock, lookbackDays: 30));

        _clock.Advance(TimeSpan.FromDays(1));

        Assert.Equal(1, BlockLadder.Offence(earlier, _clock, lookbackDays: 30));
    }

    [Theory]
    [InlineData(3, 10080)]
    [InlineData(4, 10080)]
    [InlineData(50, 10080)]
    public void Past_the_last_step_the_last_step_repeats(int offence, int minutes)
    {
        Assert.Equal(minutes, BlockLadder.Minutes(offence, _steps));
    }

    [Fact]
    public void A_permanent_last_step_blocks_for_good_from_then_on()
    {
        int[] steps = [60, 1440, BlockLadder.ForGood];

        Assert.Equal(1440, BlockLadder.Minutes(2, steps));
        Assert.Equal(BlockLadder.ForGood, BlockLadder.Minutes(3, steps));
        Assert.Equal(BlockLadder.ForGood, BlockLadder.Minutes(7, steps));
        Assert.Null(BlockLadder.ExpiresAt(1000, BlockLadder.Minutes(3, steps)));
        Assert.Equal(1000 + (1440 * 60_000L), BlockLadder.ExpiresAt(1000, BlockLadder.Minutes(2, steps)));
    }

    [Fact]
    public void Five_earlier_blocks_in_the_lookback_make_a_sixth_offence()
    {
        long[] earlier = [DaysAgo(1), DaysAgo(2), DaysAgo(3), DaysAgo(4), DaysAgo(5)];

        Assert.Equal(6, BlockLadder.Offence(earlier, _clock, lookbackDays: 30));
    }

    [Fact]
    public void Settings_without_steps_have_one_step_of_their_minutes()
    {
        Assert.Equal([30], BlockLadder.StepsOf(new AutoBlockSettings(true, [AttackKind.Scan], 30, 1000)));
        Assert.Equal([0], BlockLadder.StepsOf(new AutoBlockSettings(true, [AttackKind.Scan], 0, 1000, [])));
        Assert.Equal(_steps, BlockLadder.StepsOf(new AutoBlockSettings(true, [AttackKind.Scan], 60, 1000, _steps)));
    }

    [Theory]
    [InlineData(BlockLadder.ForGood, SshBlocks.MaxBlockMinutes)]
    [InlineData(SshBlocks.MaxBlockMinutes + 1, SshBlocks.MaxBlockMinutes)]
    [InlineData(525_600, SshBlocks.MaxBlockMinutes)]
    [InlineData(10080, 10080)]
    [InlineData(1, 1)]
    public void An_ssh_block_takes_the_step_but_at_most_thirty_days(int step, int minutes)
    {
        Assert.Equal(minutes, BlockLadder.ForSsh(step));
    }

    [Fact]
    public void A_good_ladder_has_no_problems()
    {
        Assert.Empty(BlockLadder.Problems([60, 1440, 10080, 0], 30));
        Assert.Empty(BlockLadder.Problems([0], 1));
        Assert.Empty(BlockLadder.Problems([60, 60], 365));
    }

    [Theory]
    [InlineData(new int[0], 30, "at least one step")]
    [InlineData(new[] { 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 }, 30, "at most 10 steps")]
    [InlineData(new[] { 0, 60 }, 30, "Only the last step")]
    [InlineData(new[] { 1440, 60 }, 30, "at least as long as the one before")]
    [InlineData(new[] { -5 }, 30, "1 to 525600 minutes")]
    [InlineData(new[] { 525_601 }, 30, "1 to 525600 minutes")]
    [InlineData(new[] { 60 }, 0, "1 to 365 days")]
    [InlineData(new[] { 60 }, 366, "1 to 365 days")]
    public void A_bad_ladder_says_what_is_wrong(int[] steps, int lookbackDays, string words)
    {
        Assert.Contains(BlockLadder.Problems(steps, lookbackDays), problem => problem.Contains(words, StringComparison.Ordinal));
    }
}
