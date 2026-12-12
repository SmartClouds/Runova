using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// Files and links on cards, and the picture behind a board (E139). What people upload is only
/// ever sent back as a download, never as a page: whatever it is, it can not run on the site.
/// </summary>
internal static class BoardAttachmentEndpoints
{
    private const string Missing = "attachment";

    private static readonly string[] _background = ["background"];

    // Room for the multipart boundaries and headers around a file at the limit.
    private const long FormOverhead = 64 * 1024;

    /// <summary>A picture never changes under its id, but who may see it can.</summary>
    private const string PictureCaching = "private, max-age=3600";

    public static RouteGroupBuilder MapBoardAttachments(this RouteGroupBuilder api)
    {
        var limit = new RequestSizeLimitAttribute(BoardFiles.MaxBytes + FormOverhead);
        api.MapPost("/cards/{id:long}/files", UploadAsync).Accepts<IFormFile>("multipart/form-data").WithMetadata(limit);
        api.MapPost("/cards/{id:long}/links", LinkAsync).WithMetadata(Idempotent.Instance);
        api.MapPatch("/card-attachments/{id:long}", RenameAsync).Accepts<CardAttachmentPatch>("application/merge-patch+json");
        api.MapDelete("/card-attachments/{id:long}", DeleteAsync);
        api.MapGet("/card-attachments/{id:long}/downloads", DownloadAsync);
        api.MapGet("/card-attachments/{id:long}/previews", PreviewAsync);
        api.MapPut("/boards/{id:long}/backgrounds/current", SetBackgroundAsync).Accepts<IFormFile>("multipart/form-data").WithMetadata(limit);
        api.MapDelete("/boards/{id:long}/backgrounds/current", ClearBackgroundAsync);
        api.MapGet("/boards/{id:long}/backgrounds/current", BackgroundAsync);
        return api;
    }

    private static Task<long?> CardOfAsync(AppDbContext db, long id) =>
        db.BoardAttachments.Where(a => a.Id == id).Select(a => a.CardId).SingleOrDefaultAsync();

