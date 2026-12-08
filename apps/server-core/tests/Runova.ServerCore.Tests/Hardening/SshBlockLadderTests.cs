using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Audit;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// T034: SSH auto-blocks follow the same ladder as nginx, counted on their own, and an SSH block
/// lasts at most 30 days even when the step is longer or for good. Letting in keeps the count,
/// forgiving resets it.
/// </summary>
public sealed class SshBlockLadderTests : IAsyncLifetime
{
    private const string Guesser = "198.51.100.24";

    private static readonly AutoBlockSettings _ladder = new(true, [AttackKind.Scan], 60, 1000, [60, 1440, 10080], 30);

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_800_000_000_000));
    private readonly SshGuardFirewall _firewall = new();
    private readonly SshFacts _facts = new();
    private readonly Guid _user = Guid.NewGuid();
    private TestDatabase _database = null!;
    private SshBlocks _blocks = null!;

    private long Now => _clock.GetUtcNow().ToUnixTimeMilliseconds();

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        _blocks = new SshBlocks(
            _database.Contexts,
            _firewall,
            new SshPorts([22]),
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

    private static SshFlagged Flagged(string address) =>
        new(IpKey.FromAddress(IPAddress.Parse(address)).Visitor, IPAddress.Parse(address), 12, 1_800_000_000_000);

    private async Task<SshAutoBlocked> GuessAsync(AutoBlockSettings? ladder = null) =>
        Assert.Single(await _blocks.AutoBlockAsync([Flagged(Guesser)], ladder ?? _ladder, Cancel));

    private async Task<SshBlockInfo> ListedAsync() => Assert.Single(await _blocks.ListAsync(Cancel));

    private async Task<List<BlockHistory>> HistoryAsync()
    {
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        return await db.BlockHistory.AsNoTracking().OrderBy(h => h.Id).ToListAsync(Cancel);
    }

    [Fact]
    public async Task A_guesser_that_comes_back_is_blocked_for_the_next_step()
    {
        var first = await GuessAsync();
        Assert.Equal(Now + (60 * 60_000L), first.ExpiresAt);
        _clock.Advance(TimeSpan.FromMinutes(61));
        await _blocks.SweepAsync(Cancel);

        var second = await GuessAsync();

        Assert.Equal(Now + (1440 * 60_000L), second.ExpiresAt);
        var row = await ListedAsync();
        Assert.Equal(2, row.Offence);
        var earlier = Assert.Single(row.Earlier!);
        Assert.Equal((1, "Guessed 12 SSH passwords", (AttackKind?)null), (earlier.Offence, earlier.Reason, earlier.Kind));
        Assert.All(await HistoryAsync(), h => Assert.Equal((BlockSource.Ssh, "198.51.100.24/32"), (h.Source, h.Network)));
    }

    [Fact]
    public async Task A_permanent_or_longer_step_blocks_ssh_for_thirty_days()
    {
        var blocked = await GuessAsync(_ladder with { Steps = [BlockLadder.ForGood] });

        Assert.Equal(Now + (SshBlocks.MaxBlockMinutes * 60_000L), blocked.ExpiresAt);
        Assert.Equal(Now + (SshBlocks.MaxBlockMinutes * 60_000L), (await ListedAsync()).ExpiresAtUnixMs);
    }

    [Fact]
    public async Task Nginx_blocks_do_not_count_toward_ssh_offences()
    {
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            BlockHistoryStore.Add(db, BlockSource.Nginx, "198.51.100.24/32", AttackKind.Scan, "Scan on app", 1, Now - 60_000, Now - 1);
            BlockHistoryStore.Add(db, BlockSource.Nginx, Guesser, AttackKind.Scan, "Scan on app", 1, Now - 60_000, Now - 1);
            await db.SaveChangesAsync(Cancel);
        }

        Assert.Equal(Now + (60 * 60_000L), (await GuessAsync()).ExpiresAt);
    }

    [Fact]
    public async Task Letting_a_guesser_in_keeps_the_count_and_forgiving_resets_it()
    {
        await GuessAsync();
        Assert.Empty(await _blocks.UnblockAsync((await ListedAsync()).Id, new SshBlockActor("maria", _user), forgive: false, Cancel));
        Assert.Equal(Now, Assert.Single(await HistoryAsync()).EndedAt);

        Assert.Equal(Now + (1440 * 60_000L), (await GuessAsync()).ExpiresAt);
        Assert.Empty(await _blocks.UnblockAsync((await ListedAsync()).Id, new SshBlockActor("maria", _user), forgive: true, Cancel));

        Assert.All(await HistoryAsync(), h => Assert.NotNull(h.ForgivenAt));
        Assert.Equal(Now + (60 * 60_000L), (await GuessAsync()).ExpiresAt);
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Single(await db.AuditEvents.AsNoTracking().Where(e => e.Action == SshBlocks.AuditForgive).ToListAsync(Cancel));
    }

    [Fact]
    public async Task A_block_by_hand_has_no_offence_but_shows_the_earlier_ones()
    {
        await GuessAsync();
        _clock.Advance(TimeSpan.FromMinutes(61));
        await _blocks.SweepAsync(Cancel);

        var manual = await _blocks.BlockAsync(new BlockSshAddressRequest(Guesser, 30), 60, new SshBlockActor("maria", _user), caller: null, Cancel);

        Assert.Equal(0, manual.Blocked!.Offence);
        var listed = await ListedAsync();
        Assert.Equal(0, listed.Offence);
        Assert.Single(listed.Earlier!);
    }
}
