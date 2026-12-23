using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Http;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Accounts;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Boards themselves (E138): the list a person sees, one board whole, its changes since a
/// revision, and changing, closing, claiming and deleting it.
/// </summary>
internal static class BoardEndpoints
{
    /// <summary>The colors a new board's labels start with. They have no names until someone gives them one.</summary>
    private static readonly string[] _firstLabels = ["green", "yellow", "orange", "red", "purple", "blue"];

    private static string BackgroundMessage => $"The background is one of {string.Join(", ", BoardColors.Backgrounds)}.";

    public static RouteGroupBuilder MapBoardsThemselves(this RouteGroupBuilder api)
    {
        api.MapGet("/boards", ListAsync);
        api.MapPost("/boards", CreateAsync).WithMetadata(Idempotent.Instance);
        api.MapGet("/boards/{id:long}", GetAsync);
        api.MapPatch("/boards/{id:long}", PatchAsync).Accepts<BoardPatch>("application/merge-patch+json");
        api.MapDelete("/boards/{id:long}", DeleteAsync);
        api.MapGet("/boards/{id:long}/changes", ChangesAsync);
        api.MapPost("/boards/{id:long}/claims", ClaimAsync);
        api.MapPut("/boards/{id:long}/stars/current", (long id, HttpContext http, BoardMarks marks) => marks.SetAsync(http, id, (s, now) => s.StarredAt ??= now));
        api.MapDelete("/boards/{id:long}/stars/current", (long id, HttpContext http, BoardMarks marks) => marks.SetAsync(http, id, (s, _) => s.StarredAt = null));
        api.MapPut("/boards/{id:long}/watches/current", (long id, HttpContext http, BoardMarks marks) => marks.SetAsync(http, id, (s, _) => s.Watching = true));
        api.MapDelete("/boards/{id:long}/watches/current", (long id, HttpContext http, BoardMarks marks) => marks.SetAsync(http, id, (s, _) => s.Watching = false));
        api.MapPost("/boards/{id:long}/visits", (long id, HttpContext http, BoardMarks marks) => marks.SetAsync(http, id, (s, now) => s.LastOpenedAt = now));
        api.MapPut("/accounts/me/board-order", (BoardOrderRequest request, HttpContext http, BoardMarks marks) => marks.ArrangeAsync(http, request));
        return api;
    }

    /// <summary>The name for the team's activity, or null: its Admins read that, and do not know of every private board.</summary>
    internal static string? PublicName(Board board) => board.Visibility == BoardVisibilities.Private ? null : board.Name;

    private static async Task<Results<Ok<BoardSummaryListDto>, ValidationProblem>> ListAsync(
        string? state, HttpContext http, BoardGrants grants, BoardReader reader)
    {
        if (state is not (null or "open" or "closed"))
        {
            return ApiProblems.Invalid("state", "state is open or closed.");
        }

        var me = http.Me();
        var mine = await grants.ListAsync(me, closed: state == "closed", http.RequestAborted);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(new BoardSummaryListDto(await reader.SummariesAsync(me, mine, http.RequestAborted)));
    }

