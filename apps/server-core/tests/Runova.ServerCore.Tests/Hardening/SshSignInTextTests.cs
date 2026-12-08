using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Notifications;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// The words of a sign-in notice (T033), as Telegram sends them: who signed in, from which address
/// and country, how, why the place is new, and what to do if it was not you. Each message is
/// checked whole, so a change to the wording shows up here.
/// </summary>
public sealed class SshSignInTextTests
{
    private static SshSignInRecord SignIn(
        SshSignInPlace place,
        string user = "deploy",
        string method = "publickey",
        string? key = "ED25519 SHA256:EXcCnv3tgoJ+7A86ecAvusMNynsDDZfq4OLesIUu4aA",
        string address = "203.0.113.50",
        string? country = "BR",
        string network = "203.0.113.0/24") => new()
        {
            Id = 7,
            User = user,
            Method = method,
            Key = key,
            Address = address,
            Port = 51234,
            Country = country,
            Network = network,
            AtUnixMs = 1_800_000_000_000,
            Place = place,
        };

    private static string Telegram(SshSignInRecord signIn, AlertSeverity severity = AlertSeverity.Warning)
    {
        var alert = new AlertInfo(1, 1, AlertKind.SshSignIn, severity, $"ssh-sign-in:{signIn.Id}", SshSignInText.Message(signIn), 1, 1, 1);
        return TelegramMessages.Compose(alert, "prod-1", TelegramChange.Opened);
    }

    [Fact]
    public void A_new_country_names_the_user_address_country_and_method_and_says_how_to_act()
    {
        Assert.Equal(
            "🟠 Warning on prod-1: SSH sign-in from a new place\n"
            + "deploy signed in from 203.0.113.50 (Brazil) with a key.\n"
            + "deploy never signed in from Brazil before.\n"
            + "Not you? Block 203.0.113.50 in Runova (Security, SSH sign-ins) and replace the server's SSH keys.",
            Telegram(SignIn(SshSignInPlace.NewCountry)));
    }

    [Fact]
    public void A_new_network_names_the_network()
    {
        Assert.Equal(
            "🟠 Warning on prod-1: SSH sign-in from a new place\n"
            + "deploy signed in from 203.0.113.50 (Brazil) with a key.\n"
            + "deploy never signed in from 203.0.113.0/24 before.\n"
            + "Not you? Block 203.0.113.50 in Runova (Security, SSH sign-ins) and replace the server's SSH keys.",
            Telegram(SignIn(SshSignInPlace.NewNetwork)));
    }

    [Fact]
    public void The_first_sign_in_says_it_is_the_first_one_seen()
    {
        Assert.Equal(
            "🟠 Warning on prod-1: SSH sign-in from a new place\n"
            + "root signed in from 203.0.113.50 (Brazil) with a password.\n"
            + "This is the first sign-in this server has seen for root.\n"
            + "Not you? Block 203.0.113.50 in Runova (Security, SSH sign-ins) and change root's password.",
            Telegram(SignIn(SshSignInPlace.FirstEver, user: "root", method: "password", key: null)));
    }

    [Fact]
    public void A_known_place_under_every_sign_in_is_a_note_without_a_reason_line()
    {
        Assert.Equal(
            "🔵 Note on prod-1: SSH sign-in\n"
            + "deploy signed in from 203.0.113.50 (Brazil) with a key.\n"
            + "Not you? Block 203.0.113.50 in Runova (Security, SSH sign-ins) and replace the server's SSH keys.",
            Telegram(SignIn(SshSignInPlace.Known), AlertSeverity.Info));
    }

    [Fact]
    public void An_unknown_country_says_so()
    {
        Assert.Equal(
            "🟠 Warning on prod-1: SSH sign-in from a new place\n"
            + "deploy signed in from 2001:db8::7 (country unknown) with a password.\n"
            + "deploy never signed in from 2001:db8::/64 before.\n"
            + "Not you? Block 2001:db8::7 in Runova (Security, SSH sign-ins) and change deploy's password.",
            Telegram(SignIn(SshSignInPlace.NewNetwork, method: "keyboard-interactive/pam", key: null, address: "2001:db8::7", country: null, network: "2001:db8::/64")));
    }

    [Theory]
    [InlineData("publickey", "with a key")]
    [InlineData("password", "with a password")]
    [InlineData("keyboard-interactive/pam", "with a password")]
    [InlineData("keyboard-interactive", "with a password")]
    [InlineData("hostbased", "with a host key")]
    [InlineData("gssapi-with-mic", "with Kerberos")]
    [InlineData("none", "with no password")]
    [InlineData("something-new", "with something-new")]
    public void Each_method_reads_as_words(string method, string words) =>
        Assert.Contains($" {words}.", SshSignInText.Message(SignIn(SshSignInPlace.Known, method: method)), StringComparison.Ordinal);

    [Fact]
    public void Even_the_longest_user_name_keeps_the_notice_short()
    {
        var text = Telegram(SignIn(SshSignInPlace.FirstEver, user: new string('a', SshEventLines.MaxUserLength), address: "2001:db8:aaaa:bbbb:cccc:dddd:eeee:ffff"));

        Assert.True(text.Length < 700, $"{text.Length} characters");
        Assert.Contains("Not you? Block", text, StringComparison.Ordinal);
    }
}
