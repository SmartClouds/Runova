using System.Globalization;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using Runova.ServerCore.Firewall;

namespace Runova.ServerCore.Hardening;

/// <summary>What one sshd message says about a connection.</summary>
internal enum SshEventKind
{
    /// <summary>"Accepted &lt;method&gt; for &lt;user&gt; from ...": a sign-in.</summary>
    Accepted,

    /// <summary>A wrong password, through "password" or keyboard-interactive (PAM asks for the same password).</summary>
    FailedPassword,

    /// <summary>A key the server did not take. Clients offer several keys, so this is no guessing.</summary>
    FailedKey,

    /// <summary>Any other failed method ("none", "hostbased").</summary>
    FailedOther,

    /// <summary>"Invalid user &lt;user&gt; from ...": a name the server does not have.</summary>
    InvalidUser,

    ClosedPreauth,
    ResetPreauth,

    /// <summary>"maximum authentication attempts exceeded", or "Disconnecting ...: Too many authentication failures".</summary>
    TooManyFailures,

    /// <summary>"Disconnected from ... [preauth]" or "Received disconnect from ... [preauth]".</summary>
    DisconnectPreauth,
}

/// <summary>
/// One sshd message about one connection. <paramref name="User"/> is what the client typed (an
/// attacker's text), null where the message names none; <paramref name="InvalidUser"/> says sshd
/// does not know that name. <paramref name="Key"/> is the key a sign-in used, as sshd logs it
/// ("ED25519 SHA256:..."), and null where it logs none (passwords, or a key line without it).
/// </summary>
internal sealed record SshEvent(
    SshEventKind Kind,
    IPAddress Address,
    int Port,
    string? User,
    bool InvalidUser,
    string? Method,
    long AtUnixMs,
    string? Key = null);

/// <summary>
/// Reads sshd's messages (the text after "sshd[pid]: ", or a journal entry's MESSAGE). The user
/// name sits between fixed words and the real address, and a client can make it look like
/// anything, "admin from 6.6.6.6 port 22" included. So each form is matched as a whole line, its
/// user taken greedily: the address is the last one that fits the fixed tail sshd writes, which a
/// name can only come before. "Received disconnect" is the one form whose tail is the client's
/// text, so its address is the first one after the fixed start.
/// </summary>
internal static partial class SshEventLines
{
    /// <summary>sshd cuts a user name at 100 characters; this keeps a little room for its escapes.</summary>
    public const int MaxUserLength = 128;

    private const int MaxLineLength = 16 * 1024;
    private const string PreauthTag = " [preauth]";

    public static SshEvent? Parse(string? message, long atUnixMs)
    {
        if (string.IsNullOrEmpty(message) || message.Length > MaxLineLength)
        {
            return null;
        }

        var line = message.StartsWith("error: ", StringComparison.Ordinal) ? message[7..] : message;
        try
        {
            return line[0] switch
            {
                'A' or 'F' => Authentication(line, atUnixMs),
                'I' => Matched(InvalidLine().Match(line), SshEventKind.InvalidUser, invalid: true, atUnixMs),
                'C' or 'D' => Closing(line, atUnixMs),
                'R' => Received(line, atUnixMs),
                'm' => TooMany(TooManyLine().Match(line), atUnixMs),
                _ => null,
            };
        }
        catch (RegexMatchTimeoutException)
        {
            return null;
        }
    }

    private static SshEvent? Authentication(string line, long atUnixMs)
    {
        var match = AuthenticationLine().Match(line);
        if (!match.Success)
        {
            return null;
        }

        var method = match.Groups["method"].Value;
        var kind = match.Groups["verb"].Value == "Accepted"
            ? SshEventKind.Accepted
            : method switch
            {
                "password" or "keyboard-interactive/pam" or "keyboard-interactive" => SshEventKind.FailedPassword,
                "publickey" => SshEventKind.FailedKey,
                _ => SshEventKind.FailedOther,
            };
        var found = Build(match, kind, match.Groups["invalid"].Success, method, atUnixMs);
        var key = match.Groups["key"];
        return found is not null && kind == SshEventKind.Accepted && key.Success ? found with { Key = key.Value } : found;
    }

    private static SshEvent? Closing(string line, long atUnixMs)
    {
        var tooMany = DisconnectingLine().Match(line);
        if (tooMany.Success)
        {
            return Build(tooMany, SshEventKind.TooManyFailures, tooMany.Groups["who"].Value == "invalid user", null, atUnixMs);
        }

        var match = ClosingLine().Match(line);
        if (!match.Success)
        {
            return null;
        }

        // "user <name>" is a connection that signed in; with no user, or an authenticating or
        // invalid one, it never did, whether or not sshd added the [preauth] tag.
        var who = match.Groups["who"].Value;
        if (who == "user")
        {
            return null;
        }

        var kind = match.Groups["what"].Value switch
        {
            "Connection closed by" => SshEventKind.ClosedPreauth,
            "Connection reset by" => SshEventKind.ResetPreauth,
            _ => SshEventKind.DisconnectPreauth,
        };
        return Build(match, kind, who == "invalid user", null, atUnixMs);
    }