    private static async Task<Results<Created<BoardSummaryDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        BoardRequest request, HttpContext http, BoardGrants grants, BoardReader reader, BoardWrites writes, BoardBuilder builder, ActivityLog activity)
    {
        var me = http.Me();
        if (await builder.RefusalAsync(me, request.TeamId) is { } refusal)
        {
            return refusal;
        }

        var errors = new Dictionary<string, string[]>();
        var template = BoardTemplates.Find(request.Template);
        if (request.Template is not null && template is null)
        {
            errors["template"] = [$"The template is one of {string.Join(", ", BoardTemplates.All.Select(t => t.Key))}."];
        }

        var name = BoardChecks.Name(errors, "name", request.Name ?? template?.Board.Name, BoardLimits.BoardName);
        var description = BoardChecks.Block(errors, "description", request.Description, BoardLimits.BoardDescription);
        var background = request.Background ?? template?.Board.Background ?? BoardColors.DefaultBackground;
        if (!BoardColors.IsBackground(background))
        {
            errors["background"] = [BackgroundMessage];
        }

        var visibility = BoardChecks.Visibility(errors, request.Visibility ?? BoardVisibilities.Team);

        var lists = (request.Lists ?? []).Select(l => BoardText.OneLine(l ?? "")).ToList();
        if (lists.Count > BoardLimits.ListsPerBoard || lists.Any(l => l.Length is 0 or > BoardLimits.ListName))
        {
            errors["lists"] = [$"Each list needs a name of up to {BoardLimits.ListName} characters, and a board has up to {BoardLimits.ListsPerBoard} lists."];
        }
        else if (lists.Count > 0 && request.Template is not null)
        {
            errors["lists"] = ["A template brings its own lists."];
        }

        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        await using var write = await writes.BeginNewAsync(me, new Board
        {
            TeamId = request.TeamId,
            Name = name,
            Description = description,
            Background = background,
            Visibility = visibility,
        });
        await builder.FillAsync(write, template?.Board ?? new BoardBlueprint
        {
            Labels = [.. _firstLabels.Select(c => new BlueprintLabel("", c))],
            Lists = [.. lists.Select(l => new BlueprintList { Name = l })],
        });
        write.Log(BoardActions.BoardCreated);
        activity.Add(me, ActivityActions.BoardCreated, new { boardId = write.Board.Id, name = PublicName(write.Board) }, request.TeamId);
        await write.CommitAsync();
        return TypedResults.Created($"{ApiV1.Prefix}/boards/{write.Board.Id}", await reader.SummaryAsync(me, (await grants.FindAsync(me, write.Board.Id))!));
    }

    private static async Task<Results<Ok<BoardDto>, ProblemHttpResult>> GetAsync(long id, HttpContext http, BoardGrants grants, BoardReader reader)
    {
        var me = http.Me();
        var grant = await grants.FindAsync(me, id, http.RequestAborted);
        if (BoardProblems.Refusal(grant, BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(await reader.BoardAsync(me, grant!, http.RequestAborted));
    }

    private static async Task<Results<Ok<BoardChangesDto>, ValidationProblem, ProblemHttpResult>> ChangesAsync(
        long id, long? since, HttpContext http, BoardGrants grants, BoardReader reader)
    {
        var me = http.Me();
        var grant = await grants.FindAsync(me, id, http.RequestAborted);
        if (BoardProblems.Refusal(grant, BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        if (since is null or < 0)
        {
            return ApiProblems.Invalid("since", "since is the revision you have, 0 or more.");
        }

        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(await reader.ChangesAsync(me, grant!, since.Value, http.RequestAborted));
    }

    private static async Task<Results<Ok<BoardSummaryDto>, ValidationProblem, ProblemHttpResult>> PatchAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, BoardGrants grants, BoardReader reader, ActivityLog activity)
    {
        var me = http.Me();
        var patch = await PatchFields.ReadAsync(http, "name", "description", "background", "visibility", "closed", "isTemplate");
        var begun = await writes.BeginAsync(me, id, BoardLevel.Manage, evenClosed: patch.Only("closed"));
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        var name = patch.Name("name", BoardLimits.BoardName);
        var description = patch.Block("description", BoardLimits.BoardDescription);
        var background = patch.Required("background", BoardColors.IsBackground, BackgroundMessage);
        var visibility = patch.Required("visibility", v => BoardVisibilities.All.Contains(v), BoardChecks.VisibilityMessage);
        var closed = patch.Flag("closed");
        var isTemplate = patch.Flag("isTemplate");
        if (patch.Errors.Count > 0)
        {
            return ApiProblems.Invalid(patch.Errors);
        }

        var board = write.Board;
        var changed = new List<string>();
        Change("name", name, board.Name, () => board.Name = name!);
        Change("description", description, board.Description, () => board.Description = description);
        Change("background", background, board.Background, () => board.Background = background!);
        if (patch.Has("visibility") && visibility != board.Visibility)
        {
            changed.Add("visibility");
            var before = await grants.ReadersAsync(board);
            board.Visibility = visibility!;
            if (visibility == BoardVisibilities.Private && write.Grant.BoardRole != BoardRoles.Admin)
            {
                await BoardMembers.SetAsync(db, board.Id, me, BoardRoles.Admin, write.Now);
            }

            await db.SaveChangesAsync();
            await BoardMembers.DropUnseenAsync(db, write, grants, before);
            activity.Add(me, ActivityActions.BoardVisibilityChanged, new { boardId = id, name = PublicName(board), visibility }, board.TeamId);
        }

        if (changed.Count > 0)
        {
            write.Log(BoardActions.BoardUpdated, details: new { fields = changed, name = board.Name, visibility = board.Visibility });
        }

        if (patch.Has("isTemplate") && isTemplate != board.IsTemplate)
        {
            board.IsTemplate = isTemplate;
            write.Log(BoardActions.BoardTemplated, details: new { isTemplate });
        }

        if (patch.Has("closed") && closed != board.ClosedAt is not null)
        {
            board.ClosedAt = closed ? write.Now : null;
            write.Log(closed ? BoardActions.BoardClosed : BoardActions.BoardReopened);
        }

        write.Home = true;
        await write.CommitAsync();
        return TypedResults.Ok(await reader.SummaryAsync(me, (await grants.FindAsync(me, id))!));

        void Change(string field, string? value, string? old, Action apply)
        {
            if (patch.Has(field) && value != old)
            {
                changed.Add(field);
                apply();
            }
        }
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, BoardGrants grants, ActivityLog activity)
    {
        var me = http.Me();
        var begun = await writes.BeginAsync(me, id, BoardLevel.Manage, evenClosed: true);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        if (write.Board.ClosedAt is null)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, "Close the board first. Deleting it can not be undone.");
        }

        // Read now: once the board is gone, so is the list of who was on it.
        foreach (var person in await grants.ReadersAsync(write.Board))
        {
            write.AlsoTell(person);
        }

        // The board's lists, cards and everything on them go with it in the database.
        db.Boards.Remove(write.Board);
        activity.Add(me, ActivityActions.BoardDeleted, new { boardId = id, name = PublicName(write.Board) }, write.Board.TeamId);
        write.Home = true;
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    /// <summary>A team Owner makes themselves an admin of one of the team's boards, for example when its only admin left.</summary>
    private static async Task<Results<Created<BoardSummaryDto>, ProblemHttpResult>> ClaimAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardReader reader, BoardFeed feed, ActivityLog activity, TimeProvider time)
    {
        var me = http.Me();
        if (await grants.FindAsync(me, id) is not { } grant)
        {
            return BoardProblems.NoBoard();
        }

        if (grant.TeamRole != TeamRoles.Owner)
        {
            return ApiProblems.Of(ProblemTypes.Forbidden, "Only an Owner of the team can claim its boards.");
        }

        var now = time.GetUtcNow();
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Boards.Where(b => b.Id == id).ExecuteUpdateAsync(b => b.SetProperty(x => x.Revision, x => x.Revision + 1));
        await BoardMembers.SetAsync(db, id, me, BoardRoles.Admin, now);
        db.BoardActivities.Add(new BoardActivity { BoardId = id, ActorId = me, Action = BoardActions.BoardClaimed, At = now });
        activity.Add(me, ActivityActions.BoardClaimed, new { boardId = id, name = PublicName(grant.Board) }, grant.Board.TeamId);
        await db.SaveChangesAsync();
        await transaction.CommitAsync();
        var claimed = (await grants.FindAsync(me, id))!;
        await feed.ChangedAsync(claimed.Board, home: true, []);
        return TypedResults.Created((string?)null, await reader.SummaryAsync(me, claimed));
    }
}

