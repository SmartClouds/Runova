using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Traffic;

/// <summary>
/// How long a repeat attacker is blocked (T034). Offence N is one more than the unforgiven blocks of
/// the address that began within the lookback; it is blocked for step N, and past the last step the
/// last one repeats. A step of <see cref="ForGood"/> blocks for good. nginx and SSH auto-blocks
/// both use it; an SSH block lasts at most <see cref="SshBlocks.MaxBlockMinutes"/>.
/// </summary>
internal static class BlockLadder
{
    /// <summary>A step that blocks for good, as <see cref="AutoBlockSettings.Minutes"/> always had it.</summary>
    public const int ForGood = 0;

    public const int MaxSteps = 10;

    public const int MaxStepMinutes = TrafficManager.MaxBlockMinutes;

    public const int DefaultLookbackDays = 30;

    public const int MaxLookbackDays = 365;

    /// <summary>One hour, one day, seven days.</summary>
    public static readonly int[] DefaultSteps = [60, 1440, 10080];

    /// <summary>The ladder of the settings: their steps, or only <see cref="AutoBlockSettings.Minutes"/> when they have none.</summary>
    public static int[] StepsOf(AutoBlockSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        return settings.Steps is { Length: > 0 } steps ? steps : [settings.Minutes];
    }

    /// <summary>How many days back earlier blocks count, for settings that may not say.</summary>
    public static int LookbackOf(AutoBlockSettings settings)
    {
        ArgumentNullException.ThrowIfNull(settings);
        return settings.LookbackDays ?? DefaultLookbackDays;
    }

    /// <summary>Which offence this is: one more than the earlier blocks that began within the lookback.</summary>
    /// <param name="earlierStarts">When each earlier unforgiven block began, in Unix milliseconds.</param>
    public static int Offence(IEnumerable<long> earlierStarts, TimeProvider time, int lookbackDays)
    {
        ArgumentNullException.ThrowIfNull(earlierStarts);
        ArgumentNullException.ThrowIfNull(time);
        var since = Since(time, lookbackDays);
        return earlierStarts.Count(started => started > since) + 1;
    }

    /// <summary>The first moment a block still counts toward the next offence, exclusive.</summary>
    public static long Since(TimeProvider time, int lookbackDays)
    {
        ArgumentNullException.ThrowIfNull(time);
        return time.GetUtcNow().AddDays(-lookbackDays).ToUnixTimeMilliseconds();
    }

    /// <summary>The minutes offence <paramref name="offence"/> is blocked for, <see cref="ForGood"/> for good.</summary>
    public static int Minutes(int offence, IReadOnlyList<int> steps)
    {
        ArgumentNullException.ThrowIfNull(steps);
        ArgumentOutOfRangeException.ThrowIfLessThan(offence, 1);
        ArgumentOutOfRangeException.ThrowIfZero(steps.Count);
        return steps[Math.Min(offence, steps.Count) - 1];
    }

    /// <summary>When a block of <paramref name="minutes"/> that starts at <paramref name="now"/> ends; null for good.</summary>
    public static long? ExpiresAt(long now, int minutes) => minutes > 0 ? now + (minutes * 60_000L) : null;

    /// <summary>The step an SSH block takes: the same, but never for good nor past the SSH guard's longest block.</summary>
    public static int ForSsh(int minutes) => minutes is ForGood or > SshBlocks.MaxBlockMinutes ? SshBlocks.MaxBlockMinutes : minutes;

    /// <summary>What is wrong with a ladder, in the words the settings dialog shows. Empty when it is fine.</summary>
    public static List<string> Problems(IReadOnlyList<int> steps, int lookbackDays)
    {
        ArgumentNullException.ThrowIfNull(steps);
        var problems = new List<string>();
        if (steps.Count == 0)
        {
            problems.Add("Add at least one step.");
        }
        else if (steps.Count > MaxSteps)
        {
            problems.Add($"Use at most {MaxSteps} steps.");
        }

        if (steps.Any(step => step is < 0 or > MaxStepMinutes))
        {
            problems.Add($"Each step lasts 1 to {MaxStepMinutes} minutes (a year), or for good.");
        }

        if (steps.Take(steps.Count - 1).Contains(ForGood))
        {
            problems.Add("Only the last step can block for good.");
        }

        for (var i = 1; i < steps.Count; i++)
        {
            if (steps[i] != ForGood && steps[i - 1] != ForGood && steps[i] < steps[i - 1])
            {
                problems.Add("Each step must be at least as long as the one before.");
                break;
            }
        }

        if (lookbackDays is < 1 or > MaxLookbackDays)
        {
            problems.Add($"Count earlier blocks over 1 to {MaxLookbackDays} days.");
        }

        return problems;
    }
}
