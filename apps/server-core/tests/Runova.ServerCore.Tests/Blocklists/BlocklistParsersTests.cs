using Runova.ServerCore.Blocklists;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>
/// T039: the parsers read each source's real format (Fixtures/blocklists, cut down from the files
/// the providers served on 2026-12-09, AbuseIPDB's written from its documented plaintext answer)
/// and treat anything else as junk. A list that is mostly junk, or holds nothing usable, fails as a
/// whole, so a provider that changes its format keeps the last good list instead of an empty one.
/// </summary>
public sealed class BlocklistParsersTests
{
    private static BlocklistParse Plain(string text) => BlocklistParsers.Parse(BlocklistFormat.PlainList, text);

    private static BlocklistParse Spamhaus(string text) => BlocklistParsers.Parse(BlocklistFormat.SpamhausJson, text);

    private static string Many(int count, Func<int, string> line) => string.Join('\n', Enumerable.Range(0, count).Select(line));

    [Fact]
    public void Spamhaus_drop_v4_reads_every_cidr_and_skips_the_metadata_line()
    {
        var parse = Spamhaus(Fixtures.Read("blocklists/spamhaus-drop_v4.json"));

        Assert.Null(parse.Problem);
        Assert.Equal(12, parse.Entries.Count);
        Assert.Equal("1.10.16.0/20", parse.Entries[0]);
        Assert.Equal(0, parse.Junk);
    }

    [Fact]
    public void Spamhaus_drop_v6_reads_ipv6_networks_in_their_canonical_form()
    {
        var parse = Spamhaus(Fixtures.Read("blocklists/spamhaus-drop_v6.json"));

        Assert.Null(parse.Problem);
        Assert.Equal(6, parse.Entries.Count);
        Assert.Equal("2001:678:254::/48", parse.Entries[0]);
    }

    [Fact]
    public void FireHOL_level1_skips_its_comment_header_and_keeps_single_addresses()
    {
        var parse = Plain(Fixtures.Read("blocklists/firehol_level1.netset"));

        Assert.Null(parse.Problem);
        Assert.Equal(37, parse.Entries.Count);
        Assert.Contains("50.16.16.211", parse.Entries);
        Assert.Contains("0.0.0.0/8", parse.Entries);
        Assert.Contains("224.0.0.0/3", parse.Entries);
        Assert.Equal(0, parse.Junk);
    }

    [Fact]
    public void AbuseIPDB_plaintext_reads_both_families()
    {
        var parse = Plain(Fixtures.Read("blocklists/abuseipdb-blacklist.txt"));

        Assert.Null(parse.Problem);
        Assert.Equal(["185.220.101.4", "45.148.10.81", "2a06:4880::1", "80.94.95.115", "218.92.0.112", "2001:470:1:1::5"], parse.Entries);
    }

    [Fact]
    public void A_byte_order_mark_and_windows_line_ends_are_read_through()
    {
        var parse = Plain("﻿# list\r\n45.148.10.81\r\n80.94.95.0/24\r\n");

        Assert.Equal(["45.148.10.81", "80.94.95.0/24"], parse.Entries);
        Assert.Equal(0, parse.Junk);
    }

    [Fact]
    public void Comments_with_hash_or_semicolon_and_text_after_an_entry_are_left_out()
    {
        var parse = Plain("; Spamhaus style\n# FireHOL style\n45.148.10.0/24 ; SBL1234\n80.94.95.115 # seen scanning\n\n   \n");

        Assert.Equal(["45.148.10.0/24", "80.94.95.115"], parse.Entries);
        Assert.Equal(0, parse.Junk);
    }

    [Theory]
    [InlineData("not an address")]
    [InlineData("045.148.10.81")]
    [InlineData("45.148.10")]
    [InlineData("0x2d940a51")]
    [InlineData("45.148.10.81/33")]
    [InlineData("45.148.10.0/024")]
    [InlineData("45.148.10.81/24")]
    [InlineData("fe80::1%eth0")]
    [InlineData("[2a06:4880::1]")]
    [InlineData("::ffff:45.148.10.81")]
    [InlineData("::ffff:2d94:a51")]
    [InlineData("2a06:4880::1/129")]
    [InlineData("45.148.10.81 80.94.95.115")]
    [InlineData("<html><body>Rate limited</body></html>")]
    [InlineData("45.148.10.81;DROP TABLE x")]
    public void A_junk_line_is_counted_and_never_becomes_an_entry(string junk)
    {
        var parse = Plain(Many(20, i => $"80.94.{i}.0/24") + "\n" + junk + "\n");

        Assert.Equal(20, parse.Entries.Count);
        Assert.Equal(1, parse.Junk);
        Assert.DoesNotContain(parse.Entries, entry => entry.Contains('%', StringComparison.Ordinal) || entry.Contains(' ', StringComparison.Ordinal) || entry.Contains("ffff", StringComparison.Ordinal));
    }

