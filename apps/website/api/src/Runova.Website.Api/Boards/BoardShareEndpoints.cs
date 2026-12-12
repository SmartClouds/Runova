using System.Buffers.Text;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.Http;
using Runova.Website.Core.Accounts;
using Runova.Website.Core.Boards;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>Makes and finds the secret in a board's share link (E140). It is stored as a hash to find it by, and encrypted to show it again.</summary>
internal sealed class BoardShareTokens(IDataProtectionProvider provider)
{
    private const int TokenLength = 43;

    private readonly IDataProtector _protector = provider.CreateProtector("Runova.BoardShares.v1");

    public (byte[] Hash, string Sealed) New()
    {
        var token = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));
        return (Hash(token), _protector.Protect(token));
    }

    public static byte[] Hash(string token) => SHA256.HashData(Encoding.UTF8.GetBytes(token));

    /// <summary>Nothing else is worth asking the database about.</summary>
    public static bool IsToken(string token) => token.Length == TokenLength && Base64Url.IsValid(token);

    /// <summary>The token, or null when the keys it was sealed with are gone. The link still works then, but nobody can read it here.</summary>
    public string? Open(string sealedToken)
    {
        try
        {
            return _protector.Unprotect(sealedToken);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }
}

/// <summary>
/// The read-only link to a board: turning it on and off, for the board's admins, and what anyone who
/// has it can read. That is the work and never the people: no names, comments, activity or files.
/// </summary>
internal static class BoardShareEndpoints
{
    /// <summary>A shared board can be embedded in nothing and is nobody's search result.</summary>
    private const string NoIndex = "noindex, nofollow";

    /// <summary>Asked again each time, which a 304 makes cheap: a link that is off stops working at once.</summary>
    private const string Caching = "private, no-cache";

    public static RouteGroupBuilder MapBoardShares(this RouteGroupBuilder api)
    {
        api.MapGet("/boards/{id:long}/shares/current", GetAsync);
        api.MapPut("/boards/{id:long}/shares/current", ShareAsync);
        api.MapDelete("/boards/{id:long}/shares/current", UnshareAsync);
        return api;
    }

    public static RouteGroupBuilder MapSharedBoards(this RouteGroupBuilder api)
    {
        api.MapGet("/shared-boards/{token}", BoardAsync).Produces(StatusCodes.Status304NotModified);
        api.MapGet("/shared-boards/{token}/cards/{id:long}", CardAsync);
        api.MapGet("/shared-boards/{token}/previews/{id:long}", PreviewAsync);
        api.MapGet("/shared-boards/{token}/backgrounds/current", BackgroundAsync);
        return api;
    }

    private static async Task<Results<Ok<BoardShareDto>, ProblemHttpResult>> GetAsync(
        long id, HttpContext http, AppDbContext db, BoardGrants grants, BoardShareTokens tokens, IConfiguration configuration)
    {
        if (BoardProblems.Refusal(await grants.FindAsync(http.Me(), id), BoardLevel.Manage) is { } refusal)
        {
            return refusal;
        }

        http.Response.Headers.CacheControl = HttpCaching.Private;
        return await db.BoardShares.AsNoTracking().SingleOrDefaultAsync(s => s.BoardId == id) is { } share
            ? TypedResults.Ok(await ToDtoAsync(db, share, tokens, configuration))
            : BoardProblems.No("link");
    }

    /// <summary>Turns the link on. One that is on already stays as it is: for another one, turn it off first.</summary>
    private static async Task<Results<Ok<BoardShareDto>, ProblemHttpResult>> ShareAsync(
        long id, HttpContext http, AppDbContext db, BoardWrites writes, BoardShareTokens tokens, ActivityLog activity, IConfiguration configuration)
    {
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Manage);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        http.Response.Headers.CacheControl = HttpCaching.Private;
        if (await db.BoardShares.SingleOrDefaultAsync(s => s.BoardId == id) is { } there)
        {
            return TypedResults.Ok(await ToDtoAsync(db, there, tokens, configuration));
        }

        var (hash, sealedToken) = tokens.New();
        var share = new BoardShare { BoardId = id, TokenHash = hash, ProtectedToken = sealedToken, CreatedBy = write.ActorId, CreatedAt = write.Now };
        db.BoardShares.Add(share);
        write.Home = true;
        write.Log(BoardActions.BoardShared);
        activity.Add(write.ActorId, ActivityActions.BoardShared, new { boardId = id, name = BoardEndpoints.PublicName(write.Board) }, write.Board.TeamId);
        await write.CommitAsync();
        return TypedResults.Ok(await ToDtoAsync(db, share, tokens, configuration));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> UnshareAsync(long id, HttpContext http, AppDbContext db, BoardWrites writes, ActivityLog activity)
    {
        // On a closed board too: nobody should have to open one to take it off the web.
        var begun = await writes.BeginAsync(http.Me(), id, BoardLevel.Manage, evenClosed: true);
        if (begun.Write is not { } write)
        {
            return begun.Problem!;
        }

        await using var _ = write;
        if (await db.BoardShares.SingleOrDefaultAsync(s => s.BoardId == id) is { } share)
        {
            db.BoardShares.Remove(share);
            write.Home = true;
            write.Log(BoardActions.BoardUnshared);
            activity.Add(write.ActorId, ActivityActions.BoardUnshared, new { boardId = id, name = BoardEndpoints.PublicName(write.Board) }, write.Board.TeamId);
            await write.CommitAsync();
        }

        return TypedResults.NoContent();
    }

