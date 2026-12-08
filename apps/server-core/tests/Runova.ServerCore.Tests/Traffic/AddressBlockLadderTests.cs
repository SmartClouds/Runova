using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T034: nginx auto-blocks follow the ladder. Each one is kept in the history after the block goes,
/// so an address that comes back is blocked for the next step; letting it in keeps the count,
/// forgiving resets it, and history past the lookback is pruned.
/// </summary>
public sealed class AddressBlockLadderTests : IAsyncLifetime
{
    private const string Attacker = "198.51.100.7";

    private static readonly AutoBlockSettings _ladder = new(true, [AttackKind.Scan, AttackKind.Injection], 60, 1000, [60, 1440, 10080], 30);

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_794_996_000_000));

    private readonly NginxKit _kit = new();

    private TestDatabase _database = null!;

    private AddressBlocks _blocks = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static IpKey Key(string address) => IpKey.FromAddress(IPAddress.Parse(address));

    private long Now => _clock.GetUtcNow().ToUnixTimeMilliseconds();

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        await _kit.SetUpAsync();
        _blocks = new AddressBlocks(_database.Contexts, new BlockList(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<BlockList>.Instance), _clock, NullLogger<AddressBlocks>.Instance);
    }

    public async ValueTask DisposeAsync()
    {
        _blocks.Dispose();
        _kit.Dispose();
        await _database.DisposeAsync();
    }

    private async Task<AutoBlocked> AttackAsync(AttackKind kind = AttackKind.Scan, AutoBlockSettings? settings = null) =>
        Assert.Single(await _blocks.AutoBlockAsync([new AutoBlockCandidate(Key(Attacker), kind, "app", "app.example.com")], settings ?? _ladder, [], Cancel));

    private async Task<BlockedAddressInfo> ListedAsync() => Assert.Single(await _blocks.ListAsync(Cancel));

    private async Task<List<BlockHistory>> HistoryAsync()
    {
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        return await db.BlockHistory.AsNoTracking().OrderBy(h => h.Id).ToListAsync(Cancel);
    }

    [Fact]
    public async Task A_first_offence_is_blocked_for_the_first_step_and_kept_in_the_history()
    {
        var blocked = await AttackAsync();

        Assert.Equal(Now + (60 * 60_000L), blocked.ExpiresAt);
        var row = await ListedAsync();
        Assert.Equal((1, 0), (row.Offence, row.Earlier!.Length));
        var history = Assert.Single(await HistoryAsync());
        Assert.Equal(
            (Attacker, BlockSource.Nginx, (AttackKind?)AttackKind.Scan, "Scan on app.example.com", 1, Now, (long?)(Now + (60 * 60_000L)), (long?)null),
            (history.Network, history.Source, history.Kind, history.Reason, history.Offence, history.StartedAt, history.EndedAt, history.ForgivenAt));
    }

    [Fact]
    public async Task An_address_that_comes_back_after_its_block_ran_out_is_blocked_for_the_next_step()
    {
        var first = Now;
        await AttackAsync();
        _clock.Advance(TimeSpan.FromMinutes(61));
        await _blocks.PruneExpiredAsync(Cancel);

        var blocked = await AttackAsync(AttackKind.Injection);

        Assert.Equal(Now + (1440 * 60_000L), blocked.ExpiresAt);
        var row = await ListedAsync();
        Assert.Equal(2, row.Offence);
        var earlier = Assert.Single(row.Earlier!);
        Assert.Equal((1, "Scan on app.example.com", first, (long?)(first + (60 * 60_000L)), (AttackKind?)AttackKind.Scan), (earlier.Offence, earlier.Reason, earlier.StartedAtUnixMs, earlier.EndedAtUnixMs, earlier.Kind));
    }

    [Fact]
    public async Task Past_the_last_step_the_last_step_repeats_and_a_permanent_step_blocks_for_good()
    {
        var settings = _ladder with { Steps = [60, BlockLadder.ForGood] };
        await AttackAsync(settings: settings);
        _clock.Advance(TimeSpan.FromMinutes(61));

        var second = await AttackAsync(settings: settings);

        Assert.Null(second.ExpiresAt);
        Assert.Null((await ListedAsync()).ExpiresAtUnixMs);
        Assert.Contains($"{Attacker} 1;", _kit.Machine.Text(_kit.Layout.BlockListFile)!, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Just_letting_an_address_in_keeps_its_count()
    {
        await AttackAsync();
        var row = await ListedAsync();
        _clock.Advance(TimeSpan.FromMinutes(10));
        var letIn = Now;

        Assert.Equal(Attacker, await _blocks.UnblockAsync(row.Id, forgive: false, Cancel));

        Assert.Equal(letIn, Assert.Single(await HistoryAsync()).EndedAt);
        var again = await AttackAsync();
        Assert.Equal(Now + (1440 * 60_000L), again.ExpiresAt);
        Assert.Equal(2, (await ListedAsync()).Offence);
    }

    [Fact]
    public async Task Forgiving_an_address_resets_its_count()
    {
        await AttackAsync();
        _clock.Advance(TimeSpan.FromMinutes(61));
        await AttackAsync();
        var row = await ListedAsync();

        Assert.Equal(Attacker, await _blocks.UnblockAsync(row.Id, forgive: true, Cancel));

        Assert.All(await HistoryAsync(), h => Assert.Equal(Now, h.ForgivenAt));
        // Hit again inside the lookback, it starts at the first step.
        var again = await AttackAsync();
        Assert.Equal(Now + (60 * 60_000L), again.ExpiresAt);
        var listed = await ListedAsync();
        Assert.Equal((1, 0), (listed.Offence, listed.Earlier!.Length));
    }

    [Fact]
    public async Task A_block_that_began_before_the_lookback_no_longer_counts()
    {
        await AttackAsync();
        _clock.Advance(TimeSpan.FromDays(30));

        var again = await AttackAsync();

        Assert.Equal(Now + (60 * 60_000L), again.ExpiresAt);
    }

    [Fact]
    public async Task The_prune_drops_history_past_the_lookback_and_keeps_the_rest()
    {
        await AttackAsync();
        _clock.Advance(TimeSpan.FromDays(20));
        await _blocks.PruneExpiredAsync(Cancel);
        await AttackAsync();
        Assert.Equal(2, (await HistoryAsync()).Count);
        _clock.Advance(TimeSpan.FromDays(11));

        await _blocks.PruneExpiredAsync(Cancel);

        Assert.Equal(2, Assert.Single(await HistoryAsync()).Offence);
    }

    [Fact]
    public async Task A_block_made_by_hand_is_no_offence()
    {
        var manual = await _blocks.BlockAsync(new BlockAddressRequest(Attacker, Minutes: 5), "maria", null, Cancel);
        Assert.Equal(0, manual.Blocked!.Offence);
        await _blocks.UnblockAsync(manual.Blocked.Id, Cancel);

        var blocked = await AttackAsync();

        Assert.Equal(Now + (60 * 60_000L), blocked.ExpiresAt);
        Assert.Single(await HistoryAsync());
    }

    [Fact]
    public async Task Settings_without_steps_block_every_offence_for_their_minutes()
    {
        var fixedLength = new AutoBlockSettings(true, [AttackKind.Scan], 30, 1000);
        await AttackAsync(settings: fixedLength);
        _clock.Advance(TimeSpan.FromMinutes(31));

        var again = await AttackAsync(settings: fixedLength);

        Assert.Equal(Now + (30 * 60_000L), again.ExpiresAt);
        Assert.Equal(2, (await ListedAsync()).Offence);
    }
}