    [Fact]
    public void A_huge_line_is_junk_without_being_parsed()
    {
        var huge = "45.148.10.81" + new string(' ', 10_000) + "x";

        var parse = Plain(Many(20, i => $"80.94.{i}.0/24") + "\n" + huge + "\n" + new string('9', 100_000));

        Assert.Equal(20, parse.Entries.Count);
        Assert.Equal(2, parse.Junk);
    }

    [Fact]
    public void Networks_too_wide_to_block_are_read_as_written_for_the_filter_to_drop()
    {
        var parse = Plain("0.0.0.0/0\n224.0.0.0/3\n::/0\n2000::/3\n45.148.10.0/24\n");

        Assert.Equal(["0.0.0.0/0", "224.0.0.0/3", "::/0", "2000::/3", "45.148.10.0/24"], parse.Entries);
    }

    [Fact]
    public void IPv6_spellings_are_made_canonical_and_kept_once()
    {
        var parse = Plain("2A06:4880:0:0:0:0:0:1\n2a06:4880::1\n2a06:4880:0000::0001\n2001:470:1:1::/64\n");

        Assert.Equal(["2a06:4880::1", "2001:470:1:1::/64"], parse.Entries);
    }

    [Fact]
    public void The_same_entry_twice_is_kept_once()
    {
        var parse = Plain("45.148.10.81\n45.148.10.81\n");

        Assert.Equal(["45.148.10.81"], parse.Entries);
    }

    [Fact]
    public void An_empty_list_fails_rather_than_emptying_the_blocks()
    {
        Assert.NotNull(Plain(string.Empty).Problem);
        Assert.NotNull(Plain("# only comments\n# here\n").Problem);
        Assert.NotNull(Spamhaus("{\"type\":\"metadata\",\"records\":0}\n").Problem);
    }

    [Fact]
    public void A_web_page_served_instead_of_the_list_fails()
    {
        var parse = Plain("<!DOCTYPE html>\n<html>\n<head><title>Just a moment...</title></head>\n<body>Checking your browser</body>\n</html>\n");

        Assert.Empty(parse.Entries);
        Assert.Contains("format", parse.Problem, StringComparison.Ordinal);
    }

    [Fact]
    public void A_list_with_more_than_one_line_in_ten_junk_fails_as_a_changed_format()
    {
        var parse = Plain(Many(18, i => $"80.94.{i}.0/24") + "\n" + Many(3, i => $"junk {i}"));

        Assert.Contains("format", parse.Problem, StringComparison.Ordinal);
    }

    [Fact]
    public void Spamhaus_lines_that_are_not_json_objects_with_a_cidr_are_junk()
    {
        var text = Many(20, i => $"{{\"cidr\":\"80.94.{i}.0/24\",\"sblid\":\"SBL{i}\",\"rir\":\"ripencc\"}}")
            + "\n80.94.200.0/24\n{\"cidr\":42}\n{\"cidr\":\"80.94.201.7/24\"}\n[\"80.94.202.0/24\"]\n{\"cidr\":\"80.94.203.0/24\"\n{\"sblid\":\"SBL9\"}\n";

        var parse = Spamhaus(text);

        Assert.Equal(20, parse.Entries.Count);
        Assert.Equal(6, parse.Junk);
        Assert.NotNull(parse.Problem);
    }

    [Fact]
    public void Spamhaus_in_its_old_text_format_fails_so_the_last_good_list_stays()
    {
        var parse = Spamhaus("; Spamhaus DROP List 2026/12/09\n1.10.16.0/20 ; SBL256894\n1.19.0.0/16 ; SBL434604\n");

        Assert.Empty(parse.Entries);
        Assert.NotNull(parse.Problem);
    }

    [Fact]
    public void Deeply_nested_json_is_junk_and_does_not_throw()
    {
        var deep = new string('[', 5_000) + new string(']', 5_000);

        var parse = Spamhaus(Many(20, i => $"{{\"cidr\":\"80.94.{i}.0/24\"}}") + "\n" + deep[..200]);

        Assert.Equal(20, parse.Entries.Count);
        Assert.Equal(1, parse.Junk);
    }

    [Fact]
    public void A_list_over_the_entry_cap_fails()
    {
        var text = Many(BlocklistParsers.MaxEntries + 1, i => $"{(i >> 16) + 1}.{(i >> 8) & 0xFF}.{i & 0xFF}.1");

        var parse = Plain(text);

        Assert.Contains(BlocklistParsers.MaxEntries.ToString("N0", System.Globalization.CultureInfo.InvariantCulture), parse.Problem, StringComparison.Ordinal);
    }
}
