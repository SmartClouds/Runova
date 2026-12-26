using System.Net;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// sshd's messages about one connection, turned into typed events. Every form takes its address
/// from where sshd writes the real one, so a user name made to look like an address and port
/// never frames somebody else.
/// </summary>
public sealed class SshEventLinesTests
{
    [Theory]
    [InlineData("Failed password for root from 203.0.113.7 port 51234 ssh2", "FailedPassword", "root", false, "password")]
    [InlineData("Failed password for invalid user admin from 203.0.113.7 port 51234 ssh2", "FailedPassword", "admin", true, "password")]
    [InlineData("Failed keyboard-interactive/pam for root from 203.0.113.7 port 51234 ssh2", "FailedPassword", "root", false, "keyboard-interactive/pam")]
    [InlineData("Failed keyboard-interactive/pam for invalid user oracle from 203.0.113.7 port 51234 ssh2", "FailedPassword", "oracle", true, "keyboard-interactive/pam")]
    [InlineData("Failed publickey for root from 203.0.113.7 port 51234 ssh2: RSA SHA256:4kpXp0zM6oG2yYb0", "FailedKey", "root", false, "publickey")]
    [InlineData("Failed none for invalid user test from 203.0.113.7 port 51234 ssh2", "FailedOther", "test", true, "none")]
    [InlineData("Accepted password for deployer from 203.0.113.7 port 51234 ssh2", "Accepted", "deployer", false, "password")]
    [InlineData("Accepted publickey for root from 203.0.113.7 port 51234 ssh2: ED25519 SHA256:EXcCnv3tgoJ+7A86ecAvusMNynsDDZfq4OLesIUu4aA", "Accepted", "root", false, "publickey")]
    [InlineData("Invalid user admin from 203.0.113.7 port 51234", "InvalidUser", "admin", true, null)]
    [InlineData("Connection closed by 203.0.113.7 port 51234 [preauth]", "ClosedPreauth", null, false, null)]
    [InlineData("Connection closed by authenticating user root 203.0.113.7 port 51234 [preauth]", "ClosedPreauth", "root", false, null)]
    [InlineData("Connection closed by invalid user admin 203.0.113.7 port 51234 [preauth]", "ClosedPreauth", "admin", true, null)]
    [InlineData("Connection reset by 203.0.113.7 port 51234 [preauth]", "ResetPreauth", null, false, null)]
    [InlineData("Connection reset by invalid user admin 203.0.113.7 port 51234 [preauth]", "ResetPreauth", "admin", true, null)]
    [InlineData("Disconnected from authenticating user root 203.0.113.7 port 51234 [preauth]", "DisconnectPreauth", "root", false, null)]
    [InlineData("Disconnected from invalid user admin 203.0.113.7 port 51234 [preauth]", "DisconnectPreauth", "admin", true, null)]
    [InlineData("Disconnected from 203.0.113.7 port 51234 [preauth]", "DisconnectPreauth", null, false, null)]
    [InlineData("Received disconnect from 203.0.113.7 port 51234:11: Bye Bye [preauth]", "DisconnectPreauth", null, false, null)]
    [InlineData("maximum authentication attempts exceeded for root from 203.0.113.7 port 51234 ssh2 [preauth]", "TooManyFailures", "root", false, null)]
    [InlineData("error: maximum authentication attempts exceeded for invalid user admin from 203.0.113.7 port 51234 ssh2 [preauth]", "TooManyFailures", "admin", true, null)]
    [InlineData("Disconnecting authenticating user root 203.0.113.7 port 51234: Too many authentication failures [preauth]", "TooManyFailures", "root", false, null)]
    [InlineData("Disconnecting invalid user admin 203.0.113.7 port 51234: Too many authentication failures [preauth]", "TooManyFailures", "admin", true, null)]
    public void Every_form_names_its_kind_user_and_connection(string line, string kind, string? user, bool invalid, string? method)
    {
        var found = SshEventLines.Parse(line, atUnixMs: 42);

        Assert.NotNull(found);
        Assert.Equal(Enum.Parse<SshEventKind>(kind), found.Kind);
        Assert.Equal(IPAddress.Parse("203.0.113.7"), found.Address);
        Assert.Equal(51234, found.Port);
        Assert.Equal(user, found.User);
        Assert.Equal(invalid, found.InvalidUser);
        Assert.Equal(method, found.Method);
        Assert.Equal(42, found.AtUnixMs);
    }

    [Theory]
    [InlineData("Failed password for invalid user admin from 2001:db8::7 port 40022 ssh2", "2001:db8::7")]
    [InlineData("Invalid user admin from 2001:db8:0:0:0:0:0:7 port 40022", "2001:db8::7")]
    [InlineData("Connection closed by invalid user admin 2001:db8::7 port 40022 [preauth]", "2001:db8::7")]
    [InlineData("Received disconnect from 2001:db8::7 port 40022:11: Bye Bye [preauth]", "2001:db8::7")]
    [InlineData("Failed password for root from ::ffff:203.0.113.7 port 40022 ssh2", "203.0.113.7")]
    public void IPv6_and_mapped_addresses_are_read(string line, string address) =>
        Assert.Equal(IPAddress.Parse(address), SshEventLines.Parse(line, 1)?.Address);

