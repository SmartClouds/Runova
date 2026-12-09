using System.Collections.Frozen;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using Runova.ServerCore.Contracts;

namespace Runova.ServerCore.ProcessWatch;

/// <summary>One rule a process broke, with the sentence for its chip.</summary>
internal sealed record ProcessFinding(ProcEntry Process, ProcessRule Rule, string Reason);

/// <summary>
/// The process watch's rules (T038, D021), pure over one process table. A process's names are its
/// comm, the base name of its first argument and the base name of its program file, so a process
/// that renames one of them still answers to the others. Nothing here runs or parses anything as
/// shell text beyond matching it.
/// </summary>
internal static partial class ProcessRules
{
    /// <summary>Ports mining pools listen on, matched on public addresses only.</summary>
    public static readonly FrozenSet<int> PoolPorts = new[] { 3333, 4444, 5555, 7777, 14433, 14444, 45560, 45700 }.ToFrozenSet();

    private static readonly FrozenDictionary<string, string> _runtimes = new Dictionary<string, string>(StringComparer.Ordinal)
    {
        ["php-fpm"] = "php-fpm",
        ["php"] = "php",
        ["php-cgi"] = "php",
        ["apache"] = "apache2",
        ["apache2"] = "apache2",
        ["httpd"] = "httpd",
        ["nginx"] = "nginx",
        ["node"] = "node",
        ["nodejs"] = "node",
        ["python"] = "python",
        ["java"] = "java",
        ["ruby"] = "ruby",
        ["dotnet"] = "dotnet",
    }.ToFrozenDictionary(StringComparer.Ordinal);

    private static readonly FrozenSet<string> _shells = new[] { "sh", "bash", "dash", "ash", "zsh" }.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> _networkTools = new[] { "nc", "ncat", "netcat", "socat", "telnet" }.ToFrozenSet(StringComparer.Ordinal);

    private static readonly FrozenSet<string> _downloaders = new[] { "curl", "wget" }.ToFrozenSet(StringComparer.Ordinal);

    private static readonly string[] _tempFolders = ["/tmp/", "/dev/shm/", "/var/tmp/"];

    private static readonly string[] _minerNames = ["xmrig", "kinsing", "kdevtmpfsi"];

    private static readonly string[] _poolArguments = ["stratum+tcp", "stratum+ssl", "stratum+tls", "stratum2+tcp", "--donate-level"];

    /// <summary>Every rule over the table. Healthchecks are each container's HEALTHCHECK test as Docker inspect gives it.</summary>
    public static IReadOnlyList<ProcessFinding> Evaluate(
        ProcessTree tree,
        IReadOnlyDictionary<string, IReadOnlyList<string>> healthchecks,
        CpuWindow? cpu = null)
    {
        ArgumentNullException.ThrowIfNull(tree);
        ArgumentNullException.ThrowIfNull(healthchecks);
        var exempt = HealthcheckRuns(tree, healthchecks);
        var findings = new List<ProcessFinding>();
        foreach (var process in tree.Processes.OrderBy(p => p.Pid))
        {
            if (process.KernelThread || exempt.Contains(process.Pid))
            {
                continue;
            }

            Add(findings, process, ProcessRule.WebRuntimeShell, WebRuntimeShell(tree, process));
            Add(findings, process, ProcessRule.InlineCode, InlineCode(tree, process));
            Add(findings, process, ProcessRule.DownloadToShell, DownloadToShell(tree, process, exempt));
            Add(findings, process, ProcessRule.TempExecutable, TempExecutable(process));
            Add(findings, process, ProcessRule.DeletedExecutable, DeletedExecutable(process));
            Add(findings, process, ProcessRule.MinerName, Miner(process));
            Add(findings, process, ProcessRule.SustainedCpu, cpu is null ? null : SustainedCpu(tree, process, cpu));
            Add(findings, process, ProcessRule.PoolConnection, PoolConnection(process));
        }

        return findings;
    }

