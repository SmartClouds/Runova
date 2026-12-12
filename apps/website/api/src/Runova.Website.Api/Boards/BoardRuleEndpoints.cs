using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Http;
using Runova.Website.Api.Paging;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Paging;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>A board's rules and buttons (E140): its admins make them, and anyone who can change the board presses the buttons.</summary>
internal static class BoardRuleEndpoints
{
    private const string Missing = "rule";

    public static RouteGroupBuilder MapBoardRules(this RouteGroupBuilder api)
    {
        api.MapGet("/boards/{id:long}/rules", ListAsync);
        api.MapPost("/boards/{id:long}/rules", CreateAsync).WithMetadata(Idempotent.Instance);
        api.MapPatch("/board-rules/{id:long}", PatchAsync).Accepts<BoardRulePatch>("application/merge-patch+json");
        api.MapDelete("/board-rules/{id:long}", DeleteAsync);
        api.MapGet("/board-rules/{id:long}/runs", RunsAsync);
        api.MapPost("/board-rules/{id:long}/runs", RunAsync);
        return api;
    }

    private static Task<long?> BoardOfAsync(AppDbContext db, long ruleId) =>
        db.BoardRules.Where(r => r.Id == ruleId).Select(r => (long?)r.BoardId).SingleOrDefaultAsync();

