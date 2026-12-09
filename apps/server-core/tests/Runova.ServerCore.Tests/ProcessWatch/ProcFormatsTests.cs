using System.Text;
using Runova.ServerCore.ProcessWatch;

namespace Runova.ServerCore.Tests.ProcessWatch;

/// <summary>The /proc formats the process watch reads (T038, D020), with the odd cases the kernel really writes.</summary>
public sealed class ProcFormatsTests
{
    [Fact]
    public void Stat_gives_the_name_parent_cpu_and_start_even_with_spaces_and_parentheses_in_the_name()
    {
        // comm "evil) S 1 (x" is what a process can name itself; the fields start after the last ')'.
        var stat = "4242 (evil) S 1 (x) S 77 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 1 0 98765 1000 10 0";

        var parsed = ProcFormats.ParseStat(stat);

        Assert.NotNull(parsed);
        Assert.Equal(("evil) S 1 (x", 77, 300L, 98765L), (parsed.Value.Comm, parsed.Value.Parent, parsed.Value.CpuTicks, parsed.Value.StartTicks));
    }

    [Theory]
    [InlineData("")]
    [InlineData("4242 (x")]
    [InlineData("4242 (x) S 1")]
    public void A_short_or_broken_stat_is_null(string stat)
    {
        Assert.Null(ProcFormats.ParseStat(stat));
    }

    [Fact]
    public void Status_gives_the_real_uid()
    {
        var status = "Name:\tphp-fpm\nUmask:\t0022\nState:\tS (sleeping)\nUid:\t33\t33\t33\t33\nGid:\t33\t33\t33\t33\n";

        Assert.Equal(33, ProcFormats.ParseUid(status));
        Assert.Null(ProcFormats.ParseUid("Name:\tx\n"));
    }

    [Fact]
    public void Cmdline_splits_on_nul_and_keeps_every_byte_of_hostile_text_as_data()
    {
        var hostile = new[] { "sh", "-c", "echo '$(rm -rf /)' `id` \"; DROP TABLE x; --\"\nline two", "", "<img src=x onerror=alert(1)>" };
        var bytes = Encoding.UTF8.GetBytes(string.Join('\0', hostile) + "\0");

        var (argv, truncated) = ProcFormats.ParseCmdline(bytes);

        Assert.Equal(hostile, argv);
        Assert.False(truncated);
    }

    [Fact]
    public void Cmdline_with_invalid_utf8_becomes_replacement_characters_not_an_error()
    {
        var bytes = new byte[] { (byte)'x', 0xff, 0xfe, 0, (byte)'y', 0 };

        var (argv, _) = ProcFormats.ParseCmdline(bytes);

        Assert.Equal(["x��", "y"], argv);
    }

    [Fact]
    public void A_process_that_rewrote_its_title_into_one_argument_with_spaces_stays_one_argument()
    {
        var (argv, _) = ProcFormats.ParseCmdline(Encoding.UTF8.GetBytes("php-fpm: pool www\0\0\0"));

        Assert.Equal(["php-fpm: pool www"], argv);
    }

    [Fact]
    public void Cmdline_is_cut_at_four_kilobytes_an_argument_and_sixteen_a_process()
    {
        var big = new string('a', 10_000);
        var bytes = Encoding.UTF8.GetBytes(string.Join('\0', Enumerable.Repeat(big, 6)));

        var (argv, truncated) = ProcFormats.ParseCmdline(bytes);

        Assert.True(truncated);
        Assert.All(argv, arg => Assert.True(arg.Length <= ProcFormats.MaxArgument));
        Assert.True(argv.Sum(arg => arg.Length) <= ProcFormats.MaxArgv);
    }

    [Theory]
    [InlineData("/usr/sbin/php-fpm", "/usr/sbin/php-fpm", false)]
    [InlineData("/tmp/x (deleted)", "/tmp/x", true)]
    [InlineData("/memfd:a (deleted)", "/memfd:a", true)]
    public void The_exe_link_says_whether_the_file_was_deleted(string link, string path, bool deleted)
    {
        Assert.Equal((path, deleted), ProcFormats.ParseExe(link));
    }

    [Fact]
    public void Passwd_names_users_by_uid()
    {
        var passwd = "root:x:0:0:root:/root:/bin/bash\nwww-data:x:33:33:www-data:/var/www:/usr/sbin/nologin\nbroken\n";

        var users = ProcFormats.ParsePasswd(passwd);

        Assert.Equal("root", users[0]);
        Assert.Equal("www-data", users[33]);
        Assert.Equal(2, users.Count);
    }

    [Fact]
    public void Start_ticks_become_a_time_from_the_boot_time()
    {
        // Booted at 1,800,000,000,000 ms; started 123.45 s later.
        Assert.Equal(1_800_000_123_450, ProcFormats.StartedAtUnixMs(1_800_000_000_000, 12_345));
    }
}
