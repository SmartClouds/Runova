using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>
/// The words of a sign-in notice (T033), read on a lock screen: who signed in from where and how,
/// why the place is new, and what to do if it was not you. Plain text, since Telegram gets it as is.
/// </summary>
internal static class SshSignInText
{
    public static string Message(SshSignInRecord signIn)
    {
        ArgumentNullException.ThrowIfNull(signIn);
        var country = signIn.Country is null ? "country unknown" : CountryNames.Of(signIn.Country);
        var lines = new List<string>(3)
        {
            $"{signIn.User} signed in from {signIn.Address} ({country}) {MethodWords(signIn.Method)}.",
        };
        var why = signIn.Place switch
        {
            SshSignInPlace.FirstEver => $"This is the first sign-in this server has seen for {signIn.User}.",
            SshSignInPlace.NewCountry => $"{signIn.User} never signed in from {country} before.",
            SshSignInPlace.NewNetwork => $"{signIn.User} never signed in from {signIn.Network} before.",
            _ => null,
        };
        if (why is not null)
        {
            lines.Add(why);
        }

        var remedy = IsPassword(signIn.Method) ? $"change {signIn.User}'s password" : "replace the server's SSH keys";
        lines.Add($"Not you? Block {signIn.Address} in Runova (Security, SSH sign-ins) and {remedy}.");
        return string.Join('\n', lines);
    }

    private static bool IsPassword(string method) => method is "password" or "keyboard-interactive" or "keyboard-interactive/pam";

    private static string MethodWords(string method) => method switch
    {
        "publickey" => "with a key",
        "password" or "keyboard-interactive" or "keyboard-interactive/pam" => "with a password",
        "hostbased" => "with a host key",
        "gssapi-with-mic" or "gssapi-keyex" => "with Kerberos",
        "none" => "with no password",
        _ => $"with {method}",
    };
}
