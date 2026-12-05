using System.Net;

namespace Runova.ServerCore.Traffic;

/// <summary>Why a request looks like it is after a web shell.</summary>
internal enum ShellSignal
{
    None,

    /// <summary>A known shell's file name with a script extension.</summary>
    Name,

    /// <summary>A script under an upload folder, where nothing should run.</summary>
    UploadScript,

    /// <summary>A command parameter whose value is a shell command.</summary>
    Command,
}

/// <summary>
/// The web shell signals (T030, E127): pure and table-driven. The path is looked at as written, as
/// served (decoded once, slashes merged, dot segments resolved) and decoded once more, lowercase,
/// so every spelling nginx or the app would serve the same way counts. The upload folders and
/// script extensions are also what nginx refuses when a site turns on BlockUploadScripts.
/// </summary>
internal static class ShellSignals
{
    /// <summary>
    /// File names (without the extension) of well-known web shells, and the obvious ones. Names a
    /// real site might use (up, mini, upload) are left out: a 2xx on one raises a Critical alert.
    /// </summary>
    public static readonly string[] ShellNames =
    [
        "c99", "c100", "r57", "wso", "wso2", "b374k", "alfa", "alfa-rex", "alfashell", "alfacgiapi", "indoxploit", "marijuana",
        "priv8", "0byte", "leafmailer", "filesman", "shell", "cmd", "webshell", "backdoor", "sh3ll",
    ];

    /// <summary>Folders that hold uploads: at the start of the path, except WordPress's, which can sit under a sub folder.</summary>
    public static readonly string[] UploadFolders =
    [
        "/wp-content/uploads/", "/uploads/", "/upload/", "/files/", "/images/", "/media/", "/assets/uploads/", "/sites/default/files/",
    ];

    /// <summary>Extensions a server may run as a script.</summary>
    public static readonly string[] ScriptExtensions =
    [
        "php", "php3", "php4", "php5", "php7", "php8", "phtml", "phar", "pht", "phps", "asp", "aspx", "ashx", "asmx", "jsp", "jspx", "cgi", "pl", "py", "sh",
    ];

    /// <summary>Query parameters web shells take their command in.</summary>
    public static readonly string[] CommandParameters = ["cmd", "command", "exec", "execute", "shell", "c"];

    /// <summary>Commands that mean something on their own, without arguments.</summary>
    private static readonly HashSet<string> _bareCommands = new(StringComparer.Ordinal)
    {
        "id", "whoami", "uname", "pwd", "ls", "ps", "hostname", "ifconfig", "ipconfig", "systeminfo", "netstat",
    };

    /// <summary>Commands that look like a shell command once they have arguments.</summary>
    private static readonly HashSet<string> _commands = new(StringComparer.Ordinal)
    {
        "id", "whoami", "uname", "pwd", "ls", "ps", "hostname", "ifconfig", "ipconfig", "systeminfo", "netstat", "cat", "head",
        "tail", "wget", "curl", "nc", "ncat", "bash", "sh", "zsh", "chmod", "chown", "rm", "mv", "cp", "mkdir", "touch", "find",
        "grep", "perl", "python", "python3", "php", "ruby", "base64", "echo", "cd", "dir", "type", "net", "powershell", "cmd",
        "kill", "crontab", "tar", "unzip", "env", "printenv", "nohup", "sudo",
    };

    private static readonly string[] _shellMarks = [";", "|", "`", "$(", "&&"];

    private static readonly HashSet<string> _names = new(ShellNames, StringComparer.Ordinal);

    private static readonly HashSet<string> _extensions = new(ScriptExtensions, StringComparer.Ordinal);

    private static readonly HashSet<string>.AlternateLookup<ReadOnlySpan<char>> _anyCaseExtensions =
        new HashSet<string>(ScriptExtensions, StringComparer.OrdinalIgnoreCase).GetAlternateLookup<ReadOnlySpan<char>>();

    private static readonly HashSet<string> _parameters = new(CommandParameters, StringComparer.Ordinal);

    /// <summary>
    /// The nginx location regex (case-insensitive, <c>~*</c>) for a script under an upload folder,
    /// tested against the normalised URI nginx matches locations on.
    /// </summary>
    public static readonly string UploadScriptsLocation =
        "^/(?:(?:.*/)?wp-content/uploads|" + string.Join('|', UploadFolders.Skip(1).Select(folder => folder.Trim('/'))) + ")/.*\\.(?:"
        + string.Join('|', ScriptExtensions) + ")(?:/|$)";

