using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Firewall;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// Blocks from SSH at the firewall (D003): the rules go in before the row is saved, every block
/// ends, an ended block comes out and a missing rule is put back by the sweep, and nothing the
/// never-block rules protect is ever touched. Every block and unblock is audited.
/// </summary>
public sealed class SshBlocksTests : IAsyncLifetime
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_800_000_000_000));
    private readonly SshGuardFirewall _firewall = new();
    private readonly SshPorts _sshd = new([22]);
    private readonly SshFacts _facts = new();
    private readonly Guid _user = Guid.NewGuid();
    private TestDatabase _database = null!;
    private SshBlocks _blocks = null!;

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        _blocks = new SshBlocks(
            _database.Contexts,
            _firewall,
            _sshd,
            _facts,
            new AuditLog(_database.Contexts, _clock, new Redactor()),
            _clock,
            NullLogger<SshBlocks>.Instance);
    }

    public async ValueTask DisposeAsync()
    {
        _blocks.Dispose();
        await _database.DisposeAsync();
    }

    private Task<BlockSshAddressResult> BlockAsync(string address, int? minutes = 60) =>
        _blocks.BlockAsync(new BlockSshAddressRequest(address, minutes), 60, new SshBlockActor("maria", _user), caller: null, Cancel);

    private async Task<List<Data.AuditEvent>> AuditAsync(string action)
    {
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        return await db.AuditEvents.AsNoTracking().Where(e => e.Action == action).ToListAsync(Cancel);
    }

    [Fact]
    public async Task A_block_denies_every_sshd_port_to_the_address_saves_when_it_ends_and_is_audited()
    {
        _sshd.Ports = [22, 2222];

        var result = await BlockAsync("198.51.100.24", minutes: 90);

        Assert.Empty(result.Problems);
        var blocked = Assert.IsType<SshBlockInfo>(result.Blocked);
        Assert.Equal("198.51.100.24", blocked.Address);
        Assert.Equal([22, 2222], blocked.Ports);
        Assert.Equal(1_800_000_000_000 + (90 * 60_000), blocked.ExpiresAtUnixMs);
        Assert.Equal("maria", blocked.CreatedBy);
        Assert.False(blocked.Automatic);
        Assert.Equal(["198.51.100.24/32 22,2222"], _firewall.Blocks);
        var audit = Assert.Single(await AuditAsync(SshBlocks.AuditBlock));
        Assert.Equal((AuditResult.Success, "198.51.100.24/32", _user), (audit.Result, audit.Target, audit.ActorUserId));
        Assert.Equivalent(new[] { blocked }, await _blocks.ListAsync(Cancel), strict: true);
    }

    [Fact]
    public async Task An_ipv6_address_blocks_its_whole_64()
    {
        var result = await BlockAsync("2001:db8:1:2::99");

        Assert.Equal("2001:db8:1:2::/64", result.Blocked?.Address);
        Assert.Equal(["2001:db8:1:2::/64 22"], _firewall.Blocks);
    }

    [Theory]
    [InlineData("1.2.3.4; reboot")]
    [InlineData("-1.2.3.4")]
    [InlineData("1.2.3.4 comment x")]
    [InlineData("1.2.3.4\" accept")]
    [InlineData("1.2.3.4\n5.6.7.8")]
    [InlineData("1.2.3.4\0")]
    [InlineData("example.com")]
    [InlineData("'; DROP TABLE SshBlocks; --")]
    [InlineData("")]
    public async Task Anything_but_a_plain_address_is_refused_before_the_firewall_is_touched(string address)
    {
        var result = await BlockAsync(address);

        Assert.NotEmpty(result.Problems);
        Assert.Equal(0, _firewall.Calls);
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Empty(await db.SshBlocks.ToListAsync(Cancel));
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-5)]
    [InlineData(SshBlocks.MaxBlockMinutes + 1)]
    public async Task A_block_lasts_one_minute_to_thirty_days(int minutes)
    {
        var result = await BlockAsync("198.51.100.24", minutes);

        Assert.Contains("1 to", Assert.Single(result.Problems), StringComparison.Ordinal);
        Assert.Equal(0, _firewall.Calls);
    }

    [Fact]
    public async Task An_address_the_never_block_rules_protect_is_refused_and_the_refusal_audited()
    {
        _facts.Value = _facts.Value with { Apps = [IpKey.FromAddress(IPAddress.Parse("203.0.113.50"))] };

        var result = await BlockAsync("203.0.113.50");

        Assert.Contains("connected from", Assert.Single(result.Problems), StringComparison.Ordinal);
        Assert.Equal(0, _firewall.Calls);
        Assert.Equal(AuditResult.Denied, Assert.Single(await AuditAsync(SshBlocks.AuditBlock)).Result);
    }

    [Fact]
    public async Task The_person_blocking_cannot_block_themselves()
    {
        var caller = IpKey.FromAddress(IPAddress.Parse("198.51.100.24"));

        var result = await _blocks.BlockAsync(new BlockSshAddressRequest("198.51.100.24"), 60, new SshBlockActor("maria", _user), caller, Cancel);

        Assert.Contains("your own address", Assert.Single(result.Problems), StringComparison.Ordinal);
    }

    [Fact]
    public async Task When_the_firewall_refuses_nothing_is_saved()
    {
        _firewall.Refusal = "The firewall is off, so a block would do nothing.";

        var result = await BlockAsync("198.51.100.24");

        Assert.Contains("firewall is off", Assert.Single(result.Problems), StringComparison.Ordinal);
        Assert.Empty(await _blocks.ListAsync(Cancel));
        Assert.Equal(AuditResult.Failed, Assert.Single(await AuditAsync(SshBlocks.AuditBlock)).Result);
    }

    [Fact]
    public async Task Without_sshds_ports_nothing_is_blocked()
    {
        _sshd.Ports = [];

        var result = await BlockAsync("198.51.100.24");

        Assert.Contains("which port", Assert.Single(result.Problems), StringComparison.Ordinal);
        Assert.Equal(0, _firewall.Calls);
    }

    [Fact]
    public async Task Unblocking_takes_the_rules_out_then_the_row()
    {
        var blocked = (await BlockAsync("198.51.100.24")).Blocked!;

        Assert.Empty(await _blocks.UnblockAsync(blocked.Id, new SshBlockActor("maria", _user), Cancel));

        Assert.Empty(_firewall.Blocks);
        Assert.Empty(await _blocks.ListAsync(Cancel));
        Assert.Equal(AuditResult.Success, Assert.Single(await AuditAsync(SshBlocks.AuditUnblock)).Result);
        Assert.Equal(["There is no such block."], await _blocks.UnblockAsync(blocked.Id, new SshBlockActor("maria", _user), Cancel));
    }

    [Fact]
    public async Task An_unblock_the_firewall_refuses_keeps_the_block()
    {
        var blocked = (await BlockAsync("198.51.100.24")).Blocked!;
        _firewall.Refusal = "ufw failed";

        var problems = await _blocks.UnblockAsync(blocked.Id, new SshBlockActor("maria", _user), Cancel);

        Assert.Contains("block stays", Assert.Single(problems), StringComparison.Ordinal);
        Assert.Single(await _blocks.ListAsync(Cancel));
    }

    [Fact]
    public async Task The_sweep_takes_out_an_ended_block_and_puts_back_a_missing_rule()
    {
        await BlockAsync("198.51.100.24", minutes: 10);
        await BlockAsync("198.51.100.25", minutes: 120);
        _firewall.Blocks.Remove("198.51.100.25/32 22");
        _clock.Advance(TimeSpan.FromMinutes(10));

        var changed = await _blocks.SweepAsync(Cancel);

        Assert.Equal(2, changed);
        Assert.Equal(["198.51.100.25/32 22"], _firewall.Blocks);
        Assert.Equal(["198.51.100.25"], (await _blocks.ListAsync(Cancel)).Select(b => b.Address));
        var unblocked = Assert.Single(await AuditAsync(SshBlocks.AuditUnblock));
        Assert.Equal("198.51.100.24/32", unblocked.Target);
    }

    [Fact]
    public async Task A_sweep_the_firewall_refuses_keeps_the_ended_row_for_the_next_one()
    {
        await BlockAsync("198.51.100.24", minutes: 10);
        _clock.Advance(TimeSpan.FromMinutes(11));
        _firewall.Refusal = "The firewall is off";

        Assert.Equal(0, await _blocks.SweepAsync(Cancel));
        _firewall.Refusal = null;
        Assert.Equal(1, await _blocks.SweepAsync(Cancel));

        Assert.Empty(_firewall.Blocks);
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Empty(await db.SshBlocks.ToListAsync(Cancel));
    }

    [Fact]
    public async Task Blocking_again_after_sshd_moved_takes_the_old_ports_out()
    {
        await BlockAsync("198.51.100.24");
        _sshd.Ports = [2222];

        await BlockAsync("198.51.100.24");

        Assert.Equal(["198.51.100.24/32 2222"], _firewall.Blocks);
        Assert.Single(await _blocks.ListAsync(Cancel));
    }

    [Fact]
    public async Task Auto_block_blocks_strangers_for_the_first_step_and_leaves_the_protected_alone()
    {
        _facts.Value = _facts.Value with { SignedIn = [IpKey.FromAddress(IPAddress.Parse("198.51.100.30"))] };
        SshFlagged Flagged(string address) => new(IpKey.FromAddress(IPAddress.Parse(address)).Visitor, IPAddress.Parse(address), 12, 1_800_000_000_000);

        var blocked = await _blocks.AutoBlockAsync([Flagged("198.51.100.24"), Flagged("10.0.0.9"), Flagged("198.51.100.30")], new AutoBlockSettings(true, [], 45, 1000, [45, 1440]), Cancel);

        Assert.Equal(["198.51.100.24"], blocked.Select(b => b.Flagged.Address.ToString()));
        Assert.Equal(1_800_000_000_000 + (45 * 60_000), Assert.Single(blocked).ExpiresAt);
        var row = Assert.Single(await _blocks.ListAsync(Cancel));
        Assert.True(row.Automatic);
        Assert.Null(row.CreatedBy);
        Assert.Equal("Guessed 12 SSH passwords", row.Reason);
        Assert.Equal(1_800_000_000_000 + (45 * 60_000), row.ExpiresAtUnixMs);
        Assert.Equal(["198.51.100.24/32 22"], _firewall.Blocks);
    }
}
