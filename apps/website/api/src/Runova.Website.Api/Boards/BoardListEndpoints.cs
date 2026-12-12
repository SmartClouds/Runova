using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Http;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

public sealed record BoardListListDto(IReadOnlyList<BoardListDto> Items);

/// <summary>The lists of a board (E138), and what is done to all the cards in one at once.</summary>
internal static class BoardListEndpoints
{
    private static readonly string[] _sorts = ["title", "due", "created", "newest"];

    public static RouteGroupBuilder MapBoardLists(this RouteGroupBuilder api)
    {
        api.MapPost("/boards/{id:long}/lists", CreateAsync).WithMetadata(Idempotent.Instance);
        api.MapGet("/boards/{id:long}/archived-lists", ArchivedAsync);
        api.MapPatch("/board-lists/{id:long}", PatchAsync).Accepts<BoardListPatch>("application/merge-patch+json");
        api.MapDelete("/board-lists/{id:long}", DeleteAsync);
        api.MapPost("/board-lists/{id:long}/moves", MoveAsync);
        api.MapPost("/board-lists/{id:long}/copies", CopyAsync);
        api.MapPost("/board-lists/{id:long}/sorts", SortAsync);
        api.MapPost("/board-lists/{id:long}/card-moves", MoveCardsAsync);
        api.MapPost("/board-lists/{id:long}/card-archives", ArchiveCardsAsync);
        return api;
    }

    /// <summary>Opens a change on the list's board and reads the list in it, or says why not.</summary>
    private static async Task<(BoardWrite? Write, BoardList? List, ProblemHttpResult? Problem)> BeginAsync(
        long listId, HttpContext http, AppDbContext db, BoardWrites writes, long? otherBoardId = null)
    {
        if (await db.BoardLists.Where(l => l.Id == listId).Select(l => (long?)l.BoardId).SingleOrDefaultAsync() is not { } boardId)
        {
            return (null, null, BoardProblems.NoList());
        }

        var begun = await writes.BeginAsync(http.Me(), boardId, BoardLevel.Write, otherBoardId: otherBoardId);
        if (begun.Write is not { } write)
        {
            return (null, null, begun.Problem);
        }

        // Read under the lock: it may have been deleted or moved away while this waited.
        if (await db.BoardLists.SingleOrDefaultAsync(l => l.Id == listId && l.BoardId == boardId) is { } list)
        {
            return (write, list, null);
        }

        await write.DisposeAsync();
        return (null, null, BoardProblems.NoList());
    }