    private static async Task<BoardShareDto> ToDtoAsync(AppDbContext db, BoardShare share, BoardShareTokens tokens, IConfiguration configuration) => new(
        tokens.Open(share.ProtectedToken) is { } token ? $"{SiteUrl.From(configuration)}/b/{token}" : null,
        share.CreatedAt,
        await db.Users.Where(u => u.Id == share.CreatedBy).Select(u => u.DisplayName).SingleOrDefaultAsync());

    /// <summary>The open board behind a link, or null. The answer never says which of the reasons it was.</summary>
    private static async Task<Board?> FindAsync(string token, HttpContext http, AppDbContext db)
    {
        http.Response.Headers["X-Robots-Tag"] = NoIndex;
        http.Response.Headers.XContentTypeOptions = "nosniff";
        http.Response.Headers.CacheControl = Caching;
        if (!BoardShareTokens.IsToken(token))
        {
            return null;
        }

        var hash = BoardShareTokens.Hash(token);
        return await db.Boards.AsNoTracking()
            .SingleOrDefaultAsync(b => b.ClosedAt == null && db.BoardShares.Any(s => s.BoardId == b.Id && s.TokenHash == hash), http.RequestAborted);
    }

    private static async Task<Results<Ok<SharedBoardDto>, StatusCodeHttpResult, ProblemHttpResult>> BoardAsync(
        string token, HttpContext http, AppDbContext db, BoardReader reader)
    {
        if (await FindAsync(token, http, db) is not { } board)
        {
            return BoardProblems.NoSharedBoard();
        }

        if (HttpCaching.IsNotModified(http, string.Create(CultureInfo.InvariantCulture, $"\"{board.Revision}\""), Caching))
        {
            return TypedResults.StatusCode(StatusCodes.Status304NotModified);
        }

        var lists = await db.BoardLists.AsNoTracking().Where(l => l.BoardId == board.Id && l.ArchivedAt == null).OrderBy(l => l.Position).ToListAsync(http.RequestAborted);
        var labels = await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == board.Id).OrderBy(l => l.Position).ToListAsync(http.RequestAborted);
        var fields = await db.BoardFields.AsNoTracking().Where(f => f.BoardId == board.Id).OrderBy(f => f.Position).ToListAsync(http.RequestAborted);
        var cards = await reader.CardsAsync(Cards(reader, board).OrderBy(c => c.Position), http.RequestAborted);
        return TypedResults.Ok(SharedBoardMapper.ToShared(
            board,
            [.. lists.Select(SharedBoardMapper.ToShared)],
            [.. labels.Select(SharedBoardMapper.ToShared)],
            [.. fields.Select(SharedBoardMapper.ToShared)],
            [.. cards.Select(SharedBoardMapper.ToShared)]));
    }

    private static IQueryable<Card> Cards(BoardReader reader, Board board) => reader.OpenCards().Where(c => c.BoardId == board.Id && !c.IsTemplate);

    private static async Task<Results<Ok<SharedCardDetailDto>, ProblemHttpResult>> CardAsync(
        string token, long id, HttpContext http, AppDbContext db, BoardReader reader)
    {
        if (await FindAsync(token, http, db) is not { } board || await Cards(reader, board).SingleOrDefaultAsync(c => c.Id == id, http.RequestAborted) is not { } card)
        {
            return BoardProblems.NoSharedBoard();
        }

        var checklists = await db.Checklists.AsNoTracking().Where(c => c.CardId == id).OrderBy(c => c.Position).ToListAsync(http.RequestAborted);
        var items = (await db.ChecklistItems.AsNoTracking().Where(i => i.CardId == id).OrderBy(i => i.Position).ToListAsync(http.RequestAborted)).ToLookup(i => i.ChecklistId);
        var attachments = await db.BoardAttachments.AsNoTracking().Where(a => a.CardId == id).OrderByDescending(a => a.Id).ToListAsync(http.RequestAborted);
        return TypedResults.Ok(new SharedCardDetailDto(
            SharedBoardMapper.ToShared(await reader.CardAsync(id, http.RequestAborted)),
            card.Description,
            [.. checklists.Select(c => SharedBoardMapper.ToShared(c, [.. items[c.Id].Select(SharedBoardMapper.ToShared)]))],
            [.. attachments.Where(a => a.PreviewPath is not null).Select(SharedBoardMapper.ToPicture)],
            [.. attachments.Where(a => a.Url is not null).Select(SharedBoardMapper.ToLink)]));
    }

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> PreviewAsync(
        string token, long id, HttpContext http, AppDbContext db, BoardReader reader, BoardFileStorage storage) =>
        await FindAsync(token, http, db) is { } board
        && await db.BoardAttachments.AsNoTracking().SingleOrDefaultAsync(a => a.Id == id && Cards(reader, board).Any(c => c.Id == a.CardId), http.RequestAborted) is { PreviewPath: { } path }
        && storage.Open(path) is { } content
            ? TypedResults.File(content, "image/webp")
            : BoardProblems.NoSharedBoard();

    private static async Task<Results<FileStreamHttpResult, ProblemHttpResult>> BackgroundAsync(string token, HttpContext http, AppDbContext db, BoardFileStorage storage) =>
        await FindAsync(token, http, db) is { BackgroundFileId: { } id }
        && await db.BoardAttachments.AsNoTracking().SingleOrDefaultAsync(a => a.Id == id, http.RequestAborted) is { PreviewPath: { } path }
        && storage.Open(path) is { } content
            ? TypedResults.File(content, "image/webp")
            : BoardProblems.NoSharedBoard();
}
