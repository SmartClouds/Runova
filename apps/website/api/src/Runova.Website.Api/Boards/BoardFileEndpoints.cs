using System.Globalization;
using System.Text;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.ApiClients;
using Runova.Website.Api.Http;
using Runova.Website.Api.Problems;
using Runova.Website.Core.Accounts;
using Runova.Website.Core.Boards;
using Runova.Website.Core.Problems;
using Runova.Website.Data;
using Runova.Website.Data.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>Boards out of something that is there already (E140): templates, copies, a file from Trello or from here. And the way out, as a file.</summary>
internal static class BoardFileEndpoints
{
    private const long FormOverhead = 64 * 1024;

    public static RouteGroupBuilder MapBoardFiles(this RouteGroupBuilder api)
    {
        api.MapGet("/board-templates", Templates);
        api.MapPost("/boards/{id:long}/copies", CopyAsync).WithMetadata(Idempotent.Instance);
        api.MapPost("/board-imports", ImportAsync).Accepts<IFormFile>("multipart/form-data").WithMetadata(new RequestSizeLimitAttribute(BoardFiles.MaxBytes + FormOverhead));
        api.MapGet("/boards/{id:long}/exports/{format}", ExportAsync);
        return api;
    }

    private static Ok<BoardTemplateListDto> Templates(HttpContext http)
    {
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.Ok(new BoardTemplateListDto([.. BoardTemplates.All.Select(t => new BoardTemplateDto(
            t.Key, t.Board.Name, t.About, t.Board.Background, [.. t.Board.Lists.Select(l => l.Name)], t.Board.Lists.Sum(l => l.Cards.Count)))]));
    }

