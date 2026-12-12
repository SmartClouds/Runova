using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>Checklists on cards and the items in them (E139).</summary>
internal static class ChecklistEndpoints
{
    private const string MissingList = "checklist";
    private const string MissingItem = "checklist item";

    public static RouteGroupBuilder MapChecklists(this RouteGroupBuilder api)
    {
        api.MapPost("/cards/{id:long}/checklists", CreateAsync).WithMetadata(Idempotent.Instance);
        api.MapPatch("/checklists/{id:long}", RenameAsync).Accepts<ChecklistPatch>("application/merge-patch+json");
        api.MapDelete("/checklists/{id:long}", DeleteAsync);
        api.MapPost("/checklists/{id:long}/moves", MoveAsync);
        api.MapPost("/checklists/{id:long}/items", CreateItemAsync).WithMetadata(Idempotent.Instance);
        api.MapPatch("/checklist-items/{id:long}", PatchItemAsync).Accepts<ChecklistItemPatch>("application/merge-patch+json");
        api.MapDelete("/checklist-items/{id:long}", DeleteItemAsync);
        api.MapPost("/checklist-items/{id:long}/moves", MoveItemAsync);
        api.MapPost("/checklist-items/{id:long}/cards", ToCardAsync).WithMetadata(Idempotent.Instance);
        return api;
    }

    private static Task<long?> CardOfListAsync(AppDbContext db, long id) =>
        db.Checklists.Where(c => c.Id == id).Select(c => (long?)c.CardId).SingleOrDefaultAsync();

    private static Task<long?> CardOfItemAsync(AppDbContext db, long id) =>
        db.ChecklistItems.Where(i => i.Id == id).Select(i => (long?)i.CardId).SingleOrDefaultAsync();

