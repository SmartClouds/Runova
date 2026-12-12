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

/// <summary>What people say about a card (E139): comments, reactions, votes, and watching it.</summary>
internal static class CardCommentEndpoints
{
    private const string Missing = "comment";
    private const int Excerpt = 200;

    public static RouteGroupBuilder MapCardComments(this RouteGroupBuilder api)
    {
        api.MapGet("/cards/{id:long}/comments", ListAsync);
        api.MapPost("/cards/{id:long}/comments", CreateAsync).WithMetadata(Idempotent.Instance);
        api.MapPatch("/card-comments/{id:long}", EditAsync).Accepts<CardCommentRequest>("application/merge-patch+json");
        api.MapDelete("/card-comments/{id:long}", DeleteAsync);
        api.MapPut("/card-comments/{id:long}/reactions/{name}", ReactAsync);
        api.MapDelete("/card-comments/{id:long}/reactions/{name}", UnreactAsync);
        api.MapPut("/cards/{id:long}/votes/current", VoteAsync);
        api.MapDelete("/cards/{id:long}/votes/current", UnvoteAsync);
        api.MapPut("/cards/{id:long}/watches/current", (long id, HttpContext http, AppDbContext db, BoardGrants grants) => WatchAsync(id, true, http, db, grants));
        api.MapDelete("/cards/{id:long}/watches/current", (long id, HttpContext http, AppDbContext db, BoardGrants grants) => WatchAsync(id, false, http, db, grants));
        return api;
    }

    private static Task<long?> CardOfAsync(AppDbContext db, long id) =>
        db.CardComments.Where(c => c.Id == id).Select(c => (long?)c.CardId).SingleOrDefaultAsync();

    private static async Task<Results<Ok<Page<CardCommentDto>>, ValidationProblem, ProblemHttpResult>> ListAsync(
        long id, int? page, int? pageSize, HttpContext http, AppDbContext db, BoardGrants grants)
    {
        if (!await grants.ReadsCardAsync(http.Me(), id))
        {
            return BoardProblems.NoCard();
        }

        var request = PageRequest.Parse(page, pageSize, out var errors);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var all = db.CardComments.AsNoTracking().Where(c => c.CardId == id);
        var total = await all.CountAsync();
        var rows = await all.OrderByDescending(c => c.Id).Skip(request.Skip).Take(request.Size).ToListAsync();
        var result = Page.Of(await ToDtosAsync(db, rows), request, total);
        PageLinks.Set(http, result);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(result);
    }

