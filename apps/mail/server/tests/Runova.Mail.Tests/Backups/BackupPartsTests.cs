using System.Security.Cryptography;
using Runova.Mail.Backups;

namespace Runova.Mail.Tests.Backups;

public sealed class BackupPartsTests
{
    [Fact]
    public void A_recovery_key_is_read_back_however_it_was_typed()
    {
        var bytes = RandomNumberGenerator.GetBytes(RecoveryKey.Size);
        var text = RecoveryKey.Format(bytes);

        Assert.Matches("^([A-HJ-NP-Z2-9]{6}-){8}[A-HJ-NP-Z2-9]{6}$", text);
        Assert.Equal(bytes, RecoveryKey.Parse(text));
        Assert.Equal(bytes, RecoveryKey.Parse($"  {text.Replace('-', ' ').ToLowerInvariant()}\r\n"));
        Assert.NotEqual(text, RecoveryKey.Format(RandomNumberGenerator.GetBytes(RecoveryKey.Size)));
    }

    /// <summary>A slip of the pen is said at once, and not after an hour of downloading.</summary>
    [Fact]
    public void A_mistake_in_a_recovery_key_is_noticed()
    {
        var text = RecoveryKey.Format(RandomNumberGenerator.GetBytes(RecoveryKey.Size));
        var letters = text.Replace("-", string.Empty, StringComparison.Ordinal);

        for (var i = 0; i < letters.Length; i++)
        {
            var wrong = letters[i] == 'A' ? 'B' : 'A';
            Assert.Null(RecoveryKey.Parse(letters[..i] + wrong + letters[(i + 1)..]));
        }

        for (var i = 0; i + 1 < letters.Length; i++)
        {
            if (letters[i] != letters[i + 1])
            {
                Assert.Null(RecoveryKey.Parse($"{letters[..i]}{letters[i + 1]}{letters[i]}{letters[(i + 2)..]}"));
            }
        }

        Assert.Null(RecoveryKey.Parse(letters[1..]));
        Assert.Null(RecoveryKey.Parse(letters + "A"));
        Assert.Null(RecoveryKey.Parse(letters[..^1] + "0"));
        Assert.Null(RecoveryKey.Parse(null));
    }

    [Fact]
    public void The_newest_of_each_day_week_and_month_is_kept()
    {
        var now = new DateTimeOffset(2026, 12, 13, 2, 0, 0, TimeSpan.Zero);
        // Every night for two years, and twice last night.
        var all = Enumerable.Range(0, 730).Select(day => now.AddDays(-day)).Append(now.AddHours(-2)).ToList();

        var kept = Retention.Kept(all, now, days: 7, weeks: 4, months: 6).OrderDescending().ToList();

        Assert.Equal(Enumerable.Range(0, 7).Select(day => now.AddDays(-day)), kept.Take(7));
        Assert.InRange(kept.Count, 12, 17);
        Assert.Equal([7, 8, 9, 10, 11, 12], kept.Where(at => at.Year == 2026).Select(at => at.Month).Distinct().Order());
        Assert.All(kept, at => Assert.True(now - at < TimeSpan.FromDays(Retention.LongestDays)));
        Assert.DoesNotContain(now.AddHours(-2), kept);
    }

    /// <summary>A server that was off for a year still has the last one it made.</summary>
    [Fact]
    public void The_newest_one_is_always_kept()
    {
        var now = new DateTimeOffset(2026, 12, 13, 2, 0, 0, TimeSpan.Zero);

        Assert.Equal([now.AddYears(-2)], Retention.Kept([now.AddYears(-2), now.AddYears(-3)], now, 7, 4, 6));
        Assert.Empty(Retention.Kept([], now, 7, 4, 6));
    }

    /// <summary>A backup that ends drops old snapshots while the page may be listing them.</summary>
    [Fact]
    public void A_snapshot_that_goes_while_it_is_listed_is_left_out()
    {
        var path = Path.Combine(Path.GetTempPath(), $"runova-mail-size-{Guid.NewGuid():N}.rmb");
        File.WriteAllBytes(path, [1, 2, 3]);
        var kept = new FileInfo(path);
        var gone = new FileInfo(path);

        Assert.Equal(3, Snapshots.SizeOf(kept));
        File.Delete(path);

        Assert.Null(Snapshots.SizeOf(gone));
    }

    [Theory]
    [InlineData("runova-mail-20261213-090000.rmb", true)]
    [InlineData("runova-mail-20261313-090000.rmb", false)]
    [InlineData("../runova-mail-20261213-090000.rmb", false)]
    [InlineData("runova-mail-20261213-090000.rmb.tmp", false)]
    [InlineData("mail.db", false)]
    [InlineData("", false)]
    public void A_name_says_when_it_was_made_or_is_none(string name, bool isOne)
    {
        Assert.Equal(isOne, BackupName.TimeOf(name) is not null);
        if (isOne)
        {
            Assert.Equal(name, BackupName.At(BackupName.TimeOf(name)!.Value));
        }
    }
}
