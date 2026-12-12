using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Http;
using Runova.Website.Api.Paging;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Paging;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>A board's labels (E138).</summary>
internal static class BoardLabelEndpoints
{
    public static RouteGroupBuilder MapBoardLabels(this RouteGroupBuilder api)
    {
        api.MapPost("/boards/{id:long}/labels", CreateAsync);
        api.MapPatch("/board-labels/{id:long}", PatchAsync).Accepts<BoardLabelRequest>("application/merge-patch+json");
        api.MapDelete("/board-labels/{id:long}", DeleteAsync);
        return api;
    }

    private static async Task<(BoardWrite? Write, BoardLabel? Label, ProblemHttpResult? Problem)> BeginAsync(
        long labelId, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        if (await db.BoardLabels.Where(l => l.Id == labelId).Select(l => (long?)l.BoardId).SingleOrDefaultAsync() is not { } boardId)
        {
            return (null, null, BoardProblems.NoLabel());
        }

        var begun = await writes.BeginAsync(http.Me(), boardId, BoardLevel.Write);
        if (begun.Write is not { } write)
        {
            return (null, null, begun.Problem);
        }

        if (await db.BoardLabels.SingleOrDefaultAsync(l => l.Id == labelId) is { } label)
        {
            return (write, label, null);
        }

        await write.DisposeAsync();
        return (null, null, BoardProblems.NoLabel());
    }

    private static async Task<Results<Created<BoardLabelDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, BoardLabelRequest request, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Write);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        var errors = new Dictionary<string, string[]>();
        var name = BoardChecks.Caption(errors, "name", request.Name, BoardLimits.LabelName);
        BoardChecks.LabelColor(errors, "color", request.Color, required: true);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var siblings = await db.BoardLabels.Where(l => l.BoardId == id).ToListAsync();
        if (siblings.Count >= BoardLimits.LabelsPerBoard)
        {
            return BoardProblems.Full("labels", BoardLimits.LabelsPerBoard);
        }

        var label = new BoardLabel { BoardId = id, Name = name, Color = request.Color! };
        write.Stamp(label);
        write.Stamp(Positions.Place(label, siblings, Place.Bottom));
        db.BoardLabels.Add(label);
        await write.CommitAsync();
        return TypedResults.Created((string?)null, BoardMapper.ToDto(label));
    }

    private static async Task<Results<Ok<BoardLabelDto>, ValidationProblem, ProblemHttpResult>> PatchAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, label, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || label is null)
        {
            return problem!;
        }

        await using var _ = write;
        var patch = await PatchFields.ReadAsync(http, "name", "color");
        var name = patch.Caption("name", BoardLimits.LabelName);
        var color = patch.Required("color", BoardColors.IsLabel, BoardChecks.LabelColorMessage);
        if (patch.Errors.Count > 0)
        {
            return ApiProblems.Invalid(patch.Errors);
        }

        label.Name = patch.Has("name") ? name : label.Name;
        label.Color = patch.Has("color") ? color! : label.Color;
        write.Stamp(label);
        await write.CommitAsync();
        return TypedResults.Ok(BoardMapper.ToDto(label));
    }

    /// <summary>Deletes the label and takes it off every card that has it.</summary>
    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, label, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || label is null)
        {
            return problem!;
        }

        await using var _ = write;
        await db.Cards.Where(c => db.CardLabels.Any(l => l.CardId == c.Id && l.LabelId == id))
            .ExecuteUpdateAsync(c => c.SetProperty(x => x.Revision, write.Board.Revision));
        await write.BuryAsync(BoardItemKinds.Label, id);
        db.BoardLabels.Remove(label);
        await write.CommitAsync();
        return TypedResults.NoContent();
    }
}

/// <summary>What happened on a board or to a card, newest first.</summary>
internal static class BoardActivityEndpoints
{
    public static RouteGroupBuilder MapBoardActivities(this RouteGroupBuilder api)
    {
        api.MapGet("/boards/{id:long}/activities", OfBoardAsync);
        api.MapGet("/cards/{id:long}/activities", OfCardAsync);
        return api;
    }

    private static async Task<Results<Ok<Page<BoardActivityDto>>, ValidationProblem, ProblemHttpResult>> OfBoardAsync(
        long id, int? page, int? pageSize, HttpContext http, AppDbContext db, BoardGrants grants) =>
        BoardProblems.Refusal(await grants.FindAsync(http.Me(), id), BoardLevel.Read) is { } refusal
            ? refusal
            : await PageAsync(db.BoardActivities.Where(a => a.BoardId == id), page, pageSize, http, db);

    private static async Task<Results<Ok<Page<BoardActivityDto>>, ValidationProblem, ProblemHttpResult>> OfCardAsync(
        long id, int? page, int? pageSize, HttpContext http, AppDbContext db, BoardGrants grants)
    {
        if (await db.Cards.Where(c => c.Id == id).Select(c => (long?)c.BoardId).SingleOrDefaultAsync() is not { } boardId
            || BoardProblems.Refusal(await grants.FindAsync(http.Me(), boardId), BoardLevel.Read) is not null)
        {
            return BoardProblems.NoCard();
        }

        // Only what happened on this board: a card that came from a private one does not bring its history.
        return await PageAsync(db.BoardActivities.Where(a => a.BoardId == boardId && a.CardId == id), page, pageSize, http, db);
    }

    private static async Task<Results<Ok<Page<BoardActivityDto>>, ValidationProblem, ProblemHttpResult>> PageAsync(
        IQueryable<BoardActivity> query, int? page, int? pageSize, HttpContext http, AppDbContext db)
    {
        var request = PageRequest.Parse(page, pageSize, out var errors);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var total = await query.CountAsync();
        var rows = await query.AsNoTracking().OrderByDescending(a => a.Id).Skip(request.Skip).Take(request.Size)
            .Select(a => new BoardActivityRow { Activity = a, ActorName = db.Users.Where(u => u.Id == a.ActorId).Select(u => u.DisplayName).SingleOrDefault() })
            .ToListAsync();
        var result = Page.Of(rows.ConvertAll(BoardMapper.ToDto), request, total);
        PageLinks.Set(http, result);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(result);
    }
}