    private static async Task<Results<Created<BoardAttachmentDto>, ValidationProblem, ProblemHttpResult>> UploadAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, CardEdits edits, BoardFileStorage storage)
    {
        // Asked before the body is read, so a stranger can not make the server take 25 MB.
        var boardId = await db.Cards.Where(c => c.Id == id).Select(c => (long?)c.BoardId).SingleOrDefaultAsync();
        var grant = boardId is null ? null : await grants.FindAsync(http.Me(), boardId.Value);
        if (BoardProblems.Refusal(grant, BoardLevel.Write) is { } refusal)
        {
            return refusal;
        }

        var (file, bad) = await BoardFileStorage.ReadAsync(http);
        if (file is null)
        {
            return bad!.Result is ValidationProblem invalid ? invalid : (ProblemHttpResult)bad.Result;
        }

        var picture = await storage.PictureAsync(file, BoardFileStorage.PreviewSide, http.RequestAborted);
        await using var content = file.OpenReadStream();
        var path = await storage.SaveAsync(content, http.RequestAborted);
        var preview = picture is null ? null : await storage.SaveAsync(new MemoryStream(picture.Bytes), http.RequestAborted);
        var kept = false;
        try
        {
            var outcome = await edits.RunAsync<BoardAttachmentDto>(http, id, "card", async (write, card) =>
            {
                if (await NoRoomAsync(db, write.Board, card.Id, file.Length) is { } full)
                {
                    return full;
                }

                var attachment = new BoardAttachment
                {
                    BoardId = card.BoardId,
                    CardId = id,
                    Name = BoardFiles.CleanName(file.FileName),
                    Path = path,
                    Size = file.Length,
                    PreviewPath = preview,
                    PreviewWidth = picture?.Width,
                    PreviewHeight = picture?.Height,
                    CreatedBy = write.ActorId,
                    CreatedAt = write.Now,
                };
                db.BoardAttachments.Add(attachment);
                write.Log(BoardActions.FileAdded, id, new { card = card.Title, file = attachment.Name });
                await db.SaveChangesAsync();
                return await ToDtoAsync(db, attachment);
            });
            kept = !outcome.Failed;
            return outcome.Created();
        }
        finally
        {
            if (!kept)
            {
                storage.Delete(path, preview);
            }
        }
    }

    private static async Task<Results<Created<BoardAttachmentDto>, ValidationProblem, ProblemHttpResult>> LinkAsync(
        long id, CardLinkRequest request, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<BoardAttachmentDto>(http, id, "card", async (write, card) =>
        {
            var errors = new Dictionary<string, string[]>();
            var url = BoardFiles.CleanUrl(request.Url);
            if (url is null)
            {
                errors["url"] = ["Enter a web address, like https://example.com/page."];
            }

            var name = BoardChecks.Caption(errors, "name", request.Name, BoardLimits.FileName);
            if (errors.Count > 0)
            {
                return errors;
            }

            if (await NoRoomAsync(db, write.Board, id, 0) is { } full)
            {
                return full;
            }

            var attachment = new BoardAttachment
            {
                BoardId = card.BoardId,
                CardId = id,
                Name = name.Length > 0 ? name : Shown(url!),
                Url = url,
                CreatedBy = write.ActorId,
                CreatedAt = write.Now,
            };
            db.BoardAttachments.Add(attachment);
            write.Log(BoardActions.LinkAdded, id, new { card = card.Title, link = attachment.Name });
            await db.SaveChangesAsync();
            return await ToDtoAsync(db, attachment);
        })).Created();

    private static async Task<Results<Ok<BoardAttachmentDto>, ValidationProblem, ProblemHttpResult>> RenameAsync(
        long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<BoardAttachmentDto>(http, await CardOfAsync(db, id), Missing, async (_, _) =>
        {
            var patch = await PatchFields.ReadAsync(http, "name");
            var name = patch.Name("name", BoardLimits.FileName);
            if (patch.Errors.Count > 0)
            {
                return patch.Errors;
            }

            if (await db.BoardAttachments.SingleOrDefaultAsync(a => a.Id == id) is not { } attachment)
            {
                return BoardProblems.No(Missing);
            }

            attachment.Name = name is null ? attachment.Name : attachment.Url is null ? BoardFiles.CleanName(name) : name;
            return await ToDtoAsync(db, attachment);
        })).Ok();

    private static async Task<Results<NoContent, ProblemHttpResult>> DeleteAsync(long id, HttpContext http, AppDbContext db, CardEdits edits) =>
        (await edits.RunAsync<bool>(http, await CardOfAsync(db, id), Missing, async (write, card) =>
        {
            if (await db.BoardAttachments.SingleOrDefaultAsync(a => a.Id == id) is not { } attachment)
            {
                return BoardProblems.No(Missing);
            }

            card.CoverFileId = card.CoverFileId == id ? null : card.CoverFileId;
            db.BoardAttachments.Remove(attachment);
            write.Log(BoardActions.AttachmentRemoved, card.Id, new { card = card.Title, name = attachment.Name });
            return true;
        })).Done();

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> DownloadAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardFileStorage storage)
    {
        if (await ReadableAsync(id, http, db, grants) is not { Path: { } path } attachment || storage.Open(path) is not { } content)
        {
            return BoardProblems.No(Missing);
        }

        // Never the type it came with: a browser that is told "a page" might open one.
        http.Response.Headers.XContentTypeOptions = "nosniff";
        http.Response.Headers.ContentSecurityPolicy = "sandbox; default-src 'none'";
        http.Response.Headers.CacheControl = Http.HttpCaching.Private;
        return TypedResults.File(content, "application/octet-stream", attachment.Name, enableRangeProcessing: true);
    }

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> PreviewAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardFileStorage storage) =>
        await ReadableAsync(id, http, db, grants) is { PreviewPath: { } path } && storage.Open(path) is { } content
            ? Picture(http, content)
            : BoardProblems.No("preview");

    private static async Task<Results<Ok<BoardSummaryDto>, ValidationProblem, ProblemHttpResult>> SetBackgroundAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardWrites writes, BoardReader reader, BoardFileStorage storage)
    {
        var me = http.Me();
        if (BoardProblems.Refusal(await grants.FindAsync(me, id), BoardLevel.Manage) is { } refusal)
        {
            return refusal;
        }

        var (file, bad) = await BoardFileStorage.ReadAsync(http);
        if (file is null)
        {
            return bad!.Result is ValidationProblem invalid ? invalid : (ProblemHttpResult)bad.Result;
        }

        if (await storage.PictureAsync(file, BoardFileStorage.BackgroundSide, http.RequestAborted) is not { } picture)
        {
            return ApiProblems.Invalid("file", "Upload a PNG, JPEG or WebP picture.");
        }

        var path = await storage.SaveAsync(new MemoryStream(picture.Bytes), http.RequestAborted);
        var kept = false;
        try
        {
            var begun = await writes.BeginAsync(me, id, BoardLevel.Manage);
            if (begun.Write is not { } write)
            {
                return begun.Problem!;
            }

            await using var _ = write;
            if (await NoRoomAsync(db, write.Board, null, picture.Bytes.Length) is { } full)
            {
                return full;
            }

            await ClearAsync(db, write.Board);
            var background = new BoardAttachment
            {
                BoardId = id,
                Name = BoardFiles.CleanName(file.FileName),
                Size = picture.Bytes.Length,
                PreviewPath = path,
                PreviewWidth = picture.Width,
                PreviewHeight = picture.Height,
                CreatedBy = me,
                CreatedAt = write.Now,
            };
            db.BoardAttachments.Add(background);
            await db.SaveChangesAsync();
            write.Board.BackgroundFileId = background.Id;
            write.Home = true;
            write.Log(BoardActions.BoardUpdated, details: new { fields = _background });
            await write.CommitAsync();
            kept = true;
            return TypedResults.Ok(await reader.SummaryAsync(me, (await grants.FindAsync(me, id))!));
        }
        finally
        {
            if (!kept)
            {
                storage.Delete(path);
            }
        }
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> ClearBackgroundAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Manage);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        await ClearAsync(db, write.Board);
        write.Home = true;
        await write.CommitAsync();
        return TypedResults.NoContent();
    }

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> BackgroundAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardFileStorage storage)
    {
        if (await grants.FindAsync(http.Me(), id) is not { Level: >= BoardLevel.Read } grant)
        {
            return BoardProblems.NoBoard();
        }

        var path = await db.BoardAttachments.Where(a => a.Id == grant.Board.BackgroundFileId).Select(a => a.PreviewPath).SingleOrDefaultAsync();
        return path is not null && storage.Open(path) is { } content ? Picture(http, content) : BoardProblems.No("picture");
    }

    /// <summary>Takes the old picture off the board. Its file goes with the next cleanup.</summary>
    private static async Task ClearAsync(AppDbContext db, Board board)
    {
        board.BackgroundFileId = null;
        await db.SaveChangesAsync();
        await db.BoardAttachments.Where(a => a.BoardId == board.Id && a.CardId == null).ExecuteDeleteAsync();
    }

    private static FileStreamHttpResult Picture(HttpContext http, FileStream content)
    {
        http.Response.Headers.XContentTypeOptions = "nosniff";
        http.Response.Headers.CacheControl = PictureCaching;
        return TypedResults.File(content, "image/webp");
    }

    private static async Task<BoardAttachment?> ReadableAsync(long id, HttpContext http, AppDbContext db, BoardGrants grants) =>
        await db.BoardAttachments.AsNoTracking().SingleOrDefaultAsync(a => a.Id == id) is { } attachment
        && await grants.FindAsync(http.Me(), attachment.BoardId) is { Level: >= BoardLevel.Read }
            ? attachment
            : null;

    /// <summary>Why this many more bytes do not fit on the card or with the team, or null when they do.</summary>
    private static async Task<ProblemHttpResult?> NoRoomAsync(AppDbContext db, Board board, long? cardId, long bytes)
    {
        if (cardId is not null && await db.BoardAttachments.CountAsync(a => a.CardId == cardId) >= BoardLimits.FilesPerCard)
        {
            return BoardProblems.CardFull("files and links", BoardLimits.FilesPerCard);
        }

        var used = bytes == 0
            ? 0
            : await db.BoardAttachments.Where(a => db.Boards.Any(b => b.Id == a.BoardId && b.TeamId == board.TeamId)).SumAsync(a => a.Size);
        return used + bytes > BoardFiles.MaxTeamBytes
            ? ApiProblems.Of(ProblemTypes.Conflict, $"The files on a team's boards take up to {BoardFiles.MaxTeamBytes / 1024 / 1024 / 1024} GB. Delete some first.")
            : null;
    }

    private static string Shown(string url)
    {
        var address = new Uri(url);
        var shown = (address.Host + (address.AbsolutePath == "/" ? "" : address.AbsolutePath)).TrimEnd('/');
        return shown.Length <= BoardLimits.FileName ? shown : shown[..BoardLimits.FileName];
    }

    private static async Task<BoardAttachmentDto> ToDtoAsync(AppDbContext db, BoardAttachment attachment) =>
        BoardMapper.ToDto(attachment, await db.Users.Where(u => u.Id == attachment.CreatedBy).Select(u => u.DisplayName).SingleOrDefaultAsync());
}