/// <summary>What one person keeps about a board for themselves: a star, watching it, when they last opened it, its place.</summary>
internal sealed class BoardMarks(AppDbContext db, BoardGrants grants, BoardFeed feed, TimeProvider time)
{
    public async Task<Results<NoContent, ProblemHttpResult>> SetAsync(HttpContext http, long boardId, Action<BoardUserState, DateTimeOffset> change)
    {
        var me = http.Me();
        if (BoardProblems.Refusal(await grants.FindAsync(me, boardId), BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        // Two windows opening the board at once both try to add the row; the second finds it there.
        for (var attempt = 0; ; attempt++)
        {
            var state = await db.BoardUserStates.SingleOrDefaultAsync(s => s.BoardId == boardId && s.UserId == me);
            if (state is null)
            {
                state = new BoardUserState { BoardId = boardId, UserId = me };
                db.BoardUserStates.Add(state);
            }

            change(state, time.GetUtcNow());
            if (await Writes.TrySaveAsync(db) || attempt > 0)
            {
                return TypedResults.NoContent();
            }

            db.Entry(state).State = EntityState.Detached;
        }
    }

    /// <summary>Puts the person's boards in another order. Boards they can not see are passed over, so none is given away.</summary>
    public async Task<Results<NoContent, ValidationProblem>> ArrangeAsync(HttpContext http, BoardOrderRequest request)
    {
        var wanted = request.BoardIds ?? [];
        if (wanted.Count is 0 or > BoardLimits.BoardsPerOrder || wanted.Distinct().Count() != wanted.Count)
        {
            return ApiProblems.Invalid("boardIds", $"boardIds is 1 to {BoardLimits.BoardsPerOrder} boards, each of them once.");
        }

        var me = http.Me();
        var mine = await grants.ListAsync(me, closed: false);
        var ids = mine.Select(g => g.Board.Id).ToList();

        // Two windows can both add the first rows; the second then finds them there.
        for (var attempt = 0; ; attempt++)
        {
            var states = await db.BoardUserStates.AsTracking().Where(s => s.UserId == me && ids.Contains(s.BoardId)).ToDictionaryAsync(s => s.BoardId);
            var now = BoardOrder.InPlace(ids, id => states.GetValueOrDefault(id)?.Place).ToList();
            var place = 0;
            foreach (var id in BoardOrder.Arrange(now, wanted))
            {
                if (!states.TryGetValue(id, out var state))
                {
                    state = new BoardUserState { BoardId = id, UserId = me };
                    db.BoardUserStates.Add(state);
                }

                state.Place = ++place;
            }

            if (await Writes.TrySaveAsync(db) || attempt > 0)
            {
                break;
            }

            db.ChangeTracker.Clear();
        }

        // Only their own devices: nobody else's list looks any different.
        if (mine.FirstOrDefault(g => wanted.Contains(g.Board.Id)) is { } moved)
        {
            await feed.SendAsync(moved.Board, home: true, [me]);
        }

        return TypedResults.NoContent();
    }
}