    private static SshEvent? Received(string line, long atUnixMs)
    {
        if (!line.EndsWith(PreauthTag, StringComparison.Ordinal))
        {
            return null;
        }

        var match = ReceivedLine().Match(line);
        return match.Success ? Build(match, SshEventKind.DisconnectPreauth, false, null, atUnixMs) : null;
    }

    private static SshEvent? TooMany(Match match, long atUnixMs) =>
        match.Success ? Build(match, SshEventKind.TooManyFailures, match.Groups["invalid"].Success, null, atUnixMs) : null;

    private static SshEvent? Matched(Match match, SshEventKind kind, bool invalid, long atUnixMs) =>
        match.Success ? Build(match, kind, invalid, null, atUnixMs) : null;

    private static SshEvent? Build(Match match, SshEventKind kind, bool invalid, string? method, long atUnixMs)
    {
        if (!FirewallAddresses.TryParseAddress(match.Groups["addr"].Value, out var address)
            || !int.TryParse(match.Groups["port"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var port)
            || port is < 1 or > 65535)
        {
            return null;
        }

        var user = match.Groups["user"];
        return new SshEvent(
            kind,
            FirewallAddresses.Normalize(address),
            port,
            user.Success ? Clean(user.Value) : null,
            invalid,
            method,
            atUnixMs);
    }

    /// <summary>The name as typed, control characters shown as "?", at most <see cref="MaxUserLength"/> characters.</summary>
    public static string Clean(string user)
    {
        ArgumentNullException.ThrowIfNull(user);
        var text = user.Length > MaxUserLength ? user[..MaxUserLength] : user;
        if (!text.Any(char.IsControl))
        {
            return text;
        }

        var clean = new StringBuilder(text.Length);
        foreach (var character in text)
        {
            clean.Append(char.IsControl(character) ? '?' : character);
        }

        return clean.ToString();
    }

    // "Failed password for invalid user admin from 203.0.113.7 port 51234 ssh2", and
    // "Accepted publickey for root from ... ssh2: ED25519 SHA256:..." (the key, or a certificate
    // with its ID). A password line ends at "ssh2", so the longest user always stops at the real
    // address; only a key line can carry text after it, and key failures are never counted. The
    // key is its type and fingerprint (SHA256, or the colon-separated MD5 of OpenSSH before 6.8);
    // a certificate goes on with " ID ... CA ...", which is not kept.
    [GeneratedRegex(
        @"^(?<verb>Failed|Accepted) (?<method>[^ ]+) for (?<invalid>invalid user )?(?<user>.*) from (?<addr>[0-9A-Fa-f:.]+) port (?<port>[0-9]{1,5}) ssh2(?:: (?:(?<key>[A-Z0-9][A-Z0-9@.-]{0,47} (?:SHA256:[A-Za-z0-9+/]{1,86}=*|MD5:[0-9a-f:]{1,64}|[0-9a-f]{2}(?::[0-9a-f]{2}){15}))(?: .*)?|.*))?$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture,
        matchTimeoutMilliseconds: 250)]
    private static partial Regex AuthenticationLine();

    [GeneratedRegex(
        @"^Invalid user (?<user>.*) from (?<addr>[0-9A-Fa-f:.]+) port (?<port>[0-9]{1,5})$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture,
        matchTimeoutMilliseconds: 250)]
    private static partial Regex InvalidLine();

    // "Connection closed by [authenticating user root |invalid user x |user root ]203.0.113.7 port 51234 [preauth]".
    [GeneratedRegex(
        @"^(?<what>Connection closed by|Connection reset by|Disconnected from) (?:(?<who>authenticating user|invalid user|user) (?<user>.*) )?(?<addr>[0-9A-Fa-f:.]+) port (?<port>[0-9]{1,5})(?: \[preauth\])?$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture,
        matchTimeoutMilliseconds: 250)]
    private static partial Regex ClosingLine();

    [GeneratedRegex(
        @"^Disconnecting (?:(?<who>authenticating user|invalid user) (?<user>.*) )?(?<addr>[0-9A-Fa-f:.]+) port (?<port>[0-9]{1,5}): Too many authentication failures(?: \[preauth\])?$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture,
        matchTimeoutMilliseconds: 250)]
    private static partial Regex DisconnectingLine();

    [GeneratedRegex(
        @"^Received disconnect from (?<addr>[0-9A-Fa-f:.]+) port (?<port>[0-9]{1,5}):[0-9]+: ",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture,
        matchTimeoutMilliseconds: 250)]
    private static partial Regex ReceivedLine();

    [GeneratedRegex(
        @"^maximum authentication attempts exceeded for (?<invalid>invalid user )?(?<user>.*) from (?<addr>[0-9A-Fa-f:.]+) port (?<port>[0-9]{1,5}) ssh2(?: \[preauth\])?$",
        RegexOptions.CultureInvariant | RegexOptions.ExplicitCapture,
        matchTimeoutMilliseconds: 250)]
    private static partial Regex TooManyLine();
}
