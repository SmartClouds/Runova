using System.Globalization;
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

/// <summary>Cards (E138): making, reading, changing, moving, copying, archiving and deleting them.</summary>
internal static class CardEndpoints
{
    public static RouteGroupBuilder MapCards(this RouteGroupBuilder api)
    {
        api.MapPost("/board-lists/{id:long}/cards", CreateAsync).WithMetadata(Idempotent.Instance);
        api.MapGet("/boards/{id:long}/archived-cards", ArchivedAsync);
        api.MapGet("/cards/{id:long}", GetAsync);
        api.MapPatch("/cards/{id:long}", PatchAsync).Accepts<CardPatch>("application/merge-patch+json");
        api.MapDelete("/cards/{id:long}", DeleteAsync);
        api.MapPost("/cards/{id:long}/moves", MoveAsync);
        api.MapPost("/cards/{id:long}/copies", CopyAsync).WithMetadata(Idempotent.Instance);
        api.MapPut("/cards/{id:long}/labels/{labelId:long}", AddLabelAsync);
        api.MapDelete("/cards/{id:long}/labels/{labelId:long}", RemoveLabelAsync);
        api.MapPut("/cards/{id:long}/members/{userId:long}", AddMemberAsync);
        api.MapDelete("/cards/{id:long}/members/{userId:long}", RemoveMemberAsync);
        return api;
    }

    /// <summary>Opens a change on the card's board and reads the card in it, or says why not.</summary>
    internal static async Task<(BoardWrite? Write, Card? Card, ProblemHttpResult? Problem)> BeginAsync(
        long cardId, HttpContext http, AppDbContext db, BoardWrites writes, long? otherBoardId = null)
    {
        if (await db.Cards.Where(c => c.Id == cardId).Select(c => (long?)c.BoardId).SingleOrDefaultAsync() is not { } boardId)
        {
            return (null, null, BoardProblems.NoCard());
        }

        var begun = await writes.BeginAsync(http.Me(), boardId, BoardLevel.Write, otherBoardId: otherBoardId);
        if (begun.Write is not { } write)
        {
            return (null, null, begun.Problem);
        }

        // Read under the lock: it may have been deleted or moved away while this waited.
        if (await db.Cards.SingleOrDefaultAsync(c => c.Id == cardId && c.BoardId == boardId) is { } card)
        {
            return (write, card, null);
        }

        await write.DisposeAsync();
        return (null, null, BoardProblems.NoCard());
    }

    private static async Task<Results<Created<CardDto>, ValidationProblem, ProblemHttpResult>> CreateAsync(
        long id, CardRequest request, HttpContext http, AppDbContext db, BoardWrites writes, BoardGrants grants, BoardReader reader, CardTransfer transfer)
    {
        if (await db.BoardLists.Where(l => l.Id == id).Select(l => (long?)l.BoardId).SingleOrDefaultAsync() is not { } boardId)
        {
            return BoardProblems.NoList();
        }

        var begun = await writes.BeginAsync(http.Me(), boardId, BoardLevel.Write);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        if (await db.BoardLists.SingleOrDefaultAsync(l => l.Id == id && l.BoardId == boardId && l.ArchivedAt == null) is not { } list)
        {
            return BoardProblems.NoList();
        }

        var errors = new Dictionary<string, string[]>();
        var title = BoardChecks.Name(errors, "title", request.Title, BoardLimits.CardTitle);
        var description = BoardChecks.Block(errors, "description", request.Description, BoardLimits.CardDescription);
        BoardChecks.LabelColor(errors, "coverColor", request.CoverColor, required: false);
        var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId);
        CheckDates(errors, request.StartAt, request.DueAt);
        var labels = (request.LabelIds ?? []).Distinct().ToList();
        if (labels.Count > 0 && await db.BoardLabels.CountAsync(l => l.BoardId == boardId && labels.Contains(l.Id)) != labels.Count)
        {
            errors["labelIds"] = ["Each label has to be one of this board's."];
        }