    /// <summary>The names a process goes by, lower case: comm, the first argument's base name (up to a ':' or space, without a login shell's '-'), the program file's base name.</summary>
    public static IReadOnlyList<string> NamesOf(ProcEntry process)
    {
        ArgumentNullException.ThrowIfNull(process);
        var names = new List<string>(3);
        AddName(names, process.Comm);
        if (process.Argv.Count > 0)
        {
            var first = BaseName(process.Argv[0]);
            var cut = first.IndexOfAny([':', ' ']);
            AddName(names, (cut >= 0 ? first[..cut] : first).TrimStart('-'));
        }

        if (process.Exe is { } exe)
        {
            AddName(names, BaseName(exe));
        }

        return names;
    }

    /// <summary>The web runtime a process is ("php-fpm", "python"...), or null.</summary>
    public static string? RuntimeOf(ProcEntry process)
    {
        foreach (var name in NamesOf(process))
        {
            if (_runtimes.TryGetValue(TrailingVersion().Replace(name, string.Empty), out var runtime))
            {
                return runtime;
            }
        }

        return null;
    }

    public static bool IsShell(ProcEntry process) => Family(process, _shells) is not null;

    private static string? WebRuntimeShell(ProcessTree tree, ProcEntry process)
    {
        if (!tree.ParentInScope(process) || tree.ParentOf(process) is not { } parent || RuntimeOf(parent) is not { } runtime)
        {
            return null;
        }

        if (IsShell(process))
        {
            return $"{runtime} started a shell";
        }

        return Family(process, _networkTools) is { } tool ? $"{runtime} started {tool}" : null;
    }

    private static string? InlineCode(ProcessTree tree, ProcEntry process)
    {
        if (!tree.ParentInScope(process) || tree.ParentOf(process) is not { } parent)
        {
            return null;
        }

        var runtime = RuntimeOf(parent);
        if (runtime is null && IsShell(parent) && tree.ParentInScope(parent) && tree.ParentOf(parent) is { } grandparent)
        {
            runtime = RuntimeOf(grandparent);
        }

        if (runtime is null || InlineLanguage(process) is not { } language)
        {
            return null;
        }

        // Python's multiprocessing starts its helpers as python -c "from multiprocessing...".
        if (language == "python"
            && RuntimeOf(parent) == "python"
            && InlineText(process) is { } code
            && code.TrimStart().StartsWith("from multiprocessing", StringComparison.Ordinal))
        {
            return null;
        }

        return $"{runtime} ran inline {language} code";
    }

    /// <summary>"python", "perl" or "php" when the process runs code given on its command line.</summary>
    private static string? InlineLanguage(ProcEntry process)
    {
        var runtime = RuntimeOf(process);
        var family = runtime ?? NamesOf(process).Select(name => TrailingVersion().Replace(name, string.Empty)).FirstOrDefault(name => name == "perl");
        if (family is not ("python" or "perl" or "php"))
        {
            return null;
        }

        for (var index = 1; index < process.Argv.Count; index++)
        {
            var arg = process.Argv[index];
            if (arg.Length < 2 || arg[0] != '-' || arg.StartsWith("--", StringComparison.Ordinal))
            {
                if (arg.StartsWith("--", StringComparison.Ordinal))
                {
                    continue;
                }

                return null;
            }

            var letters = arg[1..];
            switch (family)
            {
                case "python":
                    foreach (var letter in letters)
                    {
                        if (letter == 'c')
                        {
                            return family;
                        }

                        if (letter is 'm' or 'W' or 'X' or 'Q')
                        {
                            // An option with a value: -m runs a module, the others take the next word.
                            if (letter == 'm')
                            {
                                return null;
                            }

                            index++;
                            break;
                        }
                    }

                    break;
                case "perl":
                    if (letters[0] is 'M' or 'I' or 'm' or 'x' or 'd')
                    {
                        break;
                    }

                    if (letters.Contains('e', StringComparison.Ordinal) || letters.Contains('E', StringComparison.Ordinal))
                    {
                        return family;
                    }

                    break;
                default:
                    if (letters[0] == 'r')
                    {
                        return family;
                    }

                    if (letters is "c" or "d" or "f" or "z")
                    {
                        index++;
                    }

                    break;
            }
        }

        return null;
    }