    private static async Task<Results<Created<ChecklistDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, ChecklistRequest request, HttpContext http, AppDbContext db, CardEdits edits, BoardGrants grants) =>
        (await edits.RunAsync<ChecklistDto>(http, id, "card", async (write, card) =>
        {
            var source = request.CopyOfId is { } copyOf ? await db.Checklists.AsNoTracking().SingleOrDefaultAsync(c => c.Id == copyOf) : null;
            if (request.CopyOfId is not null)
            {
                var board = source is null ? 0 : await db.Cards.Where(c => c.Id == source.CardId).Select(c => c.BoardId).SingleAsync();
                if (source is null || await grants.FindAsync(write.ActorId, board) is not { Level: >= BoardLevel.Read })
                {
                    return BoardProblems.No(MissingList);
                }
            }

            var errors = new Dictionary<string, string[]>();
            var name = BoardChecks.Name(errors, "name", request.Name ?? source?.Name, BoardLimits.ChecklistName);
            var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
            if (errors.Count > 0)
            {
                return errors;
            }

            var siblings = await db.Checklists.Where(c => c.CardId == id).ToListAsync();
            if (siblings.Count >= BoardLimits.ChecklistsPerCard)
            {
                return BoardProblems.CardFull("checklists", BoardLimits.ChecklistsPerCard);
            }

            var checklist = new Checklist { CardId = id, Name = name };
            Positions.Place(checklist, siblings, place);
            db.Checklists.Add(checklist);
            await db.SaveChangesAsync();
            var items = source is null
                ? []
                : (await db.ChecklistItems.AsNoTracking().Where(i => i.ChecklistId == source.Id).OrderBy(i => i.Position).ToListAsync())
                    .ConvertAll(i => new ChecklistItem { ChecklistId = checklist.Id, CardId = id, Text = i.Text });
            Positions.Spread(items);
            db.ChecklistItems.AddRange(items);
            write.Log(BoardActions.ChecklistAdded, id, new { card = card.Title, checklist = name });
            await db.SaveChangesAsync();
            return BoardMapper.ToDto(checklist, [.. items.Select(BoardMapper.ToDto)]);
        })).Created();

    private static async Task<Results<Ok<ChecklistDto>, ValidationProblem, ProblemHttpResult>> RenameAsync(
        long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<ChecklistDto>(http, await CardOfListAsync(db, id), MissingList, async (_, _) =>
        {
            var patch = await PatchFields.ReadAsync(http, "name");
            var name = patch.Name("name", BoardLimits.ChecklistName);
            if (patch.Errors.Count > 0)
            {
                return patch.Errors;
            }

            if (await db.Checklists.SingleOrDefaultAsync(c => c.Id == id) is not { } checklist)
            {
                return BoardProblems.No(MissingList);
            }

            checklist.Name = name ?? checklist.Name;
            return await ToDtoAsync(db, checklist);
        })).Ok();

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, await CardOfListAsync(db, id), MissingList, async (write, card) =>
        {
            if (await db.Checklists.SingleOrDefaultAsync(c => c.Id == id) is not { } checklist)
            {
                return BoardProblems.No(MissingList);
            }

            db.Checklists.Remove(checklist);
            write.Log(BoardActions.ChecklistRemoved, card.Id, new { card = card.Title, checklist = checklist.Name });
            return true;
        })).Done();

    private static async Task<Results<Ok<ChecklistDto>, ValidationProblem, ProblemHttpResult>> MoveAsync(
        long id, PlaceRequest request, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<ChecklistDto>(http, await CardOfListAsync(db, id), MissingList, async (_, card) =>
        {
            var errors = new Dictionary<string, string[]>();
            var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
            if (errors.Count > 0)
            {
                return errors;
            }

            var all = await db.Checklists.Where(c => c.CardId == card.Id).ToListAsync();
            if (all.Find(c => c.Id == id) is not { } checklist)
            {
                return BoardProblems.No(MissingList);
            }

            Positions.Place(checklist, all, place);
            return await ToDtoAsync(db, checklist);
        })).Ok();

    private static async Task<Results<Created<ChecklistItemDto>, ValidationProblem, ProblemHttpResult>> CreateItemAsync(
        long id, ChecklistItemRequest request, HttpContext http, AppDbContext db, CardEdits edits, BoardGrants grants) =>
        (await edits.RunAsync<ChecklistItemDto>(http, await CardOfListAsync(db, id), MissingList, async (write, card) =>
        {
            if (!await db.Checklists.AnyAsync(c => c.Id == id))
            {
                return BoardProblems.No(MissingList);
            }

            var errors = new Dictionary<string, string[]>();
            var text = BoardChecks.Name(errors, "text", request.Text, BoardLimits.ItemText);
            var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
            await CheckAssigneeAsync(errors, grants, write, request.AssigneeId);
            if (errors.Count > 0)
            {
                return errors;
            }

            var siblings = await db.ChecklistItems.Where(i => i.ChecklistId == id).ToListAsync();
            if (siblings.Count >= BoardLimits.ItemsPerChecklist)
            {
                return ApiProblems.Of(ProblemTypes.Conflict, $"A checklist holds up to {BoardLimits.ItemsPerChecklist} items.");
            }

            var item = new ChecklistItem { ChecklistId = id, CardId = card.Id, Text = text, AssigneeId = request.AssigneeId, DueAt = request.DueAt?.ToUniversalTime() };
            Positions.Place(item, siblings, place);
            db.ChecklistItems.Add(item);
            await db.SaveChangesAsync();
            TellAssignee(write, card, item);
            return BoardMapper.ToDto(item);
        })).Created();

    private static async Task<Results<Ok<ChecklistItemDto>, ValidationProblem, ProblemHttpResult>> PatchItemAsync(
        long id, HttpContext http, AppDbContext db, CardEdits edits, BoardGrants grants) =>
        (await edits.RunAsync<ChecklistItemDto>(http, await CardOfItemAsync(db, id), MissingItem, async (write, card) =>
        {
            var patch = await PatchFields.ReadAsync(http, "text", "completed", "assigneeId", "dueAt");
            var text = patch.Name("text", BoardLimits.ItemText);
            var completed = patch.Flag("completed");
            var assignee = patch.Id("assigneeId");
            var dueAt = patch.Time("dueAt");
            await CheckAssigneeAsync(patch.Errors, grants, write, assignee);
            if (patch.Errors.Count > 0)
            {
                return patch.Errors;
            }

            if (await db.ChecklistItems.SingleOrDefaultAsync(i => i.Id == id) is not { } item)
            {
                return BoardProblems.No(MissingItem);
            }

            item.Text = text ?? item.Text;
            item.DueAt = patch.Has("dueAt") ? dueAt : item.DueAt;
            if (patch.Has("completed") && completed != item.DoneAt is not null)
            {
                item.DoneAt = completed ? write.Now : null;
                write.Log(completed ? BoardActions.ItemCompleted : BoardActions.ItemReopened, card.Id, new { card = card.Title, item = item.Text });
            }

            if (patch.Has("assigneeId") && assignee != item.AssigneeId)
            {
                item.AssigneeId = assignee;
                TellAssignee(write, card, item);
            }

            return BoardMapper.ToDto(item);
        })).Ok();

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteItemAsync(long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, await CardOfItemAsync(db, id), MissingItem, async (_, _) =>
            await db.ChecklistItems.Where(i => i.Id == id).ExecuteDeleteAsync() == 1 ? true : BoardProblems.No(MissingItem))).Done();

    private static async Task<Results<Ok<ChecklistItemDto>, ValidationProblem, ProblemHttpResult>> MoveItemAsync(
        long id, ChecklistItemMoveRequest request, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<ChecklistItemDto>(http, await CardOfItemAsync(db, id), MissingItem, async (_, card) =>
        {
            var errors = new Dictionary<string, string[]>();
            var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
            if (errors.Count > 0)
            {
                return errors;
            }

            if (await db.ChecklistItems.SingleOrDefaultAsync(i => i.Id == id) is not { } item)
            {
                return BoardProblems.No(MissingItem);
            }

            var to = request.ChecklistId ?? item.ChecklistId;
            if (!await db.Checklists.AnyAsync(c => c.Id == to && c.CardId == card.Id))
            {
                return BoardProblems.No(MissingList);
            }

            var siblings = await db.ChecklistItems.Where(i => i.ChecklistId == to).ToListAsync();
            if (to != item.ChecklistId && siblings.Count >= BoardLimits.ItemsPerChecklist)
            {
                return ApiProblems.Of(ProblemTypes.Conflict, $"A checklist holds up to {BoardLimits.ItemsPerChecklist} items.");
            }

            item.ChecklistId = to;
            Positions.Place(item, siblings, place);
            return BoardMapper.ToDto(item);
        })).Ok();

    /// <summary>Makes the item a card of its own, right below the card it was on.</summary>
    private static async Task<Results<Created<CardDto>, ProblemHttpResult>> ToCardAsync(
        long id, HttpContext http, AppDbContext db, CardEdits edits, CardTransfer transfer, BoardReader reader)
    {
        var made = await edits.RunAsync<Card>(http, await CardOfItemAsync(db, id), MissingItem, async (write, card) =>
        {
            if (await db.ChecklistItems.SingleOrDefaultAsync(i => i.Id == id) is not { } item)
            {
                return BoardProblems.No(MissingItem);
            }

            if (await transfer.NoRoomAsync(card.BoardId, 1) is { } full)
            {
                return ApiProblems.Of(ProblemTypes.Conflict, full);
            }

            var title = item.Text.Length <= BoardLimits.CardTitle ? item.Text : item.Text[..BoardLimits.CardTitle];
            var next = CardTransfer.NewCard(write, card.ListId, title);
            next.DueAt = item.DueAt;
            next.Description = title == item.Text ? null : item.Text;
            write.Stamp(Positions.Place(next, await transfer.OpenCardsAsync(card.ListId), Place.After(card.Id)));
            db.Cards.Add(next);
            db.ChecklistItems.Remove(item);
            await db.SaveChangesAsync();
            if (item.AssigneeId is { } person)
            {
                db.CardMembers.Add(new CardMember { CardId = next.Id, UserId = person, AssignedAt = write.Now });
            }

            write.Log(BoardActions.CardCreated, next.Id, new { card = title, from = card.Title });
            return next;
        });
        return made.Value is { } row
            ? TypedResults.Created($"{ApiV1.Prefix}/cards/{row.Id}", await reader.CardAsync(row.Id))
            : made.Problem!;
    }

    private static async Task<ChecklistDto> ToDtoAsync(AppDbContext db, Checklist checklist) =>
        BoardMapper.ToDto(checklist, [.. (await db.ChecklistItems.AsNoTracking().Where(i => i.ChecklistId == checklist.Id).OrderBy(i => i.Position).ToListAsync()).Select(BoardMapper.ToDto)]);

    private static async Task CheckAssigneeAsync(Dictionary<string, string[]> errors, BoardGrants grants, BoardWrite write, long? assignee)
    {
        if (assignee is { } person && !(await grants.ReadersAsync(write.Board)).Contains(person))
        {
            errors["assigneeId"] = ["That person can not open this board."];
        }
    }

    private static void TellAssignee(BoardWrite write, Card card, ChecklistItem item)
    {
        if (item.AssigneeId is { } person)
        {
            write.Tell(BoardNotices.Assigned, card, $"{BoardNotices.Actor} gave you \"{item.Text}\" on {card.Title}", new HashSet<long> { person });
        }
    }
}