    [Theory]
    [InlineData("Failed password for invalid user admin from 6.6.6.6 port 22 from 203.0.113.7 port 51234 ssh2", "admin from 6.6.6.6 port 22")]
    [InlineData("Failed password for invalid user admin from 6.6.6.6 port 22 ssh2 from 203.0.113.7 port 51234 ssh2", "admin from 6.6.6.6 port 22 ssh2")]
    [InlineData("Failed password for invalid user a from 6.6.6.6 port 22 ssh2:  from 203.0.113.7 port 51234 ssh2", "a from 6.6.6.6 port 22 ssh2: ")]
    [InlineData("Invalid user admin from 6.6.6.6 port 22 from 203.0.113.7 port 51234", "admin from 6.6.6.6 port 22")]
    [InlineData("Connection closed by invalid user x 6.6.6.6 port 22 [preauth] 203.0.113.7 port 51234 [preauth]", "x 6.6.6.6 port 22 [preauth]")]
    [InlineData("Connection reset by invalid user from 6.6.6.6 port 22 203.0.113.7 port 51234 [preauth]", "from 6.6.6.6 port 22")]
    [InlineData("Disconnected from invalid user 6.6.6.6 port 22 203.0.113.7 port 51234 [preauth]", "6.6.6.6 port 22")]
    [InlineData("maximum authentication attempts exceeded for invalid user a from 6.6.6.6 port 22 ssh2 from 203.0.113.7 port 51234 ssh2 [preauth]", "a from 6.6.6.6 port 22 ssh2")]
    [InlineData("Disconnecting invalid user x 6.6.6.6 port 22: Too many authentication failures 203.0.113.7 port 51234: Too many authentication failures [preauth]", "x 6.6.6.6 port 22: Too many authentication failures")]
    public void A_user_name_that_looks_like_an_address_never_frames_it(string line, string user)
    {
        var found = SshEventLines.Parse(line, 1);

        Assert.NotNull(found);
        Assert.Equal(IPAddress.Parse("203.0.113.7"), found.Address);
        Assert.Equal(51234, found.Port);
        Assert.Equal(user, found.User);
    }

    [Theory]
    [InlineData("Accepted publickey for root from 203.0.113.7 port 51234 ssh2: ED25519 SHA256:EXcCnv3tgoJ+7A86ecAvusMNynsDDZfq4OLesIUu4aA", "ED25519 SHA256:EXcCnv3tgoJ+7A86ecAvusMNynsDDZfq4OLesIUu4aA")]
    [InlineData("Accepted publickey for deploy from 203.0.113.7 port 51234 ssh2: RSA SHA256:4kpXp0zM6oG2yYb0/x", "RSA SHA256:4kpXp0zM6oG2yYb0/x")]
    [InlineData("Accepted publickey for ci from 203.0.113.7 port 51234 ssh2: ECDSA-SK SHA256:abc/def+ghi", "ECDSA-SK SHA256:abc/def+ghi")]
    [InlineData("Accepted publickey for root from 203.0.113.7 port 51234 ssh2: ED25519-CERT SHA256:Zm9vYmFy ID alice@laptop (serial 7) CA ED25519 SHA256:Y2E", "ED25519-CERT SHA256:Zm9vYmFy")]
    [InlineData("Accepted publickey for old from 203.0.113.7 port 51234 ssh2: RSA 2b:3c:4d:5e:6f:70:81:92:a3:b4:c5:d6:e7:f8:09:1a", "RSA 2b:3c:4d:5e:6f:70:81:92:a3:b4:c5:d6:e7:f8:09:1a")]
    [InlineData("Accepted publickey for root from 203.0.113.7 port 51234 ssh2", null)]
    [InlineData("Accepted publickey for root from 203.0.113.7 port 51234 ssh2: something sshd may add", null)]
    [InlineData("Accepted password for root from 203.0.113.7 port 51234 ssh2", null)]
    [InlineData("Accepted keyboard-interactive/pam for root from 203.0.113.7 port 51234 ssh2", null)]
    [InlineData("Failed publickey for root from 203.0.113.7 port 51234 ssh2: RSA SHA256:4kpXp0zM6oG2yYb0", null)]
    public void A_sign_in_names_its_key_when_sshd_logs_one(string line, string? key)
    {
        var found = SshEventLines.Parse(line, 1);

        Assert.NotNull(found);
        Assert.Equal(IPAddress.Parse("203.0.113.7"), found.Address);
        Assert.Equal(key, found.Key);
    }