    private static string? DownloadToShell(ProcessTree tree, ProcEntry process, HashSet<int> exempt)
    {
        if (!IsShell(process))
        {
            return null;
        }

        if (InlineText(process) is { } text && (PipedDownload().IsMatch(text) || SubstitutedDownload().IsMatch(text)))
        {
            return "A download was piped into a shell";
        }

        // A pipeline the parent shell set up: curl and sh side by side.
        if (tree.ParentInScope(process)
            && tree.ParentOf(process) is { } parent
            && tree.ChildrenOf(parent).Any(sibling => sibling.Pid != process.Pid && !exempt.Contains(sibling.Pid) && Family(sibling, _downloaders) is not null))
        {
            return "A download was piped into a shell";
        }

        return null;
    }

    /// <summary>The text after a -c option (sh -c, bash -lc, python -c), or null.</summary>
    private static string? InlineText(ProcEntry process)
    {
        for (var index = 1; index < process.Argv.Count - 1; index++)
        {
            var arg = process.Argv[index];
            if (arg.Length >= 2 && arg[0] == '-' && arg[1] != '-' && arg.Contains('c', StringComparison.Ordinal))
            {
                return process.Argv[index + 1];
            }
        }

        return null;
    }

    private static string? TempExecutable(ProcEntry process)
    {
        if (process.Exe is not { } exe)
        {
            return null;
        }

        var folder = _tempFolders.FirstOrDefault(prefix => exe.StartsWith(prefix, StringComparison.Ordinal));
        return folder is null ? null : $"Runs from {folder.TrimEnd('/')}";
    }

    private static string? DeletedExecutable(ProcEntry process)
    {
        if (process.Exe is not { } exe)
        {
            return null;
        }

        if (exe.StartsWith("/memfd:", StringComparison.Ordinal))
        {
            return "Runs from memory, with no file on disk";
        }

        // On the host an upgrade leaves running daemons on deleted files (D021).
        return process.ExeDeleted && process.ContainerId is not null ? "Its program file was deleted after it started" : null;
    }

    private static string? Miner(ProcEntry process)
    {
        foreach (var name in NamesOf(process))
        {
            if (_minerNames.FirstOrDefault(miner => name.Contains(miner, StringComparison.Ordinal)) is { } miner)
            {
                return $"Named like a crypto miner ({miner})";
            }
        }

        foreach (var marker in _poolArguments)
        {
            if (process.Argv.Any(arg => arg.Contains(marker, StringComparison.OrdinalIgnoreCase)))
            {
                return $"Points at a mining pool ({marker})";
            }
        }

        return null;
    }

    private static string? SustainedCpu(ProcessTree tree, ProcEntry process, CpuWindow cpu)
    {
        // Only containers: on the host a compiler or a backup may use a core for an hour.
        if (process.ContainerId is not { } container || tree.IsMain(process))
        {
            return null;
        }

        // Workers of the main program (php-fpm, node cluster, gunicorn) are the site doing its job.
        if (tree.MainOf(container) is { Exe: { } mainExe } && string.Equals(mainExe, process.Exe, StringComparison.Ordinal))
        {
            return null;
        }

        if (cpu.Sustained(process) is not { } lasted || cpu.PercentOf(process) is not { } share)
        {
            return null;
        }

        return $"Used {Math.Round(share * 100):0}% CPU for {(int)lasted.TotalMinutes} minutes";
    }

    private static string? PoolConnection(ProcEntry process)
    {
        var hit = process.Connections.FirstOrDefault(c => c.Established && PoolPorts.Contains(c.Remote.Port) && IsPublic(c.Remote.Address));
        return hit is null ? null : $"Connected to {hit.Remote}, a common mining pool port";
    }