    private static async Task<Results<Created<BoardSummaryDto>, ValidationProblem, ProblemHttpResult>> CopyAsync(
        long id, BoardCopyRequest request, HttpContext http, BoardGrants grants, BoardWrites writes, BoardBuilder builder, BoardReader reader, ActivityLog activity)
    {
        var me = http.Me();
        var grant = await grants.FindAsync(me, id);
        if (BoardProblems.Refusal(grant, BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        var from = grant!.Board;
        var errors = new Dictionary<string, string[]>();
        var name = BoardChecks.Name(errors, "name", request.Name ?? from.Name, BoardLimits.BoardName);
        var visibility = BoardChecks.Visibility(errors, request.Visibility ?? from.Visibility);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var teamId = request.TeamId ?? from.TeamId;
        if (await builder.RefusalAsync(me, teamId) is { } no)
        {
            return no;
        }

        await using var write = await writes.BeginNewAsync(me, new Board
        {
            TeamId = teamId,
            Name = name,
            Description = from.Description,
            Background = from.Background,
            Visibility = visibility,
        });
        await builder.CopyAsync(write, from, request.Cards ?? true);
        write.Log(BoardActions.BoardCopied, details: new { name });
        activity.Add(me, ActivityActions.BoardCreated, new { boardId = write.Board.Id, name = BoardEndpoints.PublicName(write.Board) }, teamId);
        await write.CommitAsync();
        return TypedResults.Created($"{ApiV1.Prefix}/boards/{write.Board.Id}", await reader.SummaryAsync(me, (await grants.FindAsync(me, write.Board.Id))!));
    }

    private static async Task<Results<Created<BoardImportDto>, ValidationProblem, ProblemHttpResult>> ImportAsync(
        long teamId, string? name, string? visibility, HttpContext http, BoardGrants grants, BoardWrites writes, BoardBuilder builder, BoardReader reader, ActivityLog activity)
    {
        var me = http.Me();

        // Asked before the body is read, so a stranger can not make the server take 25 MB.
        if (await builder.RefusalAsync(me, teamId) is { } refusal)
        {
            return refusal;
        }

        var errors = new Dictionary<string, string[]>();
        var kind = BoardChecks.Visibility(errors, visibility ?? BoardVisibilities.Team);
        var title = string.IsNullOrWhiteSpace(name) ? null : BoardChecks.Name(errors, "name", name, BoardLimits.BoardName);
        if (errors.Count > 0)
        {
            return ApiProblems.Invalid(errors);
        }

        var (file, bad) = await BoardFileStorage.ReadAsync(http);
        if (file is null)
        {
            return bad!.Result is ValidationProblem invalid ? invalid : (ProblemHttpResult)bad.Result;
        }

        using var content = new MemoryStream((int)file.Length);
        await file.CopyToAsync(content, http.RequestAborted);
        if (!BoardImport.TryRead(content.GetBuffer().AsMemory(0, (int)content.Length), out var board, out var notes))
        {
            return ApiProblems.Invalid("file", "This is not the JSON export of a Trello or Runova board.");
        }

        await using var write = await writes.BeginNewAsync(me, new Board
        {
            TeamId = teamId,
            Name = title ?? board.Name,
            Description = board.Description,
            Background = board.Background,
            Visibility = kind,
        });
        await builder.FillAsync(write, board);
        write.Log(BoardActions.BoardImported, details: new { name = write.Board.Name });
        activity.Add(me, ActivityActions.BoardCreated, new { boardId = write.Board.Id, name = BoardEndpoints.PublicName(write.Board) }, teamId);
        await write.CommitAsync();
        var cards = board.Lists.SelectMany(l => l.Cards).ToList();
        return TypedResults.Created(
            $"{ApiV1.Prefix}/boards/{write.Board.Id}",
            new BoardImportDto(
                await reader.SummaryAsync(me, (await grants.FindAsync(me, write.Board.Id))!), board.Lists.Count, cards.Count, cards.Sum(c => c.Comments.Count), notes));
    }

    private static async Task<Results<FileContentHttpResult, ProblemHttpResult>> ExportAsync(
        long id, string format, HttpContext http, BoardGrants grants, BoardExporter exporter, IConfiguration configuration)
    {
        var grant = await grants.FindAsync(http.Me(), id, http.RequestAborted);
        if (BoardProblems.Refusal(grant, BoardLevel.Read) is { } refusal)
        {
            return refusal;
        }

        var (bytes, type) = format switch
        {
            "json" => (BoardImport.Write(await exporter.BlueprintAsync(grant!.Board, http.RequestAborted)), "application/json"),
            "csv" => (await exporter.CsvAsync(grant!.Board, SiteUrl.From(configuration), http.RequestAborted), "text/csv; charset=utf-8"),
            _ => (null, ""),
        };
        if (bytes is null)
        {
            return ApiProblems.Of(ProblemTypes.NotFound, "A board is exported as json or csv.");
        }

        http.Response.Headers.XContentTypeOptions = "nosniff";
        http.Response.Headers.CacheControl = HttpCaching.Private;
        return TypedResults.File(bytes, type, BoardFiles.CleanName($"{grant!.Board.Name.Replace('/', '-').Replace('\\', '-')}.{format}"));
    }
}

/// <summary>Writes a board to a file: all of it as a blueprint, or a row per card for a spreadsheet, templates aside.</summary>
internal sealed class BoardExporter(AppDbContext db)
{
    /// <summary>The board with its archived cards and its comments. Uploaded files stay here: only their rows have an address.</summary>
    public async Task<BoardBlueprint> BlueprintAsync(Board board, CancellationToken cancellationToken)
    {
        var rows = await ReadAsync(board, cancellationToken);
        var labelAt = rows.Labels.Select((l, i) => (l.Id, i)).ToDictionary(l => l.Id, l => l.i);
        var fieldAt = rows.Fields.Select((f, i) => (f.Id, i)).ToDictionary(f => f.Id, f => f.i);
        var links = (await db.BoardAttachments.AsNoTracking().Where(a => a.BoardId == board.Id && a.CardId != null && a.Url != null).OrderBy(a => a.Id).ToListAsync(cancellationToken))
            .ToLookup(a => a.CardId!.Value);
        var comments = (await db.CardComments.AsNoTracking().Where(c => db.Cards.Any(x => x.Id == c.CardId && x.BoardId == board.Id)).OrderBy(c => c.Id).ToListAsync(cancellationToken))
            .ToLookup(c => c.CardId);
        return BlueprintMapper.ToBlueprint(
            board,
            [.. rows.Labels.Select(BlueprintMapper.ToBlueprint)],
            [.. rows.Fields.Select(BlueprintMapper.ToBlueprint)],
            [.. rows.Lists.Select(l => BlueprintMapper.ToBlueprint(l, [.. rows.Cards[l.Id].Select(Card)]))]);

        BlueprintCard Card(Card card) => BlueprintMapper.ToBlueprint(
            card,
            [.. rows.CardLabels[card.Id].Select(l => labelAt[l])],
            [.. rows.CardMembers[card.Id].Select(rows.NameOf).OfType<string>()],
            [.. rows.Values[card.Id].Select(v => new BlueprintValue(fieldAt[v.FieldId], rows.Shown(v)))],
            [.. rows.Checklists[card.Id].Select(c => BlueprintMapper.ToBlueprint(c, [.. rows.Items[c.Id].Select(i => BlueprintMapper.ToBlueprint(i, rows.NameOf(i.AssigneeId)))]))],
            [.. links[card.Id].Select(BlueprintMapper.ToLink)],
            [.. comments[card.Id].Select(c => BlueprintMapper.ToBlueprint(c, rows.NameOf(c.AuthorId) ?? c.ByName ?? "Deleted account"))]);
    }

    public async Task<byte[]> CsvAsync(Board board, string siteUrl, CancellationToken cancellationToken)
    {
        var rows = await ReadAsync(board, cancellationToken);
        var labels = rows.Labels.ToDictionary(l => l.Id, l => l.Name.Length > 0 ? l.Name : l.Color);

        // The mark at the front is how a spreadsheet knows the file is UTF-8.
        var csv = new StringBuilder("﻿");
        csv.Append(Csv.Row([
            "Number", "Title", "List", "Labels", "Members", "Start", "Due", "Completed", "Checklist items", "Checklist done", "Location", "Archived", "Created", "Link", "Description",
            .. rows.Fields.Select(f => f.Name),
        ]));
        foreach (var list in rows.Lists)
        {
            foreach (var card in rows.Cards[list.Id].Where(c => !c.IsTemplate))
            {
                var items = rows.Checklists[card.Id].SelectMany(c => rows.Items[c.Id]).ToList();
                var values = rows.Values[card.Id].ToDictionary(v => v.FieldId, rows.Shown);
                csv.Append(Csv.Row([
                    Text(card.Number),
                    card.Title,
                    list.Name,
                    string.Join(", ", rows.CardLabels[card.Id].Select(l => labels[l])),
                    string.Join(", ", rows.CardMembers[card.Id].Select(rows.NameOf)),
                    Time(card.StartAt),
                    Time(card.DueAt),
                    Time(card.CompletedAt),
                    Text(items.Count),
                    Text(items.Count(i => i.DoneAt is not null)),
                    card.Location,
                    card.ArchivedAt is null && list.ArchivedAt is null ? "" : "yes",
                    Time(card.CreatedAt),
                    string.Create(CultureInfo.InvariantCulture, $"{siteUrl}/account/boards/{board.Id}?card={card.Id}"),
                    card.Description,
                    .. rows.Fields.Select(f => values.GetValueOrDefault(f.Id)),
                ]));
            }
        }

        return Encoding.UTF8.GetBytes(csv.ToString());

        static string Text(int number) => number.ToString(CultureInfo.InvariantCulture);
        static string? Time(DateTimeOffset? time) => time?.UtcDateTime.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture);
    }

    private async Task<Rows> ReadAsync(Board board, CancellationToken cancellationToken)
    {
        var cards = db.Cards.AsNoTracking().Where(c => c.BoardId == board.Id);
        var members = await db.CardMembers.AsNoTracking().Where(m => cards.Any(c => c.Id == m.CardId)).OrderBy(m => m.AssignedAt).ThenBy(m => m.UserId).ToListAsync(cancellationToken);
        var items = await db.ChecklistItems.AsNoTracking().Where(i => cards.Any(c => c.Id == i.CardId)).OrderBy(i => i.Position).ToListAsync(cancellationToken);
        var authors = await db.CardComments.Where(c => c.AuthorId != null && cards.Any(x => x.Id == c.CardId)).Select(c => c.AuthorId!.Value).Distinct().ToListAsync(cancellationToken);
        var people = members.Select(m => m.UserId).Concat(items.Select(i => i.AssigneeId).OfType<long>()).Concat(authors).Distinct().ToList();
        return new Rows(
            await db.BoardLists.AsNoTracking().Where(l => l.BoardId == board.Id).OrderBy(l => l.ArchivedAt != null).ThenBy(l => l.Position).ToListAsync(cancellationToken),
            await db.BoardLabels.AsNoTracking().Where(l => l.BoardId == board.Id).OrderBy(l => l.Position).ToListAsync(cancellationToken),
            await db.BoardFields.AsNoTracking().Where(f => f.BoardId == board.Id).OrderBy(f => f.Position).ToListAsync(cancellationToken),
            (await cards.OrderBy(c => c.Position).ThenBy(c => c.Id).ToListAsync(cancellationToken)).ToLookup(c => c.ListId),
            (await db.CardLabels.AsNoTracking().Where(l => cards.Any(c => c.Id == l.CardId)).OrderBy(l => l.LabelId).ToListAsync(cancellationToken)).ToLookup(l => l.CardId, l => l.LabelId),
            members.ToLookup(m => m.CardId, m => (long?)m.UserId),
            (await db.CardFieldValues.AsNoTracking().Where(v => cards.Any(c => c.Id == v.CardId)).OrderBy(v => v.FieldId).ToListAsync(cancellationToken)).ToLookup(v => v.CardId),
            (await db.Checklists.AsNoTracking().Where(l => cards.Any(c => c.Id == l.CardId)).OrderBy(l => l.Position).ToListAsync(cancellationToken)).ToLookup(l => l.CardId),
            items.ToLookup(i => i.ChecklistId),
            await db.Users.AsNoTracking().Where(u => people.Contains(u.Id)).ToDictionaryAsync(u => u.Id, u => u.DisplayName, cancellationToken));
    }

    private sealed record Rows(
        List<BoardList> Lists,
        List<BoardLabel> Labels,
        List<BoardField> Fields,
        ILookup<long, Card> Cards,
        ILookup<long, long> CardLabels,
        ILookup<long, long?> CardMembers,
        ILookup<long, CardFieldValue> Values,
        ILookup<long, Checklist> Checklists,
        ILookup<long, ChecklistItem> Items,
        Dictionary<long, string> Names)
    {
        public string? NameOf(long? id) => id is { } known ? Names.GetValueOrDefault(known) : null;

        /// <summary>The value as people read it: a choice by its name.</summary>
        public string Shown(CardFieldValue value) => Fields.Find(f => f.Id == value.FieldId)?.Options.Find(o => o.Id == value.Value)?.Name ?? value.Value;
    }
}
