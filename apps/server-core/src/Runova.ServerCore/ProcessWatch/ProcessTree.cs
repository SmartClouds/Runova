namespace Runova.ServerCore.ProcessWatch;

/// <summary>
/// The parent and child links of one process table (T038). A scope is a container (its full id) or
/// the host (null). A container's processes whose parent is outside it were started by Docker:
/// the oldest is the container's main process, the others are docker exec and healthchecks.
/// </summary>
internal sealed class ProcessTree
{
    private static readonly IReadOnlyList<ProcEntry> _none = [];

    private readonly Dictionary<int, ProcEntry> _byPid;
    private readonly Dictionary<int, List<ProcEntry>> _children;
    private readonly Dictionary<string, ProcEntry> _mains;

    private ProcessTree(IReadOnlyList<ProcEntry> processes)
    {
        Processes = processes;
        _byPid = [];
        foreach (var process in processes)
        {
            _byPid.TryAdd(process.Pid, process);
        }

        _children = [];
        foreach (var process in _byPid.Values)
        {
            if (process.ParentPid != process.Pid && _byPid.ContainsKey(process.ParentPid))
            {
                if (!_children.TryGetValue(process.ParentPid, out var list))
                {
                    _children[process.ParentPid] = list = [];
                }

                list.Add(process);
            }
        }

        foreach (var list in _children.Values)
        {
            list.Sort((a, b) => a.Pid.CompareTo(b.Pid));
        }

        _mains = [];
        foreach (var process in _byPid.Values.Where(p => p.ContainerId is not null && !ParentInScope(p)))
        {
            if (!_mains.TryGetValue(process.ContainerId!, out var main)
                || process.StartTicks < main.StartTicks
                || (process.StartTicks == main.StartTicks && process.Pid < main.Pid))
            {
                _mains[process.ContainerId!] = process;
            }
        }
    }

    public IReadOnlyList<ProcEntry> Processes { get; }

    /// <summary>Every container that has a process, in id order.</summary>
    public IEnumerable<string> Containers => _mains.Keys.Order(StringComparer.Ordinal);

    public static ProcessTree Build(IReadOnlyList<ProcEntry> processes)
    {
        ArgumentNullException.ThrowIfNull(processes);
        return new ProcessTree(processes);
    }

    public ProcEntry? Get(int pid) => _byPid.GetValueOrDefault(pid);

    public ProcEntry? ParentOf(ProcEntry process) =>
        process.ParentPid != process.Pid ? _byPid.GetValueOrDefault(process.ParentPid) : null;

    public IReadOnlyList<ProcEntry> ChildrenOf(ProcEntry process) => _children.GetValueOrDefault(process.Pid) ?? _none;

    /// <summary>Whether the parent runs in the same container (or both on the host).</summary>
    public bool ParentInScope(ProcEntry process) =>
        ParentOf(process) is { } parent && string.Equals(parent.ContainerId, process.ContainerId, StringComparison.Ordinal);

    public ProcEntry? MainOf(string containerId) => _mains.GetValueOrDefault(containerId);

    public bool IsMain(ProcEntry process) =>
        process.ContainerId is { } container && MainOf(container) is { } main && main.Pid == process.Pid;

    /// <summary>The processes of a container, or of the host for null, in PID order.</summary>
    public IReadOnlyList<ProcEntry> InScope(string? containerId) =>
        [.. Processes.Where(p => string.Equals(p.ContainerId, containerId, StringComparison.Ordinal)).OrderBy(p => p.Pid)];

    /// <summary>The process's parents in its own scope, nearest first.</summary>
    public IEnumerable<ProcEntry> AncestorsInScope(ProcEntry process)
    {
        var seen = new HashSet<int> { process.Pid };
        var current = process;
        while (ParentInScope(current) && ParentOf(current) is { } parent && seen.Add(parent.Pid))
        {
            yield return parent;
            current = parent;
        }
    }

    /// <summary>The process and everything under it.</summary>
    public IEnumerable<ProcEntry> Subtree(ProcEntry process)
    {
        var seen = new HashSet<int>();
        var stack = new Stack<ProcEntry>();
        stack.Push(process);
        while (stack.Count > 0)
        {
            var next = stack.Pop();
            if (!seen.Add(next.Pid))
            {
                continue;
            }

            yield return next;
            foreach (var child in ChildrenOf(next))
            {
                stack.Push(child);
            }
        }
    }
}
