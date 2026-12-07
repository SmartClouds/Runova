using System.Net;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>The firewall as the SSH guard sees it: blocks kept as "network ports" lines.</summary>
internal sealed class SshGuardFirewall : IFirewallGuard
{
    public List<string> Blocks { get; } = [];

    public string? Refusal { get; set; }

    public int Calls { get; private set; }

    public FirewallBackendKind Backend { get; set; } = FirewallBackendKind.Ufw;

    public bool Active { get; set; } = true;

    public Task<FirewallStatus> StatusAsync(CancellationToken cancellationToken) => Task.FromResult(new FirewallStatus(
        Backend,
        Backend != FirewallBackendKind.None,
        Active,
        FirewallPolicy.Deny,
        FirewallPolicy.Allow,
        true,
        [],
        [],
        new SshPortsInfo([22]),
        120,
        0));

    public Task<int> ApplyGuardAsync(IReadOnlyCollection<FirewallGuardBlock> blocks, bool add, CancellationToken cancellationToken)
    {
        Calls++;
        if (Refusal is { } refusal)
        {
            throw new FirewallRefusedException(refusal);
        }

        var changed = 0;
        foreach (var text in blocks.Select(b => $"{b.Network} {string.Join(',', b.Ports)}"))
        {
            if (add && !Blocks.Contains(text))
            {
                Blocks.Add(text);
                changed++;
            }
            else if (!add && Blocks.Remove(text))
            {
                changed++;
            }
        }

        return Task.FromResult(changed);
    }
}

internal sealed class SshPorts(int[] ports) : ISshdSettings
{
    public int[] Ports { get; set; } = ports;

    public Task<SshPortsInfo> ReadAsync(CancellationToken cancellationToken) => Task.FromResult(new SshPortsInfo(Ports));
}

internal sealed class SshFacts : ISshNeverBlockSource
{
    public SshNeverBlockFacts Value { get; set; } = new([], [], [], []);

    public Task<SshNeverBlockFacts> FactsAsync(IpKey? caller, CancellationToken cancellationToken) =>
        Task.FromResult(Value with { Caller = caller });
}

/// <summary>sshd's log: what was appended since a position, each event's index its position.</summary>
internal sealed class FakeSshLog : ISshLog
{
    public List<SshEvent> Events { get; } = [];

    public List<SshLogPosition> Asked { get; } = [];

    public string? Problem { get; set; }

    public int BatchSize { get; set; } = int.MaxValue;

    public Task<SshLogBatch> ReadAsync(SshLogPosition position, CancellationToken cancellationToken)
    {
        Asked.Add(position);
        var from = (int)position.Offset;
        var batch = Events.Skip(from).Take(BatchSize).ToList();
        var next = position with { File = "/fake", Offset = from + batch.Count };
        return Task.FromResult(new SshLogBatch(batch, next, next.Offset < Events.Count, Problem));
    }

    public void Fail(string address, string? user, long atUnixMs, int count = 1)
    {
        for (var i = 0; i < count; i++)
        {
            Events.Add(new SshEvent(SshEventKind.FailedPassword, IPAddress.Parse(address), 40000 + i, user, false, "password", atUnixMs));
        }
    }

    public void Accept(string address, string user, long atUnixMs) =>
        Events.Add(new SshEvent(SshEventKind.Accepted, IPAddress.Parse(address), 40000, user, false, "publickey", atUnixMs));
}

internal sealed class FakePasswordPolicy : ISshPasswordPolicy
{
    public bool? Accepted { get; set; } = true;

    public Task<bool?> PasswordsAcceptedAsync(CancellationToken cancellationToken) => Task.FromResult(Accepted);
}