    private static async Task<Results<Created<BoardListDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, BoardListRequest request, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Write);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        var errors = new Dictionary<string, string[]>();
        var name = BoardChecks.Name(errors, "name", request.Name, BoardLimits.ListName);
        BoardChecks.LabelColor(errors, "color", request.Color, required: false);
        var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var siblings = await SiblingsAsync(db, id);
        if (siblings.Count >= BoardLimits.ListsPerBoard)
        {
            return BoardProblems.Full("lists", BoardLimits.ListsPerBoard);
        }

        var list = new BoardList { BoardId = id, Name = name, Color = request.Color, CreatedAt = write.Now };
        write.Stamp(list);
        write.Stamp(Positions.Place(list, siblings, place));
        db.BoardLists.Add(list);
        write.Log(BoardActions.ListCreated, details: new { list = name });
        await write.CommitAsync();
        return TypedResults.Created((string?)null, BoardMapper.ToDto(list));
    }

    private static async Task<Results<Ok<BoardListListDto>, ProblemHttpResult>> ArchivedAsync(long id, HttpContext http, AppDbContext db, BoardGrants grants)
    {
        if (BoardProblems.Refusal(await grants.FindAsync(http.Me(), id), BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        var lists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == id && l.ArchivedAt != null)
            .OrderByDescending(l => l.ArchivedAt).ThenBy(l => l.Id).ToListAsync();
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(new BoardListListDto([.. lists.Select(BoardMapper.ToDto)]));
    }

    private static async Task<Results<Ok<BoardListDto>, ValidationProblem, ProblemHttpResult>> PatchAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, CardTransfer transfer)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || list is null)
        {
            return problem!;
        }

        await using var _ = write;
        var patch = await PatchFields.ReadAsync(http, "name", "color", "wipLimit", "archived");
        var name = patch.Name("name", BoardLimits.ListName);
        var color = patch.OneOf("color", BoardColors.IsLabel, BoardChecks.LabelColorMessage);
        var limit = patch.Number("wipLimit", 1, BoardLimits.MaxWipLimit);
        var archived = patch.Flag("archived");
        if (patch.Errors.Count > 0)
        {
            return ApiProblems.Invalid(patch.Errors);
        }

        var was = list.Name;
        list.Name = patch.Has("name") ? name! : list.Name;
        list.Color = patch.Has("color") ? color : list.Color;
        list.WipLimit = patch.Has("wipLimit") ? limit : list.WipLimit;
        if (patch.Has("name") || patch.Has("color") || patch.Has("wipLimit"))
        {
            write.Log(BoardActions.ListUpdated, details: new { list = list.Name, was = was == list.Name ? null : was });
        }

        if (patch.Has("archived") && archived != list.ArchivedAt is not null)
        {
            if (!archived)
            {
                if ((await SiblingsAsync(db, list.BoardId)).Count >= BoardLimits.ListsPerBoard)
                {
                    return BoardProblems.Full("lists", BoardLimits.ListsPerBoard);
                }

                // A client that read the board meanwhile never saw its cards.
                write.Stamp(await transfer.OpenCardsAsync(id));
            }

            list.ArchivedAt = archived ? write.Now : null;
            write.Log(archived ? BoardActions.ListArchived : BoardActions.ListRestored, details: new { list = list.Name });
        }

        write.Stamp(list);
        await write.CommitAsync();
        return TypedResults.Ok(BoardMapper.ToDto(list));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || list is null)
        {
            return problem!;
        }

        await using var _ = write;
        if (list.ArchivedAt is null)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, "Archive the list first. Deleting it deletes its cards and can not be undone.");
        }

        foreach (var card in await db.Cards.Where(c => c.ListId == id).Select(c => c.Id).ToListAsync())
        {
            await write.BuryAsync(BoardItemKinds.Card, card);
        }

        await write.BuryAsync(BoardItemKinds.List, id);
        db.BoardLists.Remove(list);
        write.Log(BoardActions.ListDeleted, details: new { list = list.Name });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<BoardListDto>, ValidationProblem, ProblemHttpResult>> MoveAsync(
        long id, BoardListMoveRequest request, HttpContext http, AppDbContext db, BoardWrites writes, CardTransfer transfer)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes, request.BoardId);
        if (write is null || list is null)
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

        var target = write.Other ?? write;
        var siblings = await SiblingsAsync(db, target.Board.Id);
        if (write.Other is { } other)
        {
            if (siblings.Count >= BoardLimits.ListsPerBoard)
            {
                return BoardProblems.Full("lists", BoardLimits.ListsPerBoard);
            }

            var cards = await db.Cards.Where(c => c.ListId == id).OrderBy(c => c.Number).ToListAsync();
            if (await transfer.NoRoomAsync(other.Board.Id, cards.Count) is { } full)
            {
                return ApiProblems.Of(ProblemTypes.Conflict, full);
            }

            await write.BuryAsync(BoardItemKinds.List, id);
            await other.UnburyAsync(BoardItemKinds.List, id);
            await transfer.MoveToBoardAsync(write, other, cards);
            list.BoardId = other.Board.Id;
            other.Log(BoardActions.ListMoved, details: new { list = list.Name, fromBoard = write.Board.Visibility == BoardVisibilities.Private ? null : write.Board.Name });
        }

        write.Log(BoardActions.ListMoved, details: new { list = list.Name, toAnotherBoard = write.Other is not null });
        target.Stamp(list);
        target.Stamp(Positions.Place(list, siblings, place));
        await write.CommitAsync();
        return TypedResults.Ok(BoardMapper.ToDto(list));
    }

    private static async Task<Results<Created<BoardListDto>, ValidationProblem, ProblemHttpResult>> CopyAsync(
        long id, BoardListCopyRequest request, HttpContext http, AppDbContext db, BoardWrites writes, CardTransfer transfer)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || list is null)
        {
            return problem!;
        }

        await using var _ = write;
        var errors = new Dictionary<string, string[]>();
        var name = BoardChecks.Name(errors, "name", request.Name ?? list.Name, BoardLimits.ListName);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var siblings = await SiblingsAsync(db, list.BoardId);
        if (siblings.Count >= BoardLimits.ListsPerBoard)
        {
            return BoardProblems.Full("lists", BoardLimits.ListsPerBoard);
        }

        var cards = await transfer.OpenCardsAsync(id);
        if (await transfer.NoRoomAsync(list.BoardId, cards.Count) is { } full)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, full);
        }

        var copy = new BoardList { BoardId = list.BoardId, Name = name, Color = list.Color, WipLimit = list.WipLimit, CreatedAt = write.Now };
        write.Stamp(copy);
        write.Stamp(Positions.Place(copy, siblings, Place.After(id)));
        db.BoardLists.Add(copy);
        await db.SaveChangesAsync();
        await transfer.CopyAsync(write, cards, copy.Id);
        write.Log(BoardActions.ListCopied, details: new { list = name, from = list.Name, cards = cards.Count });
        await write.CommitAsync();
        return TypedResults.Created((string?)null, BoardMapper.ToDto(copy));
    }

    private static async Task<Results<NoContent, ValidationProblem, ProblemHttpResult>> SortAsync(
        long id, BoardListSortRequest request, HttpContext http, AppDbContext db, BoardWrites writes, CardTransfer transfer)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || list is null)
        {
            return problem!;
        }

        await using var _ = write;
        if (request.By is null || !_sorts.Contains(request.By))
        {
            return ApiProblems.Invalid("by", $"by is one of {string.Join(", ", _sorts)}.");
        }

        var cards = await transfer.OpenCardsAsync(id);
        List<Card> sorted = request.By switch
        {
            "title" => [.. cards.OrderBy(c => c.Title, StringComparer.OrdinalIgnoreCase)],
            "due" => [.. cards.OrderBy(c => c.DueAt is null).ThenBy(c => c.DueAt)],
            "created" => [.. cards.OrderBy(c => c.CreatedAt).ThenBy(c => c.Id)],
            _ => [.. cards.OrderByDescending(c => c.CreatedAt).ThenByDescending(c => c.Id)],
        };
        Positions.Spread(sorted);
        write.Stamp(sorted);
        write.Log(BoardActions.ListSorted, details: new { list = list.Name, by = request.By });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<NoContent, ValidationProblem, ProblemHttpResult>> MoveCardsAsync(
        long id, BoardListCardMoveRequest request, HttpContext http, AppDbContext db, BoardWrites writes, CardTransfer transfer)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || list is null)
        {
            return problem!;
        }

        await using var _ = write;
        if (request.ToListId == id)
        {
            return ApiProblems.Invalid("toListId", "Pick another list.");
        }

        if (await db.BoardLists.SingleOrDefaultAsync(l => l.Id == request.ToListId && l.BoardId == list.BoardId && l.ArchivedAt == null) is not { } to)
        {
            return BoardProblems.NoList();
        }

        var cards = await transfer.OpenCardsAsync(id);
        var last = (await transfer.OpenCardsAsync(to.Id)).LastOrDefault()?.Position ?? 0;
        foreach (var card in cards)
        {
            card.ListId = to.Id;
            card.Position = last += Positions.Step;
            card.UpdatedAt = write.Now;
            write.Stamp(card);
        }

        write.Log(BoardActions.CardsMoved, details: new { from = list.Name, to = to.Name, cards = cards.Count });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> ArchiveCardsAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, CardTransfer transfer)
    {
        var (write, list, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || list is null)
        {
            return problem!;
        }

        await using var _ = write;
        var cards = await transfer.OpenCardsAsync(id);
        foreach (var card in cards)
        {
            card.ArchivedAt = card.UpdatedAt = write.Now;
            write.Stamp(card);
        }

        write.Log(BoardActions.CardsArchived, details: new { list = list.Name, cards = cards.Count });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static Task<List<BoardList>> SiblingsAsync(AppDbContext db, long boardId) =>
        db.BoardLists.Where(l => l.BoardId == boardId && l.ArchivedAt == null).ToListAsync();
}