    public static ShellSignal Of(string path, string? query)
    {
        ArgumentNullException.ThrowIfNull(path);
        var commandLook = query is not null && query.Contains('=', StringComparison.Ordinal);
        if (!path.Contains('%', StringComparison.Ordinal) && !HasScriptExtension(path))
        {
            return commandLook && HasCommand(query!) ? ShellSignal.Command : ShellSignal.None;
        }

        var written = path.ToLowerInvariant();
        var served = AttackDetector.Served(written);
        var again = AttackDetector.Served(Unescape(served));
        foreach (var candidate in Distinct(written, served, again))
        {
            if (HasShellName(candidate))
            {
                return ShellSignal.Name;
            }
        }

        foreach (var candidate in Distinct(written, served, again))
        {
            if (IsUploadScript(candidate))
            {
                return ShellSignal.UploadScript;
            }
        }

        return commandLook && HasCommand(query!) ? ShellSignal.Command : ShellSignal.None;
    }

    /// <summary>Whether any segment of the path ends in a script extension, any case, without allocating.</summary>
    private static bool HasScriptExtension(string path)
    {
        var span = path.AsSpan();
        for (var dot = span.IndexOf('.'); dot >= 0; dot = span.IndexOf('.'))
        {
            span = span[(dot + 1)..];
            var end = span.IndexOf('/');
            var extension = end < 0 ? span : span[..end];
            if (extension.IndexOf('.') < 0 && _anyCaseExtensions.Contains(extension))
            {
                return true;
            }
        }

        return false;
    }

    private static IEnumerable<string> Distinct(string written, string served, string again)
    {
        yield return written;
        if (served != written)
        {
            yield return served;
        }

        if (again != served && again != written)
        {
            yield return again;
        }
    }

    private static bool HasShellName(string path)
    {
        foreach (var segment in path.Split('/'))
        {
            var dot = segment.LastIndexOf('.');
            if (dot > 0 && _extensions.Contains(segment[(dot + 1)..]) && _names.Contains(segment[..dot]))
            {
                return true;
            }
        }

        return false;
    }

    private static bool IsUploadScript(string path)
    {
        var rest = AfterUploadFolder(path);
        if (rest is null)
        {
            return false;
        }

        foreach (var segment in rest.Split('/'))
        {
            var dot = segment.LastIndexOf('.');
            if (dot >= 0 && _extensions.Contains(segment[(dot + 1)..]))
            {
                return true;
            }
        }

        return false;
    }

    /// <summary>What follows the upload folder the path starts with, or null.</summary>
    private static string? AfterUploadFolder(string path)
    {
        var wordPress = path.IndexOf(UploadFolders[0], StringComparison.Ordinal);
        if (wordPress >= 0)
        {
            return path[(wordPress + UploadFolders[0].Length)..];
        }

        foreach (var folder in UploadFolders.AsSpan(1))
        {
            if (path.StartsWith(folder, StringComparison.Ordinal))
            {
                return path[folder.Length..];
            }
        }

        return null;
    }

    private static bool HasCommand(string query)
    {
        foreach (var pair in query.Split('&'))
        {
            var equals = pair.IndexOf('=');
            if (equals <= 0 || !_parameters.Contains(Decode(pair[..equals]).Trim().ToLowerInvariant()))
            {
                continue;
            }

            if (LooksLikeCommand(Decode(pair[(equals + 1)..]).Trim().ToLowerInvariant()))
            {
                return true;
            }
        }

        return false;
    }

    private static bool LooksLikeCommand(string value)
    {
        if (value.Length == 0)
        {
            return false;
        }

        foreach (var mark in _shellMarks)
        {
            if (value.Contains(mark, StringComparison.Ordinal))
            {
                return true;
            }
        }

        var space = value.IndexOfAny([' ', '\t']);
        var first = space < 0 ? value : value[..space];
        var slash = first.LastIndexOf('/');
        if (slash >= 0)
        {
            first = first[(slash + 1)..];
        }

        return space < 0 ? _bareCommands.Contains(first) : _commands.Contains(first);
    }

    /// <summary>Percent-decoded twice, + as a space, as a query value reaches a shell that decodes it again.</summary>
    private static string Decode(string text) => text.Contains('%', StringComparison.Ordinal) || text.Contains('+', StringComparison.Ordinal)
        ? WebUtility.UrlDecode(WebUtility.UrlDecode(text))
        : text;

    private static string Unescape(string text) => text.Contains('%', StringComparison.Ordinal) ? Uri.UnescapeDataString(text) : text;
}
