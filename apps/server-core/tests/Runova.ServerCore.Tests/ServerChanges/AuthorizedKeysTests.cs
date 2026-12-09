using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>
/// authorized_keys as sshd reads it (sshd(8), AUTHORIZED_KEYS FILE FORMAT): options before the
/// type, quoted values that hold spaces, commas and escaped quotes, comments with anything in
/// them. A line sshd would not read is still listed, as unreadable, and never by its text.
/// </summary>
public sealed class AuthorizedKeysTests
{
    [Fact]
    public void A_plain_line_gives_type_fingerprint_and_comment()
    {
        var key = TestKeys.Ed25519(1);

        var line = Assert.Single(AuthorizedKeys.Parse(TestKeys.Line(key, comment: "maria@laptop")));

        Assert.Null(line.Problem);
        Assert.Equal(1, line.LineNumber);
        Assert.Equal("ED25519", line.Type);
        Assert.Equal(TestKeys.Fingerprint(key), line.Fingerprint);
        Assert.Equal("maria@laptop", line.Comment);
        Assert.Empty(line.Options);
    }

    [Theory]
    [InlineData("ssh-rsa", "RSA")]
    [InlineData("ecdsa-sha2-nistp256", "ECDSA")]
    [InlineData("sk-ssh-ed25519@openssh.com", "ED25519-SK")]
    public void Every_key_type_has_a_short_name(string type, string expected)
    {
        var key = type switch
        {
            "ssh-rsa" => TestKeys.Rsa(2),
            "ecdsa-sha2-nistp256" => TestKeys.Ecdsa(2),
            _ => TestKeys.SkEd25519(2),
        };

        var line = Assert.Single(AuthorizedKeys.Parse(TestKeys.Line(key, type)));

        Assert.Equal(expected, line.Type);
        Assert.Equal(TestKeys.Fingerprint(key), line.Fingerprint);
        Assert.Null(line.Comment);
    }

    [Fact]
    public void Options_before_the_type_are_named_and_the_key_still_found()
    {
        var key = TestKeys.Ed25519(3);
        var text = TestKeys.Line(
            key,
            comment: "backup",
            options: "from=\"10.0.0.1,10.0.0.2\",command=\"/usr/bin/rsync --server -e.LsfxC \\\"quoted, with comma\\\" .\",no-pty,restrict");

        var line = Assert.Single(AuthorizedKeys.Parse(text));

        Assert.Null(line.Problem);
        Assert.Equal(TestKeys.Fingerprint(key), line.Fingerprint);
        Assert.Equal(["from", "command", "no-pty", "restrict"], line.Options);
        Assert.Equal("backup", line.Comment);
    }

    [Fact]
    public void Options_with_spaces_inside_quotes_do_not_end_early()
    {
        var key = TestKeys.Ed25519(4);
        var text = TestKeys.Line(key, comment: "ci", options: "environment=\"A=one two\",command=\"echo ssh-ed25519 AAAA fake\"");

        var line = Assert.Single(AuthorizedKeys.Parse(text));

        Assert.Equal(TestKeys.Fingerprint(key), line.Fingerprint);
        Assert.Equal(["environment", "command"], line.Options);
    }

    [Theory]
    [InlineData("\"laptop\"", "\"laptop\"")]
    [InlineData("maria's 'work' key", "maria's 'work' key")]
    [InlineData("two  spaces\tand tab", "two  spaces\tand tab")]
    public void Comments_keep_their_quotes_and_spaces(string comment, string expected)
    {
        var key = TestKeys.Ed25519(5);

        var line = Assert.Single(AuthorizedKeys.Parse(TestKeys.Line(key, comment: comment)));

        Assert.Equal(expected, line.Comment);
    }

    [Fact]
    public void Blank_lines_and_comment_lines_are_skipped_and_numbers_kept()
    {
        var key = TestKeys.Ed25519(6);
        var text = $"# keys for root\n\n   \n{TestKeys.Line(key, comment: "x")}\r\n";

        var line = Assert.Single(AuthorizedKeys.Parse(text));

        Assert.Equal(4, line.LineNumber);
        Assert.Equal("x", line.Comment);
    }

    [Theory]
    [InlineData("ssh-ed25519")]
    [InlineData("ssh-ed25519 not-base64!!")]
    [InlineData("hello world")]
    [InlineData("command=\"unterminated ssh-ed25519 AAAA")]
    [InlineData("ssh-foo AAAAC3NzaC1lZDI1NTE5")]
    public void Lines_sshd_would_not_read_are_unreadable_with_no_fingerprint(string text)
    {
        var line = Assert.Single(AuthorizedKeys.Parse(text));

        Assert.NotNull(line.Problem);
        Assert.Null(line.Fingerprint);
        Assert.Null(line.Comment);
        Assert.Equal(64, line.LineHash.Length);
    }

    [Fact]
    public void A_blob_whose_inner_type_differs_from_the_line_is_unreadable()
    {
        var rsa = TestKeys.Rsa(7);

        var line = Assert.Single(AuthorizedKeys.Parse(TestKeys.Line(rsa, "ssh-ed25519")));

        Assert.NotNull(line.Problem);
    }

    [Fact]
    public void The_same_line_hashes_the_same_and_another_line_differently()
    {
        var a = TestKeys.Line(TestKeys.Ed25519(8), comment: "a");
        var b = TestKeys.Line(TestKeys.Ed25519(8), comment: "b");

        var lines = AuthorizedKeys.Parse($"{a}\n{a}\n{b}");

        Assert.Equal(lines[0].LineHash, lines[1].LineHash);
        Assert.NotEqual(lines[0].LineHash, lines[2].LineHash);
    }

    [Fact]
    public void Removing_one_line_keeps_every_other_byte()
    {
        var keep1 = TestKeys.Line(TestKeys.Ed25519(9), comment: "keep");
        var drop = TestKeys.Line(TestKeys.Ed25519(10), comment: "drop");
        var keep2 = "# a comment\r\n";
        var text = $"{keep1}\n{drop}\n{keep2}";

        var result = AuthorizedKeys.WithoutLine(text, lineNumber: 2);

        Assert.Equal($"{keep1}\n{keep2}", result);
    }

    [Fact]
    public void Removing_the_last_line_without_a_newline_works()
    {
        var keep = TestKeys.Line(TestKeys.Ed25519(11), comment: "keep");
        var drop = TestKeys.Line(TestKeys.Ed25519(12), comment: "drop");

        Assert.Equal($"{keep}\n", AuthorizedKeys.WithoutLine($"{keep}\n{drop}", lineNumber: 2));
    }
}