    private static async Task<Results<Ok<BoardRuleListDto>, ProblemHttpResult>> ListAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardAutomation automation)
    {
        var grant = await grants.FindAsync(http.Me(), id, http.RequestAborted);
        if (BoardProblems.Refusal(grant, BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        var rules = await db.BoardRules.AsNoTracking().Where(r => r.BoardId == id).OrderBy(r => r.Id).ToListAsync(http.RequestAborted);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(new BoardRuleListDto(await ToDtosAsync(db, rules, await automation.TargetsAsync(grant!.Board, http.RequestAborted))));
    }

    private static async Task<Results<Created<BoardRuleDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, BoardRuleRequest request, HttpContext http, AppDbContext db, BoardWrites writes, BoardAutomation automation)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Manage);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        var targets = await automation.TargetsAsync(write.Board);
        var definition = RuleParts.Clean(new RuleDefinition(request.Trigger ?? new RulePart(), request.Conditions ?? [], request.Actions ?? []), targets, out var errors);
        var name = BoardChecks.Name(errors, "name", request.Name, BoardLimits.RuleName);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        if (await db.BoardRules.CountAsync(r => r.BoardId == id) >= BoardLimits.RulesPerBoard)
        {
            return BoardProblems.Full("rules", BoardLimits.RulesPerBoard);
        }

        var rule = new BoardRule { BoardId = id, Name = name, CreatedBy = write.ActorId, CreatedAt = write.Now };
        Set(rule, definition, request.Enabled ?? true, write.Now);
        db.BoardRules.Add(rule);
        write.Board.RulesRevision = write.Board.Revision;
        write.Log(BoardActions.RuleCreated, details: new { rule = name });
        await write.CommitAsync();
        return TypedResults.Created((string?)null, (await ToDtosAsync(db, [rule], targets))[0]);
    }

    private static async Task<Results<Ok<BoardRuleDto>, ValidationProblem, ProblemHttpResult>> PatchAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, BoardAutomation automation)
    {
        var (write, rule, problem) = await BeginAsync(id, BoardLevel.Manage, http, db, writes);
        if (write is null || rule is null)
        {
            return problem!;
        }

        await using var _ = write;
        var patch = await PatchFields.ReadAsync(http, "name", "enabled", "trigger", "conditions", "actions");
        var name = patch.Name("name", BoardLimits.RuleName);
        var enabled = patch.Has("enabled") ? patch.Flag("enabled") : rule.Enabled;
        var targets = await automation.TargetsAsync(write.Board);
        var definition = rule.Definition;
        if (patch.Has("trigger") || patch.Has("conditions") || patch.Has("actions"))
        {
            var given = new RuleDefinition(
                patch.Has("trigger") ? patch.Read<RulePart>("trigger") ?? new RulePart() : definition.Trigger,
                patch.Has("conditions") ? patch.Read<List<RulePart>>("conditions") ?? [] : definition.Conditions,
                patch.Has("actions") ? patch.Read<List<RulePart>>("actions") ?? [] : definition.Actions);
            definition = RuleParts.Clean(given, targets, out var errors);
            foreach (var (field, messages) in errors)
            {
                patch.Errors.TryAdd(field, messages);
            }
        }

        if (patch.Errors.Count > 0)
        {
            return ApiProblems.Invalid(patch.Errors);
        }

        rule.Name = name ?? rule.Name;
        if (!ReferenceEquals(definition, rule.Definition) || enabled != rule.Enabled)
        {
            Set(rule, definition, enabled, write.Now);
        }

        write.Board.RulesRevision = write.Board.Revision;
        write.Log(BoardActions.RuleUpdated, details: new { rule = rule.Name, enabled });
        await write.CommitAsync();
        return TypedResults.Ok((await ToDtosAsync(db, [rule], targets))[0]);
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, rule, problem) = await BeginAsync(id, BoardLevel.Manage, http, db, writes);
        if (write is null || rule is null)
        {
            return problem!;
        }

        await using var _ = write;
        db.BoardRules.Remove(rule);
        write.Board.RulesRevision = write.Board.Revision;
        write.Log(BoardActions.RuleDeleted, details: new { rule = rule.Name });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<Page<BoardRuleRunDto>>, ValidationProblem, ProblemHttpResult>> RunsAsync(
        long id, int? page, int? pageSize, HttpContext http, AppDbContext db, BoardGrants grants)
    {
        if (await BoardOfAsync(db, id) is not { } boardId || BoardProblems.Refusal(await grants.FindAsync(http.Me(), boardId), BoardLevel.Read) is not null)
        {
            return BoardProblems.No(Missing);
        }

        var request = PageRequest.Parse(page, pageSize, out var errors);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var all = db.BoardRuleRuns.AsNoTracking().Where(r => r.RuleId == id);
        var total = await all.CountAsync();
        var rows = await all.OrderByDescending(r => r.Id).Skip(request.Skip).Take(request.Size).ToListAsync();
        var names = await NamesAsync(db, rows.Select(r => r.ActorId));
        IReadOnlyList<BoardRuleRunDto> items = [.. rows.Select(r => BoardMapper.ToDto(r, NameOf(names, r.ActorId)))];
        var result = Page.Of(items, request, total);
        PageLinks.Set(http, result);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(result);
    }

    /// <summary>Presses a button.</summary>
    private static async Task<Results<Created<BoardRuleRunDto>, ValidationProblem, ProblemHttpResult>> RunAsync(
        long id, BoardRuleRunRequest request, HttpContext http, AppDbContext db, BoardWrites writes, BoardAutomation automation)
    {
        var (write, rule, problem) = await BeginAsync(id, BoardLevel.Write, http, db, writes);
        if (write is null || rule is null)
        {
            return problem!;
        }

        await using var _ = write;
        if (!rule.Enabled || !RuleTriggers.IsButton(rule.Trigger))
        {
            return ApiProblems.Of(ProblemTypes.Conflict, "This rule is not a button, or it is turned off.");
        }

        Card? card = null;
        if (rule.Trigger == RuleTriggers.CardButton)
        {
            if (request.CardId is not { } cardId)
            {
                return ApiProblems.Invalid("cardId", "Say which card the button is pressed on.");
            }

            card = await db.Cards.SingleOrDefaultAsync(c => c.Id == cardId && c.BoardId == write.Board.Id && c.ArchivedAt == null);
            if (card is null)
            {
                return BoardProblems.NoCard();
            }
        }

        if (await automation.StartAsync(write, rule, card) is not { } run)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, "This card does not meet the button's conditions, so nothing happened.");
        }

        await write.CommitAsync();
        return TypedResults.Created((string?)null, BoardMapper.ToDto(run, NameOf(await NamesAsync(db, [run.ActorId]), run.ActorId)));
    }

    private static async Task<(BoardWrite? Write, BoardRule? Rule, ProblemHttpResult? Problem)> BeginAsync(
        long ruleId, BoardLevel needed, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        if (await BoardOfAsync(db, ruleId) is not { } boardId)
        {
            return (null, null, BoardProblems.No(Missing));
        }

        var begun = await writes.BeginAsync(http.Me(), boardId, needed);
        if (begun.Write is not { } write)
        {
            return (null, null, begun.Problem);
        }

        if (await db.BoardRules.SingleOrDefaultAsync(r => r.Id == ruleId) is { } rule)
        {
            return (write, rule, null);
        }

        await write.DisposeAsync();
        return (null, null, BoardProblems.No(Missing));
    }

    /// <summary>Sets what a rule does and the times that follow from it. One that is turned on again starts from now and makes up for nothing.</summary>
    internal static void Set(BoardRule rule, RuleDefinition definition, bool enabled, DateTimeOffset now)
    {
        rule.Definition = definition;
        rule.Trigger = definition.Trigger.Type;
        rule.Enabled = enabled;
        rule.NextRunAt = enabled && rule.Trigger == RuleTriggers.Schedule ? RuleSchedule.Next(definition.Trigger, now, last: null) : null;
        rule.AroundDue = rule.Trigger == RuleTriggers.Due ? definition.Trigger.Minutes : null;
        rule.CheckedAt = enabled && rule.Trigger == RuleTriggers.Due ? now : null;
    }

    private static async Task<List<BoardRuleDto>> ToDtosAsync(AppDbContext db, List<BoardRule> rules, RuleTargets targets)
    {
        var names = await NamesAsync(db, rules.Select(r => r.CreatedBy));
        return rules.ConvertAll(r =>
        {
            _ = RuleParts.Clean(r.Definition, targets, out var errors);
            return BoardMapper.ToDto(r, NameOf(names, r.CreatedBy), errors.Values.FirstOrDefault()?[0]);
        });
    }

    private static Task<Dictionary<long, string>> NamesAsync(AppDbContext db, IEnumerable<long?> people)
    {
        var ids = people.OfType<long>().Distinct().ToList();
        return db.Users.AsNoTracking().Where(u => ids.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
    }

    private static string? NameOf(Dictionary<long, string> names, long? id) => id is { } known ? names.GetValueOrDefault(known) : null;
}