    /// <summary>Not loopback, private, shared (CGNAT), link-local or unique local: another container or this machine.</summary>
    public static bool IsPublic(IPAddress address)
    {
        ArgumentNullException.ThrowIfNull(address);
        if (address.IsIPv4MappedToIPv6)
        {
            address = address.MapToIPv4();
        }

        if (IPAddress.IsLoopback(address) || address.Equals(IPAddress.Any) || address.Equals(IPAddress.IPv6Any))
        {
            return false;
        }

        if (address.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = address.GetAddressBytes();
            return !(b[0] == 10
                || b[0] == 0
                || (b[0] == 172 && b[1] is >= 16 and <= 31)
                || (b[0] == 192 && b[1] == 168)
                || (b[0] == 169 && b[1] == 254)
                || (b[0] == 100 && b[1] is >= 64 and <= 127));
        }

        var first = address.GetAddressBytes()[0];
        return !(address.IsIPv6LinkLocal || address.IsIPv6SiteLocal || (first & 0xFE) == 0xFC);
    }

    /// <summary>
    /// The processes Docker started for the container's HEALTHCHECK, with everything under them:
    /// the argv is the test (CMD as given, CMD-SHELL as a shell's -c) and the parent is outside the
    /// container. The same text started by anything inside the container is not covered.
    /// </summary>
    private static HashSet<int> HealthcheckRuns(ProcessTree tree, IReadOnlyDictionary<string, IReadOnlyList<string>> healthchecks)
    {
        var exempt = new HashSet<int>();
        foreach (var (container, test) in healthchecks)
        {
            if (test.Count < 2 || test[0] is not ("CMD" or "CMD-SHELL"))
            {
                continue;
            }

            foreach (var process in tree.InScope(container))
            {
                if (tree.ParentInScope(process) || !RunsTest(process, test))
                {
                    continue;
                }

                foreach (var under in tree.Subtree(process))
                {
                    exempt.Add(under.Pid);
                }
            }
        }

        return exempt;
    }

    private static bool RunsTest(ProcEntry process, IReadOnlyList<string> test)
    {
        if (test[0] == "CMD")
        {
            return process.Argv.SequenceEqual(test.Skip(1), StringComparer.Ordinal);
        }

        return process.Argv.Count == 3
            && process.Argv[1] == "-c"
            && string.Equals(process.Argv[2], test[1], StringComparison.Ordinal)
            && IsShell(process);
    }

    /// <summary>The member of the set a process is named after ("nc" for nc.openbsd), or null.</summary>
    private static string? Family(ProcEntry process, FrozenSet<string> family)
    {
        foreach (var name in NamesOf(process))
        {
            var dot = name.IndexOf('.', StringComparison.Ordinal);
            var bare = dot > 0 ? name[..dot] : name;
            if (family.Contains(bare))
            {
                return bare;
            }
        }

        return null;
    }

    private static void Add(List<ProcessFinding> findings, ProcEntry process, ProcessRule rule, string? reason)
    {
        if (reason is not null)
        {
            findings.Add(new ProcessFinding(process, rule, reason));
        }
    }

    private static void AddName(List<string> names, string name)
    {
        var lower = name.Trim().ToLowerInvariant();
        if (lower.Length > 0 && !names.Contains(lower))
        {
            names.Add(lower);
        }
    }

    private static string BaseName(string path)
    {
        var slash = path.LastIndexOf('/');
        return slash >= 0 ? path[(slash + 1)..] : path;
    }

    [GeneratedRegex(@"[\d.]+$", RegexOptions.CultureInvariant)]
    private static partial Regex TrailingVersion();

    [GeneratedRegex(@"\b(?:curl|wget)\b[^|;&\n]*\|\s*(?:sudo\s+)?(?:\S*/)?(?:ba|da|z|a)?sh\b", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase)]
    private static partial Regex PipedDownload();

    [GeneratedRegex(@"\b(?:ba|da|z|a)?sh\b[^\n]*?(?:<\(|\$\(|`)\s*(?:curl|wget)\b", RegexOptions.CultureInvariant | RegexOptions.IgnoreCase)]
    private static partial Regex SubstitutedDownload();
}
