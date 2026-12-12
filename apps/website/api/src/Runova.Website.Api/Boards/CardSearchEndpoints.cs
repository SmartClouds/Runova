using System.Globalization;
using System.Linq.Expressions;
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

/// <summary>Finding cards across every board a person can read, their own work, and how often they get emails (E139).</summary>
internal static class CardSearchEndpoints
{
    /// <summary>Nobody works through more than this, and it keeps one answer a size phones can take.</summary>
    private const int MaxAssigned = 500;

    public static RouteGroupBuilder MapCardSearch(this RouteGroupBuilder api)
    {
        api.MapGet("/cards", SearchAsync);
        api.MapGet("/accounts/me/assignments", AssignmentsAsync);
        api.MapGet("/accounts/me/board-preferences", PreferencesAsync);
        api.MapPut("/accounts/me/board-preferences", SetPreferencesAsync);
        return api;
    }

    private static async Task<Results<Ok<Page<CardHitDto>>, ValidationProblem>> SearchAsync(
        string? q, int? page, int? pageSize, HttpContext http, AppDbContext db, BoardGrants grants, BoardReader reader, TimeProvider time)
    {
        var request = PageRequest.Parse(page, pageSize, out var errors);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        http.Response.Headers.CacheControl = HttpCaching.Private;
        var me = http.Me();
        var terms = CardQuery.Parse(q);
        var boards = await ReadableAsync(grants, me, http.RequestAborted);
        if (terms.Count == 0 || boards.Count == 0)
        {
            return TypedResults.Ok(Page.Of<CardHitDto>([], request, 0));
        }

        var archived = terms.Any(t => t is { Kind: CardTermKind.Is, Value: "archived", Not: false });
        var readable = boards.Keys.ToList();
        var cards = (archived ? reader.ArchivedCards() : reader.OpenCards()).Where(c => readable.Contains(c.BoardId));
        var now = time.GetUtcNow();
        foreach (var term in terms.Where(t => t is not { Kind: CardTermKind.Is, Value: "archived" }))
        {
            var match = Match(db, term, me, now);
            cards = cards.Where(term.Not ? Expression.Lambda<Func<Card, bool>>(Expression.Not(match.Body), match.Parameters) : match);
        }

        var total = await cards.CountAsync(http.RequestAborted);
        var found = await reader.CardsAsync(cards.OrderByDescending(c => c.UpdatedAt).ThenByDescending(c => c.Id).Skip(request.Skip).Take(request.Size), http.RequestAborted);
        var result = Page.Of(await ToHitsAsync(db, boards, found), request, total);
        PageLinks.Set(http, result);
        return TypedResults.Ok(result);
    }

    private static async Task<Ok<AssignmentsDto>> AssignmentsAsync(HttpContext http, AppDbContext db, BoardGrants grants, BoardReader reader)
    {
        http.Response.Headers.CacheControl = HttpCaching.Private;
        var me = http.Me();
        var boards = await ReadableAsync(grants, me, http.RequestAborted);

        // A template is nobody's work, whether it is one card or the whole board.
        var readable = boards.Values.Where(b => !b.Board.IsTemplate).Select(b => b.Board.Id).ToList();
        var open = reader.OpenCards().Where(c => readable.Contains(c.BoardId) && c.CompletedAt == null && !c.IsTemplate);
        var cards = await reader.CardsAsync(
            open.Where(c => db.CardMembers.Any(m => m.CardId == c.Id && m.UserId == me)).OrderBy(c => c.DueAt == null).ThenBy(c => c.DueAt).ThenBy(c => c.Id).Take(MaxAssigned),
            http.RequestAborted);
        var items = await (
            from item in db.ChecklistItems.AsNoTracking()
            where item.AssigneeId == me && item.DoneAt == null
            join card in open on item.CardId equals card.Id
            orderby item.DueAt == null, item.DueAt, item.Id
            select new { Item = item, card.Title, card.Number, card.BoardId }).Take(MaxAssigned).ToListAsync(http.RequestAborted);
        return TypedResults.Ok(new AssignmentsDto(
            await ToHitsAsync(db, boards, cards),
            [.. items.Select(i => BoardMapper.ToAssigned(i.Item, i.Title, i.Number, i.BoardId, boards[i.BoardId].Board.Name, boards[i.BoardId].Board.Background))]));
    }

    private static async Task<Ok<BoardPreferencesDto>> PreferencesAsync(HttpContext http, AppDbContext db)
    {
        http.Response.Headers.CacheControl = HttpCaching.Private;
        var me = http.Me();
        return TypedResults.Ok(new BoardPreferencesDto(
            await db.BoardEmailPreferences.Where(p => p.UserId == me).Select(p => p.Frequency).SingleOrDefaultAsync() ?? BoardEmailFrequencies.Hourly));
    }

