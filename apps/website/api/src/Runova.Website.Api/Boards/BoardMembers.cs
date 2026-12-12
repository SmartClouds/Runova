using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>Who is on a board with a role of their own, and what happens to their cards when they leave.</summary>
internal static class BoardMembers
{
    public static RouteGroupBuilder MapBoardMembers(this RouteGroupBuilder api)
    {
        api.MapPut("/boards/{id:long}/members/{userId:long}", PutAsync);
        api.MapDelete("/boards/{id:long}/members/{userId:long}", DeleteAsync);
        return api;
    }

    private static async Task<Results<Ok<BoardPersonDto>, ValidationProblem, ProblemHttpResult>> PutAsync(
        long id, long userId, BoardMemberRequest request, HttpContext http, AppDbContext db, BoardWrites writes, BoardGrants grants)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Manage);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        if (request.Role is null || !BoardRoles.All.Contains(request.Role))
        {
            return ApiProblems.Invalid("role", "role is admin, member or viewer.");
        }

        var name = await db.TeamMembers.Where(m => m.TeamId == write.Board.TeamId && m.UserId == userId)
            .Join(db.Users, m => m.UserId, u => u.Id, (_, u) => u.DisplayName).SingleOrDefaultAsync();
        if (name is null)
        {
            return ApiProblems.Of(ProblemTypes.NotFound, "That account is not in the board's team.");
        }

        if (request.Role != BoardRoles.Admin && await IsLastAdminAsync(db, write.Board, userId))
        {
            return NeedsAdmin();
        }

        var before = await grants.ReadersAsync(write.Board);
        await SetAsync(db, id, userId, request.Role, write.Now);
        await db.SaveChangesAsync();
        await DropUnseenAsync(db, write, grants, before);
        write.Log(BoardActions.MemberSet, details: new { userId, name, role = request.Role });
        write.Home = true;
        await write.CommitAsync();
        return TypedResults.Ok((await grants.PeopleAsync(write.Board)).Single(p => p.UserId == userId));
    }

    /// <summary>Takes someone off the board. Anyone may take themselves off.</summary>
    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(
        long id, long userId, HttpContext http, AppDbContext db, BoardWrites writes, BoardGrants grants)
    {
        var me = http.Me();
        var begun = await writes.BeginAsync(me, id, userId == me ? BoardLevel.Read : BoardLevel.Manage);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        if (await db.BoardMembers.SingleOrDefaultAsync(m => m.BoardId == id && m.UserId == userId) is not { } member)
        {
            return ApiProblems.Of(ProblemTypes.NotFound, "That account was not added to the board.");
        }

        if (await IsLastAdminAsync(db, write.Board, userId))
        {
            return NeedsAdmin();
        }

        var before = await grants.ReadersAsync(write.Board);
        var name = await db.Users.Where(u => u.Id == userId).Select(u => u.DisplayName).SingleAsync();
        db.BoardMembers.Remove(member);
        await db.SaveChangesAsync();
        await DropUnseenAsync(db, write, grants, before);
        write.Log(BoardActions.MemberRemoved, details: new { userId, name });
        write.Home = true;
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static ProblemHttpResult NeedsAdmin() =>
        ApiProblems.Of(ProblemTypes.Conflict, "A private board needs an admin. Make someone else an admin first, or delete the board.");

    /// <summary>
    /// Whether a private board would have nobody left to manage it. A team Viewer never manages a
    /// board, so one who is its admin in name does not count. A team board always has the team's
    /// Owners.
    /// </summary>
    private static async Task<bool> IsLastAdminAsync(AppDbContext db, Board board, long userId) =>
        board.Visibility == BoardVisibilities.Private
        && await db.BoardMembers.AnyAsync(m => m.BoardId == board.Id && m.UserId == userId && m.Role == BoardRoles.Admin)
        && !await db.BoardMembers.AnyAsync(m => m.BoardId == board.Id && m.UserId != userId && m.Role == BoardRoles.Admin
            && db.TeamMembers.Any(t => t.TeamId == board.TeamId && t.UserId == m.UserId && t.Role != TeamRoles.Viewer));

    /// <summary>Adds someone with the role, or changes the role they have.</summary>
    public static async Task SetAsync(AppDbContext db, long boardId, long userId, string role, DateTimeOffset now)
    {
        if (await db.BoardMembers.SingleOrDefaultAsync(m => m.BoardId == boardId && m.UserId == userId) is { } member)
        {
            member.Role = role;
            return;
        }

        db.BoardMembers.Add(new BoardMember { BoardId = boardId, UserId = userId, Role = role, AddedAt = now });
    }

    /// <summary>
    /// After a change to who can read the board is saved: takes those who no longer can off its
    /// cards, and tells them too, so their app closes it.
    /// </summary>
    public static async Task DropUnseenAsync(AppDbContext db, BoardWrite write, BoardGrants grants, IReadOnlySet<long> before)
    {
        var gone = before.Except(await grants.ReadersAsync(write.Board)).ToList();
        foreach (var person in gone)
        {
            write.AlsoTell(person);
        }

        await UnassignAsync(db, write.Board, gone);
    }

    /// <summary>
    /// Takes people off every card and checklist item of a board and marks those cards changed. The board's row must be
    /// locked and have its new revision.
    /// </summary>
    private static async Task UnassignAsync(AppDbContext db, Board board, List<long> userIds)
    {
        if (userIds.Count == 0)
        {
            return;
        }

        await db.Cards
            .Where(c => c.BoardId == board.Id
                && (db.CardMembers.Any(m => m.CardId == c.Id && userIds.Contains(m.UserId))
                    || db.ChecklistItems.Any(i => i.CardId == c.Id && i.AssigneeId != null && userIds.Contains(i.AssigneeId.Value))))
            .ExecuteUpdateAsync(c => c.SetProperty(x => x.Revision, board.Revision));
        await db.CardMembers
            .Where(m => userIds.Contains(m.UserId) && db.Cards.Any(c => c.Id == m.CardId && c.BoardId == board.Id))
            .ExecuteDeleteAsync();
        await db.CardWatchers
            .Where(w => userIds.Contains(w.UserId) && db.Cards.Any(c => c.Id == w.CardId && c.BoardId == board.Id))
            .ExecuteDeleteAsync();
        await db.ChecklistItems
            .Where(i => i.AssigneeId != null && userIds.Contains(i.AssigneeId.Value) && db.Cards.Any(c => c.Id == i.CardId && c.BoardId == board.Id))
            .ExecuteUpdateAsync(i => i.SetProperty(x => x.AssigneeId, (long?)null));
    }

    /// <summary>
    /// Someone left a team, or their account is being deleted: they come off its boards and cards.
    /// Runs inside the caller's transaction, and returns the boards that changed, for
    /// <see cref="BoardFeed"/> once it is committed.
    /// </summary>
    public static async Task<IReadOnlyList<Board>> LeaveTeamAsync(AppDbContext db, long teamId, long userId)
    {
        var boards = await db.Boards
            .FromSql($"SELECT * FROM \"Boards\" WHERE \"TeamId\" = {teamId} ORDER BY \"Id\" FOR UPDATE")
            .AsTracking()
            .ToListAsync();
        foreach (var board in boards)
        {
            board.Revision++;
            await UnassignAsync(db, board, [userId]);
        }

        var ids = boards.ConvertAll(b => b.Id);
        await db.BoardMembers.Where(m => m.UserId == userId && ids.Contains(m.BoardId)).ExecuteDeleteAsync();
        await db.BoardUserStates.Where(s => s.UserId == userId && ids.Contains(s.BoardId)).ExecuteDeleteAsync();
        await db.SaveChangesAsync();
        return boards;
    }
}