        var members = (request.MemberIds ?? []).Distinct().ToList();
        if (members.Count > 0 && !(await grants.ReadersAsync(write.Board)).IsSupersetOf(members))
        {
            errors["memberIds"] = ["Each person has to be able to open this board."];
        }

        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        if (await transfer.NoRoomAsync(boardId, 1) is { } full)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, full);
        }

        var card = CardTransfer.NewCard(write, id, title);
        card.Description = description;
        card.CoverColor = request.CoverColor;
        card.StartAt = request.StartAt?.ToUniversalTime();
        card.DueAt = request.DueAt?.ToUniversalTime();
        write.Stamp(Positions.Place(card, await transfer.OpenCardsAsync(id), place));
        db.Cards.Add(card);
        await db.SaveChangesAsync();
        db.CardLabels.AddRange(labels.Select(l => new CardLabel { CardId = card.Id, LabelId = l }));
        db.CardMembers.AddRange(members.Select(m => new CardMember { CardId = card.Id, UserId = m, AssignedAt = write.Now }));
        write.Log(BoardActions.CardCreated, card.Id, new { card = title, list = list.Name });
        if (members.Count > 0)
        {
            TellAssigned(write, card, members);
        }

        await write.CommitAsync();
        return TypedResults.Created($"{ApiV1.Prefix}/cards/{card.Id}", await reader.CardAsync(card.Id));
    }

    private static async Task<Results<Ok<Page<CardDto>>, ValidationProblem, ProblemHttpResult>> ArchivedAsync(
        long id, string? q, int? page, int? pageSize, HttpContext http, AppDbContext db, BoardGrants grants, BoardReader reader)
    {
        if (BoardProblems.Refusal(await grants.FindAsync(http.Me(), id), BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        var request = PageRequest.Parse(page, pageSize, out var errors);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var cards = db.Cards.AsNoTracking().Where(c => c.BoardId == id && c.ArchivedAt != null);
        if (!string.IsNullOrWhiteSpace(q))
        {
            var pattern = BoardText.Containing(q);
            cards = cards.Where(c => EF.Functions.ILike(c.Title, pattern, BoardText.LikeEscape));
        }

        var total = await cards.CountAsync();
        var items = await reader.CardsAsync(cards.OrderByDescending(c => c.ArchivedAt).ThenByDescending(c => c.Id).Skip(request.Skip).Take(request.Size));
        var result = Page.Of(items, request, total);
        PageLinks.Set(http, result);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(result);
    }

    private static async Task<Results<Ok<CardDetailDto>, ProblemHttpResult>> GetAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardReader reader)
    {
        if (await db.Cards.AsNoTracking().SingleOrDefaultAsync(c => c.Id == id) is not { } card
            || BoardProblems.Refusal(await grants.FindAsync(http.Me(), card.BoardId), BoardLevel.Read) is not null)
        {
            return BoardProblems.NoCard();
        }

        SetETag(http, card);
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(await reader.CardDetailAsync(http.Me(), card));
    }

    private static async Task<Results<Ok<CardDetailDto>, ValidationProblem, ProblemHttpResult>> PatchAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, BoardReader reader, CardTransfer transfer)
    {
        var (write, card, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || card is null)
        {
            return problem!;
        }

        await using var _ = write;
        var patch = await PatchFields.ReadAsync(http, "title", "description", "coverColor", "coverFileId", "location", "startAt", "dueAt", "remindMinutes", "repeat", "completed", "archived");
        var title = patch.Name("title", BoardLimits.CardTitle);
        var description = patch.Block("description", BoardLimits.CardDescription);
        var cover = patch.OneOf("coverColor", BoardColors.IsLabel, BoardChecks.LabelColorMessage);
        var startAt = patch.Has("startAt") ? patch.Time("startAt") : card.StartAt;
        var dueAt = patch.Has("dueAt") ? patch.Time("dueAt") : card.DueAt;
        var coverFile = patch.Id("coverFileId");
        if (coverFile is not null && !await db.BoardAttachments.AnyAsync(a => a.Id == coverFile && a.CardId == id && a.PreviewPath != null))
        {
            patch.Errors.TryAdd("coverFileId", ["The cover is one of the card's own pictures."]);
        }

        var location = patch.Caption("location", BoardLimits.Location);
        var remind = patch.Has("remindMinutes") ? patch.Number("remindMinutes", 0, BoardLimits.MaxReminder) : card.RemindMinutes;
        var repeat = RepeatOf(patch, dueAt);
        var completed = patch.Flag("completed");
        var archived = patch.Flag("archived");
        if (patch.Has("startAt") || patch.Has("dueAt"))
        {
            CheckDates(patch.Errors, startAt, dueAt);
        }

        if (patch.Errors.Count > 0)
        {
            return ApiProblems.Invalid(patch.Errors);
        }

        if (patch.Has("title") || patch.Has("description"))
        {
            if (Versions.CheckIfMatch(http.Request, (uint)card.ContentRevision) is { } stale)
            {
                return stale;
            }

            var was = card.Title;
            card.Title = patch.Has("title") ? title! : card.Title;
            card.Description = patch.Has("description") ? description : card.Description;
            card.ContentRevision = write.Board.Revision;
            write.Log(BoardActions.CardUpdated, id, new { card = card.Title, was = was == card.Title ? null : was, description = patch.Has("description") });
        }

        // A card has one cover: a picture takes the place of a color, and the other way round.
        card.CoverFileId = patch.Has("coverFileId") ? coverFile : cover is not null ? null : card.CoverFileId;
        card.CoverColor = patch.Has("coverColor") ? cover : coverFile is not null ? null : card.CoverColor;
        card.Location = patch.Has("location") ? (location.Length > 0 ? location : null) : card.Location;
        var datesChanged = dueAt != card.DueAt || remind != card.RemindMinutes;
        if (startAt != card.StartAt || dueAt != card.DueAt)
        {
            (card.StartAt, card.DueAt) = (startAt, dueAt);
            write.Log(BoardActions.CardDatesChanged, id, new { card = card.Title, startAt, dueAt });
            write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} changed the dates of {card.Title}");
        }

        card.RemindMinutes = remind;
        SetRepeat(card, patch.Has("repeat"), repeat);

        if (patch.Has("completed") && completed != card.CompletedAt is not null)
        {
            card.CompletedAt = completed ? write.Now : null;
            write.Log(completed ? BoardActions.CardCompleted : BoardActions.CardReopened, id, new { card = card.Title });
            write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} {(completed ? "completed" : "reopened")} {card.Title}");
            datesChanged = true;
            if (completed && await transfer.RepeatAsync(write, card) is { } next)
            {
                write.Log(BoardActions.CardRepeated, next.Id, new { card = next.Title, next.DueAt });
            }
        }

        if (patch.Has("archived") && archived != card.ArchivedAt is not null)
        {
            if (!archived)
            {
                if (await transfer.NoRoomAsync(card.BoardId, 0) is { } full)
                {
                    return ApiProblems.Of(ProblemTypes.Conflict, full);
                }

                write.Stamp(Positions.Place(card, await transfer.OpenCardsAsync(card.ListId), Place.Bottom));
            }

            card.ArchivedAt = archived ? write.Now : null;
            write.Log(archived ? BoardActions.CardArchived : BoardActions.CardRestored, id, new { card = card.Title });
            write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} {(archived ? "archived" : "restored")} {card.Title}");
            datesChanged = true;
        }

        // Only then: one that went out already must not go out again because the title changed.
        card.RemindAt = datesChanged ? CardTransfer.RemindAt(card, write.Now) : card.RemindAt;
        card.UpdatedAt = write.Now;
        write.Stamp(card);
        await write.CommitAsync();
        SetETag(http, card);
        return TypedResults.Ok(await reader.CardDetailAsync(write.ActorId, card));
    }

    /// <summary>The repeat a patch asks for, or null when it has none, clears it, or it is not valid.</summary>
    private static CardRepeat? RepeatOf(PatchFields patch, DateTimeOffset? dueAt)
    {
        if (patch.Read<CardRepeatRequest>("repeat") is not { } asked)
        {
            return null;
        }

        var every = asked.Every ?? 1;
        var offset = asked.OffsetMinutes ?? 0;
        if (!CardRepeat.IsValid(asked.Unit, every) || Math.Abs(offset) > CardRepeat.MaxOffset)
        {
            patch.Errors["repeat"] = [$"unit is one of {string.Join(", ", CardRepeat.Units)}, and every is from 1 to {CardRepeat.MaxEvery}."];
            return null;
        }

        if (dueAt is not { } due)
        {
            patch.Errors["repeat"] = ["A card needs a due date to repeat."];
            return null;
        }

        return new CardRepeat(asked.Unit!, every, due.ToOffset(TimeSpan.FromMinutes(offset)).Day, offset);
    }

    /// <summary>Sets how a card repeats. One that loses its due date stops, and one that gets another keeps to the new day.</summary>
    private static void SetRepeat(Card card, bool asked, CardRepeat? repeat)
    {
        if (asked)
        {
            card.RepeatUnit = repeat?.Unit;
            card.RepeatEvery = repeat?.Every ?? 0;
            card.RepeatOffset = repeat?.OffsetMinutes ?? 0;
            card.RepeatListId = repeat is null ? null : card.ListId;
        }

        if (card.DueAt is not { } due)
        {
            card.RepeatUnit = null;
            card.RepeatListId = null;
        }
        else if (card.RepeatUnit is not null)
        {
            card.RepeatDay = due.ToOffset(TimeSpan.FromMinutes(card.RepeatOffset)).Day;
        }
    }

    private static void TellAssigned(BoardWrite write, Card card, IEnumerable<long> people) =>
        write.Tell(BoardNotices.Assigned, card, $"{BoardNotices.Actor} put you on {card.Title}", people.ToHashSet());

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var (write, card, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || card is null)
        {
            return problem!;
        }

        await using var _ = write;
        if (card.ArchivedAt is null)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, "Archive the card first. Deleting it can not be undone.");
        }

        await write.BuryAsync(BoardItemKinds.Card, id);
        db.Cards.Remove(card);
        write.Log(BoardActions.CardDeleted, id, new { card = card.Title });
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<CardDto>, ValidationProblem, ProblemHttpResult>> MoveAsync(
        long id, CardMoveRequest request, HttpContext http, AppDbContext db, BoardWrites writes, BoardReader reader, CardTransfer transfer)
    {
        if (await BoardOfListAsync(db, request.ListId) is not { } toBoard)
        {
            return BoardProblems.NoList();
        }

        var (write, card, problem) = await BeginAsync(id, http, db, writes, toBoard);
        if (write is null || card is null)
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
        if (await db.BoardLists.SingleOrDefaultAsync(l => l.Id == request.ListId && l.BoardId == target.Board.Id && l.ArchivedAt == null) is not { } to)
        {
            return BoardProblems.NoList();
        }

        var from = await db.BoardLists.Where(l => l.Id == card.ListId).Select(l => l.Name).SingleAsync();
        if (write.Other is { } other)
        {
            if (await transfer.NoRoomAsync(other.Board.Id, 1) is { } full)
            {
                return ApiProblems.Of(ProblemTypes.Conflict, full);
            }

            await transfer.MoveToBoardAsync(write, other, [card], to.Id, place);
            write.Log(BoardActions.CardMoved, id, new { card = card.Title, from, toAnotherBoard = true });
            other.Log(BoardActions.CardMoved, id, new { card = card.Title, to = to.Name, fromAnotherBoard = true });
            other.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} moved {card.Title} to {to.Name}");
        }
        else
        {
            var changedList = card.ListId != to.Id;
            write.Stamp(Positions.Place(card, await transfer.OpenCardsAsync(to.Id), place));
            card.ListId = to.Id;
            card.UpdatedAt = write.Now;
            write.Stamp(card);
            if (changedList)
            {
                write.Log(BoardActions.CardMoved, id, new { card = card.Title, from, to = to.Name });
                write.Tell(BoardNotices.Changed, card, $"{BoardNotices.Actor} moved {card.Title} to {to.Name}");
            }
        }

        await write.CommitAsync();
        return TypedResults.Ok(await reader.CardAsync(id));
    }

    private static async Task<Results<Created<CardDto>, ValidationProblem, ProblemHttpResult>> CopyAsync(
        long id, CardCopyRequest request, HttpContext http, AppDbContext db, BoardWrites writes, BoardReader reader, CardTransfer transfer)
    {
        long? toBoard = null;
        if (request.ListId is { } listId && (toBoard = await BoardOfListAsync(db, listId)) is null)
        {
            return BoardProblems.NoList();
        }

        var (write, card, problem) = await BeginAsync(id, http, db, writes, toBoard);
        if (write is null || card is null)
        {
            return problem!;
        }

        await using var _ = write;
        var errors = new Dictionary<string, string[]>();
        var title = BoardChecks.Name(errors, "title", request.Title ?? card.Title, BoardLimits.CardTitle);
        var place = BoardChecks.PlaceOf(errors, request.Place, request.AfterId ?? (request.ListId is null && request.Place is null ? id : null));
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var target = write.Other ?? write;
        var toListId = request.ListId ?? card.ListId;
        if (!await db.BoardLists.AnyAsync(l => l.Id == toListId && l.BoardId == target.Board.Id && l.ArchivedAt == null))
        {
            return BoardProblems.NoList();
        }

        if (await transfer.NoRoomAsync(target.Board.Id, 1) is { } full)
        {
            return ApiProblems.Of(ProblemTypes.Conflict, full);
        }

        var copy = (await transfer.CopyAsync(target, [card], toListId, title, place))[0];
        target.Log(BoardActions.CardCopied, copy.Id, new { card = title, from = write.Other is null ? card.Title : null });
        await write.CommitAsync();
        return TypedResults.Created($"{ApiV1.Prefix}/cards/{copy.Id}", await reader.CardAsync(copy.Id));
    }

    private static Task<Results<NoContent, ProblemHttpResult>> AddLabelAsync(long id, long labelId, HttpContext http, AppDbContext db, BoardWrites writes) =>
        ToggleAsync(id, http, db, writes, async (write, card) =>
        {
            if (await db.BoardLabels.SingleOrDefaultAsync(l => l.Id == labelId && l.BoardId == card.BoardId) is not { } label)
            {
                return (false, BoardProblems.NoLabel());
            }

            if (await db.CardLabels.AnyAsync(l => l.CardId == id && l.LabelId == labelId))
            {
                return (false, null);
            }

            db.CardLabels.Add(new CardLabel { CardId = id, LabelId = labelId });
            write.Log(BoardActions.CardLabelled, id, new { card = card.Title, label = label.Name, color = label.Color });
            return (true, null);
        });

    private static Task<Results<NoContent, ProblemHttpResult>> RemoveLabelAsync(long id, long labelId, HttpContext http, AppDbContext db, BoardWrites writes) =>
        ToggleAsync(id, http, db, writes, async (write, card) =>
        {
            if (await db.CardLabels.SingleOrDefaultAsync(l => l.CardId == id && l.LabelId == labelId) is not { } link)
            {
                return (false, null);
            }

            var label = await db.BoardLabels.SingleAsync(l => l.Id == labelId);
            db.CardLabels.Remove(link);
            write.Log(BoardActions.CardUnlabelled, id, new { card = card.Title, label = label.Name, color = label.Color });
            return (true, null);
        });

    private static Task<Results<NoContent, ProblemHttpResult>> AddMemberAsync(
        long id, long userId, HttpContext http, AppDbContext db, BoardWrites writes, BoardGrants grants) =>
        ToggleAsync(id, http, db, writes, async (write, card) =>
        {
            if ((await grants.PeopleAsync(write.Board)).SingleOrDefault(p => p.UserId == userId) is not { } person)
            {
                return (false, ApiProblems.Of(ProblemTypes.NotFound, "That person can not open this board."));
            }

            if (await db.CardMembers.AnyAsync(m => m.CardId == id && m.UserId == userId))
            {
                return (false, null);
            }

            db.CardMembers.Add(new CardMember { CardId = id, UserId = userId, AssignedAt = write.Now });
            write.Log(BoardActions.CardAssigned, id, new { card = card.Title, userId, name = person.DisplayName });
            TellAssigned(write, card, [userId]);
            return (true, null);
        });

    private static Task<Results<NoContent, ProblemHttpResult>> RemoveMemberAsync(
        long id, long userId, HttpContext http, AppDbContext db, BoardWrites writes) =>
        ToggleAsync(id, http, db, writes, async (write, card) =>
        {
            if (await db.CardMembers.SingleOrDefaultAsync(m => m.CardId == id && m.UserId == userId) is not { } member)
            {
                return (false, null);
            }

            var name = await db.Users.Where(u => u.Id == userId).Select(u => u.DisplayName).SingleAsync();
            db.CardMembers.Remove(member);
            write.Log(BoardActions.CardUnassigned, id, new { card = card.Title, userId, name });
            return (true, null);
        });

    /// <summary>Puts something on a card or takes it off. Doing it twice is the same as once, and changes nothing the second time.</summary>
    private static async Task<Results<NoContent, ProblemHttpResult>> ToggleAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, Func<BoardWrite, Card, Task<(bool Changed, ProblemHttpResult? Problem)>> change)
    {
        var (write, card, problem) = await BeginAsync(id, http, db, writes);
        if (write is null || card is null)
        {
            return problem!;
        }

        await using var _ = write;
        var (changed, refused) = await change(write, card);
        if (refused is not null)
        {
            return refused;
        }

        if (changed)
        {
            card.UpdatedAt = write.Now;
            write.Stamp(card);
            await write.CommitAsync();
        }

        return TypedResults.NoContent();
    }

    private static async Task<long?> BoardOfListAsync(AppDbContext db, long listId) =>
        await db.BoardLists.Where(l => l.Id == listId).Select(l => (long?)l.BoardId).SingleOrDefaultAsync();

    private static void CheckDates(Dictionary<string, string[]> errors, DateTimeOffset? startAt, DateTimeOffset? dueAt)
    {
        if (startAt > dueAt)
        {
            errors.TryAdd("startAt", ["The start is after the due date."]);
        }
    }

    private static void SetETag(HttpContext http, Card card) =>
        http.Response.Headers.ETag = $"\"{card.ContentRevision.ToString(CultureInfo.InvariantCulture)}\"";
}
