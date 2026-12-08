using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>
/// Whether a file is a script or an executable (T032): a script extension (the web shell list of
/// T030 and a few more), a PHP extension anywhere in the name ("photo.php.jpg", which some servers
/// run), a shebang, an ELF header or any exec bit. A new one raises the Critical alert.
/// </summary>
internal static class ScriptDetector
{
    /// <summary>How much of the start of a file the content checks need.</summary>
    public const int HeadBytes = 64;

    private const int ExecBits = 0x49;

    /// <summary>Extensions that run, besides the web shell list: shells, interpreters and native binaries.</summary>
    public static readonly string[] MoreExtensions =
    [
        "bash", "zsh", "ksh", "rb", "lua", "exe", "elf", "so", "bin", "run", "jar", "war", "ps1", "bat", "cmd", "vbs",
    ];

    /// <summary>The PHP extensions some servers run even when they are not last ("shell.php.jpg").</summary>
    private static readonly HashSet<string> _inner = new(StringComparer.OrdinalIgnoreCase)
    {
        "php", "php3", "php4", "php5", "php7", "php8", "phtml", "phar", "pht",
    };

    private static readonly HashSet<string> _extensions = new([.. ShellSignals.ScriptExtensions, .. MoreExtensions], StringComparer.OrdinalIgnoreCase);

    public static bool IsScript(string path, int? mode, ReadOnlySpan<byte> head) =>
        HasScriptName(path) || HasShebang(head) || IsElf(head) || IsExecutable(mode);

    /// <summary>The last extension is a script one, or a PHP one sits anywhere after the first dot. A name of only ".php" counts too.</summary>
    public static bool HasScriptName(string path)
    {
        ArgumentNullException.ThrowIfNull(path);
        var name = path[(path.LastIndexOf('/') + 1)..];
        var parts = name.Split('.');
        if (parts.Length < 2)
        {
            return false;
        }

        if (_extensions.Contains(parts[^1]))
        {
            return true;
        }

        for (var i = 1; i < parts.Length - 1; i++)
        {
            if (_inner.Contains(parts[i]))
            {
                return true;
            }
        }

        return false;
    }

    public static bool HasShebang(ReadOnlySpan<byte> head)
    {
        if (head.StartsWith((ReadOnlySpan<byte>)[0xEF, 0xBB, 0xBF]))
        {
            head = head[3..];
        }

        return head.StartsWith("#!"u8);
    }

    public static bool IsElf(ReadOnlySpan<byte> head) => head.StartsWith((ReadOnlySpan<byte>)[0x7F, (byte)'E', (byte)'L', (byte)'F']);

    /// <summary>Any of the owner's, group's or others' exec bits.</summary>
    public static bool IsExecutable(int? mode) => mode is int bits && (bits & ExecBits) != 0;
}
