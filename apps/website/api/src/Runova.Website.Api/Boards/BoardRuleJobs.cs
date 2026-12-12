using Hangfire;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Runs the rules a clock sets off: those on a schedule, and those around a card's due date. Each
/// takes its next time in the same transaction as its work, so one time is one run. After a pause
/// a schedule runs once and not once for every time it missed.
/// </summary>
internal sealed partial class BoardRulesJob(AppDbContext db, BoardWrites writes, BoardAutomation rules, TimeProvider time, ILogger<BoardRulesJob> logger)
{
    private const int Batch = 200;

    [DisableConcurrentExecution(timeoutInSeconds: 60)]
    public async Task RunAsync(CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var due = await db.BoardRules.AsNoTracking().Where(r => r.NextRunAt != null && r.NextRunAt <= now)
            .OrderBy(r => r.NextRunAt).Take(Batch).ToListAsync(cancellationToken);
        foreach (var rule in due)
        {
            try
            {
                await ScheduledAsync(rule, now, cancellationToken);
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                // On to its next time, or a rule that can not run would be tried again every minute.
                LogFailed(logger, rule.Id, e);
                db.ChangeTracker.Clear();
                await SkipAsync(rule, now, cancellationToken);
            }

            db.ChangeTracker.Clear();
        }

        await AroundDueDatesAsync(now, cancellationToken);
    }

    private async Task ScheduledAsync(BoardRule rule, DateTimeOffset now, CancellationToken cancellationToken)
    {
        await using var write = await writes.BeginForClockAsync(rule.BoardId, cancellationToken);
        if (write is null)
        {
            await SkipAsync(rule, now, cancellationToken);
            return;
        }

        // It may have been changed, turned off or run while this waited for the board.
        if (await db.BoardRules.SingleOrDefaultAsync(r => r.Id == rule.Id && r.NextRunAt == rule.NextRunAt, cancellationToken) is not { } mine)
        {
            return;
        }

        mine.NextRunAt = RuleSchedule.Next(mine.Definition.Trigger, now, mine.NextRunAt);
        await rules.StartAsync(write, mine, card: null);
        await write.CommitAsync();
    }

    private Task<int> SkipAsync(BoardRule rule, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var next = RuleSchedule.Next(rule.Definition.Trigger, now, rule.NextRunAt);
        return db.BoardRules.Where(r => r.Id == rule.Id && r.NextRunAt == rule.NextRunAt)
            .ExecuteUpdateAsync(r => r.SetProperty(x => x.NextRunAt, next), cancellationToken);
    }

    private async Task AroundDueDatesAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        var found = await (
            from rule in db.BoardRules
            where rule.CheckedAt != null && rule.CheckedAt < now
            join card in db.Cards on rule.BoardId equals card.BoardId
            where card.DueAt != null && card.CompletedAt == null && card.ArchivedAt == null && !card.IsTemplate
            let at = card.DueAt!.Value.AddMinutes(rule.AroundDue!.Value)
            where at > rule.CheckedAt && at <= now && db.BoardLists.Any(l => l.Id == card.ListId && l.ArchivedAt == null)
            orderby rule.BoardId, rule.Id, card.Id
            select new { rule.BoardId, RuleId = rule.Id, CardId = card.Id }).ToListAsync(cancellationToken);
        foreach (var board in found.GroupBy(f => f.BoardId))
        {
            try
            {
                await using var write = await writes.BeginForClockAsync(board.Key, cancellationToken);
                if (write is null)
                {
                    continue;
                }

                var mine = await db.BoardRules.Where(r => r.BoardId == board.Key && r.CheckedAt != null && r.CheckedAt < now).ToDictionaryAsync(r => r.Id, cancellationToken);
                foreach (var pair in board)
                {
                    // Completed, archived or moved away since it was found: then it is not late any more.
                    if (mine.TryGetValue(pair.RuleId, out var rule)
                        && await db.Cards.SingleOrDefaultAsync(c => c.Id == pair.CardId && c.BoardId == board.Key, cancellationToken) is { ArchivedAt: null, CompletedAt: null } card)
                    {
                        await rules.StartAsync(write, rule, card);
                    }
                }

                foreach (var rule in mine.Values)
                {
                    rule.CheckedAt = now;
                }

                await write.CommitAsync();
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                LogFailed(logger, board.First().RuleId, e);
            }
            finally
            {
                db.ChangeTracker.Clear();
            }
        }

        await db.BoardRules.Where(r => r.CheckedAt != null && r.CheckedAt < now).ExecuteUpdateAsync(r => r.SetProperty(x => x.CheckedAt, now), cancellationToken);
    }

    [LoggerMessage(Level = LogLevel.Error, Message = "Board rule {RuleId} could not run")]
    private static partial void LogFailed(ILogger logger, long ruleId, Exception exception);
}

/// <summary>Forgets what rules did more than a month ago.</summary>
internal sealed class BoardRuleRunsPurgeJob(AppDbContext db, TimeProvider time)
{
    public static readonly TimeSpan Kept = TimeSpan.FromDays(30);

    public Task RunAsync(CancellationToken cancellationToken)
    {
        var before = time.GetUtcNow() - Kept;
        return db.BoardRuleRuns.Where(r => r.At < before).ExecuteDeleteAsync(cancellationToken);
    }
}
