using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T034: the AutoBlockLadder migration on a database from before it. The history table comes empty,
/// blocks already in force keep working (listed, written to blocked.conf, counted as no offence),
/// and the block length an Owner saved becomes the first step of the ladder.
/// </summary>
public sealed class AutoBlockLadderMigrationTests : IAsyncLifetime
{
    private const string Before = "20261208060311_SshSignIns";

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(1_794_996_000_000));

    private readonly NginxKit _kit = new();

    private TestDatabase _database = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        await _kit.SetUpAsync();
    }

    public async ValueTask DisposeAsync()
    {
        _kit.Dispose();
        await _database.DisposeAsync();
    }

    /// <summary>Puts the database back to just before the migration, with a saved length and blocks in force, then migrates again.</summary>
    private async Task MigrateFromBeforeAsync(int savedMinutes)
    {
        var now = _clock.GetUtcNow().ToUnixTimeMilliseconds();
        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            db.TrafficSettings.Add(new TrafficSetting { AutoBlockEnabled = true, AutoBlockMinutes = 1 });
            db.BlockedAddresses.Add(new BlockedAddress { Network = "198.51.100.7", Reason = "Scan on app", Automatic = true, CreatedAt = now - 60_000, ExpiresAt = now + 3_600_000 });
            db.SshBlocks.Add(new SshBlock { Network = "203.0.113.9/32", Ports = "[22]", Reason = "Guessed 12 SSH passwords", Automatic = true, CreatedAt = now - 60_000, ExpiresAt = now + 3_600_000 });
            await db.SaveChangesAsync(Cancel);
            await db.GetService<IMigrator>().MigrateAsync(Before, cancellationToken: Cancel);
            Assert.DoesNotContain(await db.Database.GetAppliedMigrationsAsync(Cancel), id => id.EndsWith("_AutoBlockLadder", StringComparison.Ordinal));
            // The length as an Owner saved it before the ladder; a parameter, as every value in SQL.
            await db.Database.ExecuteSqlAsync($"UPDATE \"TrafficSettings\" SET \"AutoBlockMinutes\" = {savedMinutes}", Cancel);
        }

        await using (var db = await _database.Contexts.CreateDbContextAsync(Cancel))
        {
            await db.Database.MigrateAsync(Cancel);
        }
    }

    [Fact]
    public async Task The_history_table_comes_empty_and_blocks_in_force_keep_working()
    {
        await MigrateFromBeforeAsync(120);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        Assert.Empty(await db.Database.GetPendingMigrationsAsync(Cancel));
        Assert.Equal(0, await db.BlockHistory.CountAsync(Cancel));

        using var blocks = new AddressBlocks(_database.Contexts, new BlockList(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<BlockList>.Instance), _clock, NullLogger<AddressBlocks>.Instance);
        var listed = Assert.Single(await blocks.ListAsync(Cancel));
        Assert.Equal(("198.51.100.7", true, 0), (listed.Network, listed.Automatic, listed.Offence));
        Assert.Empty(listed.Earlier!);
        Assert.True((await blocks.SyncAsync(Cancel)).Applied);
        Assert.Contains("198.51.100.7 1;", _kit.Machine.Text(_kit.Layout.BlockListFile)!, StringComparison.Ordinal);
        Assert.Equal("203.0.113.9/32", (await db.SshBlocks.SingleAsync(Cancel)).Network);

        // The block from before counts as no offence: the address's next one is the first.
        var next = await BlockHistoryStore.NextOffencesAsync(db, BlockSource.Nginx, ["198.51.100.7"], _clock, 30, Cancel);
        Assert.Equal(1, next["198.51.100.7"]);
    }

    [Theory]
    [InlineData(120, "[120,1440,10080]")]
    [InlineData(60, "[60,1440,10080]")]
    [InlineData(1440, "[1440,10080]")]
    [InlineData(2880, "[2880,10080]")]
    [InlineData(10080, "[10080]")]
    [InlineData(43200, "[43200]")]
    [InlineData(0, "[0]")]
    public async Task The_saved_length_becomes_the_first_step(int savedMinutes, string steps)
    {
        await MigrateFromBeforeAsync(savedMinutes);

        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        var row = await db.TrafficSettings.AsNoTracking().SingleAsync(Cancel);
        Assert.Equal((steps, 30, savedMinutes), (row.AutoBlockSteps, row.AutoBlockLookbackDays, row.AutoBlockMinutes));
        var settings = TrafficMapper.ToAutoBlock(row);
        Assert.Equal(savedMinutes, BlockLadder.StepsOf(settings)[0]);
    }
}