    private static async Task<Results<Created<CardCommentDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, CardCommentRequest request, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<CardCommentDto>(http, id, "card", async (write, card) =>
        {
            var errors = new Dictionary<string, string[]>();
            if (Text(errors, request.Text) is not { } text)
            {
                return errors;
            }

            if (await db.CardComments.CountAsync(c => c.CardId == id) >= BoardLimits.CommentsPerCard)
            {
                return BoardProblems.CardFull("comments", BoardLimits.CommentsPerCard);
            }

            var comment = new CardComment { CardId = id, AuthorId = write.ActorId, Text = text, CreatedAt = write.Now };
            db.CardComments.Add(comment);
            await db.SaveChangesAsync();
            var excerpt = BoardMentions.Plain(text, Excerpt);
            write.Log(BoardActions.CommentAdded, id, new { card = card.Title, commentId = comment.Id, text = excerpt });
            await TellMentionedAsync(db, write, card, text, excerpt, new HashSet<long>());
            write.Tell(BoardNotices.Commented, card, $"{BoardNotices.Actor} commented on {card.Title}", body: excerpt);
            return (await ToDtosAsync(db, [comment]))[0];
        })).Created();

    private static async Task<Results<Ok<CardCommentDto>, ValidationProblem, ProblemHttpResult>> EditAsync(
        long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<CardCommentDto>(http, await CardOfAsync(db, id), Missing, async (write, card) =>
        {
            var patch = await PatchFields.ReadAsync(http, "text");
            if (await db.CardComments.SingleOrDefaultAsync(c => c.Id == id) is not { } comment)
            {
                return BoardProblems.No(Missing);
            }

            if (comment.AuthorId != write.ActorId)
            {
                return ApiProblems.Of(ProblemTypes.Forbidden, "Only the one who wrote a comment can change it.");
            }

            var text = Text(patch.Errors, patch.Raw("text"));
            if (patch.Errors.Count > 0)
            {
                return patch.Errors;
            }

            var before = BoardMentions.In(comment.Text);
            comment.Text = text!;
            comment.EditedAt = write.Now;
            await TellMentionedAsync(db, write, card, text!, BoardMentions.Plain(text!, Excerpt), before.UserIds, before.Everyone);
            return (await ToDtosAsync(db, [comment]))[0];
        })).Ok();

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, await CardOfAsync(db, id), Missing, async (write, card) =>
        {
            if (await db.CardComments.SingleOrDefaultAsync(c => c.Id == id) is not { } comment)
            {
                return BoardProblems.No(Missing);
            }

            if (comment.AuthorId != write.ActorId && write.Grant.Level < BoardLevel.Manage)
            {
                return ApiProblems.Of(ProblemTypes.Forbidden, "Only the one who wrote a comment, or an admin of the board, can delete it.");
            }

            db.CardComments.Remove(comment);
            write.Log(BoardActions.CommentDeleted, card.Id, new { card = card.Title });
            return true;
        })).Done();

    private static async Task<Results<NoContent, ProblemHttpResult>> ReactAsync(long id, string name, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, CommentReactions.All.Contains(name) ? await CardOfAsync(db, id) : null, "comment or reaction", async (write, _) =>
        {
            if (!await db.CardComments.AnyAsync(c => c.Id == id))
            {
                return BoardProblems.No(Missing);
            }

            if (await db.CommentReactions.AnyAsync(r => r.CommentId == id && r.UserId == write.ActorId && r.Name == name))
            {
                return false;
            }

            db.CommentReactions.Add(new CommentReaction { CommentId = id, UserId = write.ActorId, Name = name });
            return true;
        })).Done();

    private static async Task<Results<NoContent, ProblemHttpResult>> UnreactAsync(long id, string name, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, await CardOfAsync(db, id), Missing, async (write, _) =>
            await db.CommentReactions.Where(r => r.CommentId == id && r.UserId == write.ActorId && r.Name == name).ExecuteDeleteAsync() > 0)).Done();

    private static async Task<Results<NoContent, ProblemHttpResult>> VoteAsync(long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, id, "card", async (write, _) =>
        {
            if (await db.CardVotes.AnyAsync(v => v.CardId == id && v.UserId == write.ActorId))
            {
                return false;
            }

            db.CardVotes.Add(new CardVote { CardId = id, UserId = write.ActorId });
            return true;
        })).Done();

    private static async Task<Results<NoContent, ProblemHttpResult>> UnvoteAsync(long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, id, "card", async (write, _) =>
            await db.CardVotes.Where(v => v.CardId == id && v.UserId == write.ActorId).ExecuteDeleteAsync() > 0)).Done();

    /// <summary>Watching is the person's own, so it takes no more than reading the card and changes nothing on the board.</summary>
    private static async Task<Results<NoContent, ProblemHttpResult>> WatchAsync(long id, bool watch, HttpContext http, AppDbContext db, BoardGrants grants)
    {
        var me = http.Me();
        if (!await grants.ReadsCardAsync(me, id))
        {
            return BoardProblems.NoCard();
        }

        if (watch)
        {
            await db.Database.ExecuteSqlAsync($"""INSERT INTO "CardWatchers" ("CardId", "UserId") VALUES ({id}, {me}) ON CONFLICT DO NOTHING""");
        }
        else
        {
            await db.CardWatchers.Where(w => w.CardId == id && w.UserId == me).ExecuteDeleteAsync();
        }

        return TypedResults.NoContent();
    }

    private static string? Text(Dictionary<string, string[]> errors, string? given)
    {
        var text = BoardChecks.Block(errors, "text", given, BoardLimits.Comment);
        if (text is null)
        {
            errors["text"] = ["Write something first."];
        }

        return errors.Count > 0 ? null : text;
    }

    /// <summary>Tells the people a comment names, except those it already named before it was edited.</summary>
    private static async Task TellMentionedAsync(
        AppDbContext db, BoardWrite write, Card card, string text, string excerpt, IReadOnlySet<long> before, bool everyoneBefore = false)
    {
        var mentioned = BoardMentions.In(text);
        var people = mentioned.UserIds.Except(before).ToHashSet();
        if (mentioned.Everyone && !everyoneBefore)
        {
            people.UnionWith(await db.TeamMembers.Where(m => m.TeamId == write.Board.TeamId).Select(m => m.UserId).ToListAsync());
        }

        if (people.Count > 0)
        {
            write.Tell(BoardNotices.Mentioned, card, $"{BoardNotices.Actor} mentioned you on {card.Title}", people, excerpt);
        }
    }

    private static async Task<List<CardCommentDto>> ToDtosAsync(AppDbContext db, List<CardComment> comments)
    {
        var ids = comments.ConvertAll(c => c.Id);
        var authors = comments.Select(c => c.AuthorId).OfType<long>().Distinct().ToList();
        var names = await db.Users.AsNoTracking().Where(u => authors.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName);
        var reactions = (await db.CommentReactions.AsNoTracking().Where(r => ids.Contains(r.CommentId)).OrderBy(r => r.UserId).ToListAsync()).ToLookup(r => r.CommentId);
        return comments.ConvertAll(c => BoardMapper.ToDto(
            c,
            c.AuthorId is { } author ? names.GetValueOrDefault(author) : null,
            [.. CommentReactions.All
                .Select(name => new CommentReactionDto(name, [.. reactions[c.Id].Where(r => r.Name == name).Select(r => r.UserId)]))
                .Where(r => r.UserIds.Count > 0)]));
    }
}