    private static async Task<Results<Ok<BoardPreferencesDto>, ValidationProblem>> SetPreferencesAsync(
        BoardPreferencesDto request, HttpContext http, AppDbContext db)
    {
        if (!BoardEmailFrequencies.All.Contains(request.Emails))
        {
            return ApiProblems.Invalid("emails", $"emails is one of {string.Join(", ", BoardEmailFrequencies.All)}.");
        }

        var me = http.Me();
        await db.Database.ExecuteSqlAsync(
            $"""
            INSERT INTO "BoardEmailPreferences" ("UserId", "Frequency") VALUES ({me}, {request.Emails})
            ON CONFLICT ("UserId") DO UPDATE SET "Frequency" = {request.Emails}
            """);
        return TypedResults.Ok(request);
    }

    private static async Task<Dictionary<long, BoardGrant>> ReadableAsync(BoardGrants grants, long me, CancellationToken cancellationToken) =>
        (await grants.ListAsync(me, closed: false, cancellationToken)).Where(g => g.Level >= BoardLevel.Read).ToDictionary(g => g.Board.Id);

    private static async Task<List<CardHitDto>> ToHitsAsync(AppDbContext db, Dictionary<long, BoardGrant> boards, IReadOnlyList<CardDto> cards)
    {
        var listIds = cards.Select(c => c.ListId).Distinct().ToList();
        var lists = await db.BoardLists.AsNoTracking().Where(l => listIds.Contains(l.Id)).ToDictionaryAsync(l => l.Id, l => l.Name);
        return [.. cards.Select(c => BoardMapper.ToHit(boards[c.BoardId].Board, c, lists[c.ListId], boards[c.BoardId].TeamName))];
    }

    /// <summary>What one term asks of a card. What people typed only ever goes into parameters, and its <c>%</c> and <c>_</c> are letters.</summary>
    private static Expression<Func<Card, bool>> Match(AppDbContext db, CardTerm term, long me, DateTimeOffset now)
    {
        var like = BoardText.Containing(term.Value);
        const string escape = BoardText.LikeEscape;
        return (term.Kind, term.Value) switch
        {
            (CardTermKind.Number, var value) => Numbered(int.Parse(value, CultureInfo.InvariantCulture)),
            (CardTermKind.Member, "me") => c => db.CardMembers.Any(m => m.CardId == c.Id && m.UserId == me),
            (CardTermKind.Member, _) => c => db.CardMembers.Any(m => m.CardId == c.Id && db.Users.Any(u => u.Id == m.UserId && EF.Functions.ILike(u.DisplayName, like, escape))),
            (CardTermKind.Label, var value) => c => db.CardLabels.Any(l => l.CardId == c.Id && db.BoardLabels.Any(b => b.Id == l.LabelId && (b.Color == value || EF.Functions.ILike(b.Name, like, escape)))),
            (CardTermKind.List, _) => c => db.BoardLists.Any(l => l.Id == c.ListId && EF.Functions.ILike(l.Name, like, escape)),
            (CardTermKind.Board, _) => c => db.Boards.Any(b => b.Id == c.BoardId && EF.Functions.ILike(b.Name, like, escape)),
            (CardTermKind.Due, "overdue") => c => c.DueAt != null && c.DueAt < now && c.CompletedAt == null,
            (CardTermKind.Due, "day") => Within(now, now.AddDays(1)),
            (CardTermKind.Due, "week") => Within(now, now.AddDays(7)),
            (CardTermKind.Due, "month") => Within(now, now.AddDays(30)),
            (CardTermKind.Due, "none") => c => c.DueAt == null,
            (CardTermKind.Due, _) => c => c.DueAt != null,
            (CardTermKind.Is, "open") => c => c.CompletedAt == null,
            (CardTermKind.Is, "done") => c => c.CompletedAt != null,
            (CardTermKind.Is, "template") => c => c.IsTemplate,
            (CardTermKind.Is, "starred") => c => db.BoardUserStates.Any(s => s.BoardId == c.BoardId && s.UserId == me && s.StarredAt != null),
            (CardTermKind.Is, _) => c => db.CardWatchers.Any(w => w.CardId == c.Id && w.UserId == me),
            (CardTermKind.Has, "description") => c => c.Description != null,
            (CardTermKind.Has, "checklist") => c => db.ChecklistItems.Any(i => i.CardId == c.Id),
            (CardTermKind.Has, "comments") => c => db.CardComments.Any(x => x.CardId == c.Id),
            (CardTermKind.Has, "files") => c => db.BoardAttachments.Any(a => a.CardId == c.Id),
            (CardTermKind.Has, "members") => c => db.CardMembers.Any(m => m.CardId == c.Id),
            (CardTermKind.Has, "labels") => c => db.CardLabels.Any(l => l.CardId == c.Id),
            (CardTermKind.Has, _) => c => c.CoverColor != null || c.CoverFileId != null,
            _ => c => EF.Functions.ILike(c.Title, like, escape)
                || (c.Description != null && EF.Functions.ILike(c.Description, like, escape))
                || db.ChecklistItems.Any(i => i.CardId == c.Id && EF.Functions.ILike(i.Text, like, escape))
                || db.CardComments.Any(x => x.CardId == c.Id && EF.Functions.ILike(x.Text, like, escape)),
        };
    }

    private static Expression<Func<Card, bool>> Numbered(int number) => c => c.Number == number;

    private static Expression<Func<Card, bool>> Within(DateTimeOffset from, DateTimeOffset to) => c => c.DueAt >= from && c.DueAt < to;
}