    [Fact]
    public void A_user_name_cannot_pass_itself_off_as_the_key()
    {
        var found = SshEventLines.Parse("Accepted password for x from 6.6.6.6 port 22 ssh2: RSA SHA256:fake from 203.0.113.7 port 51234 ssh2", 1);

        Assert.Equal(IPAddress.Parse("203.0.113.7"), found?.Address);
        Assert.Equal("x from 6.6.6.6 port 22 ssh2: RSA SHA256:fake", found?.User);
        Assert.Null(found?.Key);
    }

    [Theory]
    [InlineData("Accepted publickey for root from 2001:db8::7 port 40022 ssh2: ED25519 SHA256:abc", "2001:db8::7")]
    [InlineData("Accepted password for root from ::ffff:203.0.113.7 port 40022 ssh2", "203.0.113.7")]
    public void A_sign_in_over_IPv6_or_a_mapped_address_is_read(string line, string address)
    {
        var found = SshEventLines.Parse(line, 1);

        Assert.Equal(SshEventKind.Accepted, found?.Kind);
        Assert.Equal(IPAddress.Parse(address), found?.Address);
    }

    [Fact]
    public void A_disconnect_reason_cannot_move_the_address()
    {
        var found = SshEventLines.Parse("Received disconnect from 203.0.113.7 port 51234:11: from 6.6.6.6 port 22 [preauth]", 1);

        Assert.Equal(IPAddress.Parse("203.0.113.7"), found?.Address);
        Assert.Equal(51234, found?.Port);
    }

    [Fact]
    public void An_empty_user_name_is_kept_as_empty()
    {
        var found = SshEventLines.Parse("Invalid user  from 203.0.113.7 port 51234", 1);

        Assert.Equal(string.Empty, found?.User);
        Assert.Equal(SshEventKind.InvalidUser, found?.Kind);
    }

    [Fact]
    public void Control_characters_in_a_user_name_are_replaced()
    {
        var found = SshEventLines.Parse("Invalid user ad\u001bmin\u0007 from 203.0.113.7 port 51234", 1);

        Assert.Equal("ad?min?", found?.User);
    }

    [Theory]
    [InlineData("Received disconnect from 203.0.113.7 port 51234:11: disconnected by user")]
    [InlineData("Disconnected from user root 203.0.113.7 port 51234")]
    [InlineData("pam_unix(sshd:auth): authentication failure; logname= uid=0 euid=0 tty=ssh ruser= rhost=203.0.113.7  user=root")]
    [InlineData("error: PAM: Authentication failure for root from 203.0.113.7")]
    [InlineData("Failed password for root from host.example.com port 51234 ssh2")]
    [InlineData("Failed password for root from 203.0.113.7 port 0 ssh2")]
    [InlineData("Failed password for root from 203.0.113.7 port 65536 ssh2")]
    [InlineData("Failed password for root from 203.0.113.07 port 22 ssh2")]
    [InlineData("Failed password for root from 203.0.113.7 port 22")]
    [InlineData("Invalid user admin from 203.0.113.7")]
    [InlineData("Server listening on 0.0.0.0 port 22.")]
    [InlineData("banner exchange: Connection from 203.0.113.7 port 51234: invalid format")]
    [InlineData("")]
    [InlineData(null)]
    public void Anything_else_is_no_event(string? line) => Assert.Null(SshEventLines.Parse(line, 1));

    [Fact]
    public void Post_auth_closes_without_preauth_are_no_event_but_unmarked_preauth_ones_are()
    {
        // OpenSSH 9.8 and later can log the pre-auth close without the [preauth] tag; a close that
        // names no user, or an authenticating or invalid one, is before sign-in whatever the tag says.
        Assert.Equal(
            SshEventKind.ClosedPreauth,
            SshEventLines.Parse("Connection closed by authenticating user root 203.0.113.7 port 51234", 1)?.Kind);
        Assert.Equal(
            SshEventKind.ClosedPreauth,
            SshEventLines.Parse("Connection closed by 203.0.113.7 port 51234", 1)?.Kind);
        Assert.Equal(
            SshEventKind.ResetPreauth,
            SshEventLines.Parse("Connection reset by invalid user admin 203.0.113.7 port 51234", 1)?.Kind);
    }

    [Fact]
    public void A_long_line_with_many_fake_anchors_parses_quickly()
    {
        var bait = string.Concat(Enumerable.Repeat(" from 6.6.6.6 port 22 ssh2", 400));
        var watch = System.Diagnostics.Stopwatch.StartNew();

        var found = SshEventLines.Parse($"Failed password for invalid user x{bait} from 203.0.113.7 port 51234 ssh2", 1);

        Assert.Equal(IPAddress.Parse("203.0.113.7"), found?.Address);
        // About 10 ms. The limit is far above that, as a starved machine once took 1.7 seconds.
        Assert.True(watch.Elapsed < TimeSpan.FromSeconds(10), $"took {watch.Elapsed}");
    }
}
