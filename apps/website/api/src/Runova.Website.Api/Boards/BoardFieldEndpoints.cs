using System.Security.Cryptography;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>The fields a team adds to a board's cards, their values, and how cards relate to each other (E139).</summary>
internal static class BoardFieldEndpoints
{
    private const string Missing = "field";

    public static RouteGroupBuilder MapBoardFields(this RouteGroupBuilder api)
    {
        api.MapPost("/boards/{id:long}/fields", CreateAsync);
        api.MapPatch("/board-fields/{id:long}", PatchAsync).Accepts<BoardFieldPatch>("application/merge-patch+json");
        api.MapDelete("/board-fields/{id:long}", DeleteAsync);
        api.MapPost("/board-fields/{id:long}/moves", MoveAsync);
        api.MapPut("/cards/{id:long}/fields/{fieldId:long}", SetValueAsync);
        api.MapPut("/cards/{id:long}/relations/{otherId:long}", RelateAsync);
        api.MapDelete("/cards/{id:long}/relations/{otherId:long}", UnrelateAsync);
        return api;
    }

    private static async Task<Results<Created<BoardFieldDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, BoardFieldRequest request, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Write);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        var errors = new Dictionary<string, string[]>();
        var name = BoardChecks.Name(errors, "name", request.Name, BoardLimits.FieldName);
        if (!BoardFieldTypes.All.Contains(request.Type))
        {
            errors["type"] = [$"The type is one of {string.Join(", ", BoardFieldTypes.All)}."];
        }

        var options = Options(errors, request.Type, request.Options, []);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var siblings = await db.BoardFields.Where(f => f.BoardId == id).ToListAsync();
        if (siblings.Count >= BoardLimits.FieldsPerBoard)
        {
            return BoardProblems.Full("fields", BoardLimits.FieldsPerBoard);
        }

        var field = new BoardField { BoardId = id, Name = name, Type = request.Type!, Options = options, OnCard = request.OnCard ?? false };
        write.Stamp(field);
        write.Stamp(Positions.Place(field, siblings, Place.Bottom));
        db.BoardFields.Add(field);
        write.Log(BoardActions.FieldCreated, details: new { field = name });
        await write.CommitAsync();
        return TypedResults.Created((string?)null, BoardMapper.ToDto(field));
    }

    private static async Task<(BoardWrite? Write, BoardField? Field, ProblemHttpResult? Problem)> BeginAsync(
        long fieldId, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        if (await db.BoardFields.Where(f => f.Id == fieldId).Select(f => (long?)f.BoardId).SingleOrDefaultAsync() is not { } boardId)
        {
            return (null, null, BoardProblems.No(Missing));
        }

        var begun = await writes.BeginAsync(http.Me(), boardId, BoardLevel.Write);
        if (begun.Write is not { } write)
        {
            return (null, null, begun.Problem);
        }

        if (await db.BoardFields.SingleOrDefaultAsync(f => f.Id == fieldId) is { } field)
        {
            return (write, field, null);
        }

        await write.DisposeAsync();
        return (null, null, BoardProblems.No(Missing));
    }

    private static async Task<Results<Ok<BoardFieldDto>, ValidationProblem, ProblemHttpResult>> PatchAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, field, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || field is null)
        {
            return problem!;
        }

        await using var _ = write;
        var patch = await PatchFields.ReadAsync(http, "name", "options", "onCard");
        var name = patch.Name("name", BoardLimits.FieldName);
        var onCard = patch.Flag("onCard");
        var options = patch.Has("options")
            ? Options(patch.Errors, field.Type, patch.Read<List<BoardFieldOptionRequest>>("options"), field.Options)
            : field.Options;
        if (patch.Errors.Count > 0)
        {
            return ApiProblems.Invalid(patch.Errors);
        }

        var gone = field.Options.Select(o => o.Id).Except(options.Select(o => o.Id)).ToList();
        if (gone.Count > 0)
        {
            // The cards that had an option that is no longer there have nothing in the field.
            await db.Cards.Where(c => db.CardFieldValues.Any(v => v.CardId == c.Id && v.FieldId == id && gone.Contains(v.Value)))
                .ExecuteUpdateAsync(c => c.SetProperty(x => x.Revision, write.Board.Revision));
            await db.CardFieldValues.Where(v => v.FieldId == id && gone.Contains(v.Value)).ExecuteDeleteAsync();
        }

        field.Name = name ?? field.Name;
        field.OnCard = patch.Has("onCard") ? onCard : field.OnCard;
        field.Options = options;
        write.Stamp(field);
        await write.CommitAsync();
        return TypedResults.Ok(BoardMapper.ToDto(field));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, field, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || field is null)
        {
            return problem!;
        }

        await using var _ = write;
        await db.Cards.Where(c => db.CardFieldValues.Any(v => v.CardId == c.Id && v.FieldId == id))
            .ExecuteUpdateAsync(c => c.SetProperty(x => x.Revision, write.Board.Revision));
        await write.BuryAsync(BoardItemKinds.Field, id);
        db.BoardFields.Remove(field);
        write.Log(BoardActions.FieldDeleted, details: new { field = field.Name });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<BoardFieldDto>, ValidationProblem, ProblemHttpResult>> MoveAsync(
        long id, PlaceRequest request, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, field, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || field is null)
        {
            return problem!;
        }

        await using var _ = write;
        var errors = new Dictionary<string, string[]>();
        var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        write.Stamp(field);
        write.Stamp(Positions.Place(field, await db.BoardFields.Where(f => f.BoardId == field.BoardId).ToListAsync(), place));
        await write.CommitAsync();
        return TypedResults.Ok(BoardMapper.ToDto(field));
    }

    /// <summary>Sets a card's value for a field. Null, or an empty one, clears it.</summary>
    private static async Task<Results<NoContent, ValidationProblem, ProblemHttpResult>> SetValueAsync(
        long id, long fieldId, CardFieldRequest request, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, id, "card", async (write, card) =>
        {
            if (await db.BoardFields.AsNoTracking().SingleOrDefaultAsync(f => f.Id == fieldId && f.BoardId == card.BoardId) is not { } field)
            {
                return BoardProblems.No(Missing);
            }

            if (!BoardFieldTypes.TryClean(field.Type, request.Value, [.. field.Options.Select(o => o.Id)], out var value, out var error))
            {
                return new Dictionary<string, string[]> { ["value"] = [error] };
            }

            var row = await db.CardFieldValues.SingleOrDefaultAsync(v => v.CardId == id && v.FieldId == fieldId);
            if (row?.Value == value)
            {
                return false;
            }

            if (value is null)
            {
                db.CardFieldValues.Remove(row!);
            }
            else if (row is null)
            {
                db.CardFieldValues.Add(new CardFieldValue { CardId = id, FieldId = fieldId, Value = value });
            }
            else
            {
                row.Value = value;
            }

            write.Log(BoardActions.FieldSet, id, new { card = card.Title, field = field.Name, value = field.Options.Find(o => o.Id == value)?.Name ?? value });
            return true;
        })).NoContent();

    /// <summary>Relates two cards. The other one only has to be readable, and gets stamped too, so both show it.</summary>
    private static async Task<Results<NoContent, ValidationProblem, ProblemHttpResult>> RelateAsync(
        long id, long otherId, CardRelationRequest request, HttpContext http, AppDbContext db, CardEdits edits, BoardGrants grants) =>
        (await edits.RunAsync<bool>(http, id, "card", async (write, card) =>
        {
            var errors = new Dictionary<string, string[]>();
            if (!CardRelationKinds.All.Contains(request.Kind))
            {
                errors["kind"] = [$"The kind is one of {string.Join(", ", CardRelationKinds.All)}."];
            }

            if (otherId == id)
            {
                errors["otherId"] = ["A card can not relate to itself."];
            }

            if (errors.Count > 0)
            {
                return errors;
            }

            var other = await db.Cards.AsNoTracking().SingleOrDefaultAsync(c => c.Id == otherId);
            if (other is null || await grants.FindAsync(write.ActorId, other.BoardId) is not { Level: >= BoardLevel.Read } there || there.Board.TeamId != write.Board.TeamId)
            {
                return BoardProblems.NoCard();
            }

            if (await db.CardRelations.CountAsync(r => r.CardId == id || r.OtherId == id) >= BoardLimits.RelationsPerCard)
            {
                return BoardProblems.CardFull("related cards", BoardLimits.RelationsPerCard);
            }

            // One relation per pair: the new one takes the place of the old, whichever way round that was.
            await db.CardRelations.Where(r => (r.CardId == id && r.OtherId == otherId) || (r.CardId == otherId && r.OtherId == id)).ExecuteDeleteAsync();
            db.CardRelations.Add(new CardRelation { CardId = id, OtherId = otherId, Kind = request.Kind! });
            write.Log(BoardActions.CardRelated, id, new { card = card.Title, kind = request.Kind });
            await StampAsync(db, write, other.BoardId, otherId);
            return true;
        })).NoContent();

    private static async Task<Results<NoContent, ProblemHttpResult>> UnrelateAsync(
        long id, long otherId, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, id, "card", async (write, card) =>
        {
            if (await db.CardRelations.Where(r => (r.CardId == id && r.OtherId == otherId) || (r.CardId == otherId && r.OtherId == id)).ExecuteDeleteAsync() == 0)
            {
                return false;
            }

            write.Log(BoardActions.CardUnrelated, id, new { card = card.Title });
            await StampAsync(db, write, card.BoardId, otherId);
            return true;
        })).Done();

    /// <summary>
    /// Has the other card read again, when it is on the same board. One on another board shows the
    /// relation the next time it is opened: its board is not locked here, so its revision stays.
    /// </summary>
    private static Task StampAsync(AppDbContext db, BoardWrite write, long otherBoard, long otherId) =>
        otherBoard != write.Board.Id
            ? Task.CompletedTask
            : db.Cards.Where(c => c.Id == otherId && c.BoardId == write.Board.Id).ExecuteUpdateAsync(c => c.SetProperty(x => x.Revision, write.Board.Revision));

    public static string NewOptionId() => Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(6));

    /// <summary>The options to store: one that names an id the field has keeps it, and a new one gets its own.</summary>
    private static List<BoardFieldOption> Options(
        Dictionary<string, string[]> errors, string? type, IReadOnlyList<BoardFieldOptionRequest>? given, IReadOnlyList<BoardFieldOption> had)
    {
        if (type != BoardFieldTypes.Select)
        {
            return [];
        }

        var options = (given ?? []).OfType<BoardFieldOptionRequest>()
            .Select(o => (o.Id, Name: BoardText.OneLine(o.Name ?? ""), o.Color)).ToList();
        if (options.Count is 0 or > BoardLimits.OptionsPerField
            || options.Any(o => o.Name.Length is 0 or > BoardLimits.FieldName || (o.Color is not null && !BoardColors.IsLabel(o.Color)))
            || options.Select(o => o.Id).OfType<string>().GroupBy(o => o).Any(g => g.Count() > 1))
        {
            errors["options"] = [$"Give 1 to {BoardLimits.OptionsPerField} options, each with a name of up to {BoardLimits.FieldName} characters and one of the label colors."];
            return [];
        }

        return options.ConvertAll(o => new BoardFieldOption
        {
            Id = o.Id is { } id && had.Any(h => h.Id == id) ? id : NewOptionId(),
            Name = o.Name,
            Color = o.Color,
        });
    }
}
