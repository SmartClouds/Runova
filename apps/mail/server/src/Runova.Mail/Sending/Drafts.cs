using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Messages;
using Runova.Mail.Storage;

namespace Runova.Mail.Sending;

/// <summary>
/// What somebody is writing. A draft is a message in the Drafts folder, with its body in the store as
/// any other, and its files next to it until it goes out as one message.
/// </summary>
internal sealed class Drafts(MailDbContext db, MailboxWriter writer, MailFiles files, Identities identities, HtmlReader reader)
{
    /// <summary>Base64 makes it a third bigger, and SendGrid stops at 30 MB for all of it.</summary>
    public const long MaxFileBytes = 20 * 1024 * 1024;

    public const int MaxFiles = 100;

    /// <summary>As much as the HTML reader takes. Pictures are files, so only text is in it.</summary>
    private const int MaxHtml = BoundedHtml.MaxLength / 2;

    private const int MaxPeople = 500;
    private const int MaxSubject = 1_000;

    public async Task<Outcome<DraftDto>> SaveAsync(Guid mailboxId, Guid id, DraftRequest request, CancellationToken cancellationToken)
    {
        if (id == Guid.Empty)
        {
            return Problems.Invalid("id", "Make up an id for the draft.");
        }

        var people = new[] { request.To, request.Cc, request.Bcc }.Select(Tidy).ToArray();
        if (people.Sum(list => list.Count) > MaxPeople)
        {
            return Problems.Invalid("to", $"A message can name {MaxPeople} people at most.");
        }

        if (request.Html is { Length: > MaxHtml })
        {
            return Problems.Of(Problems.PayloadTooLarge, "The text is too long. Add big pictures as files.");
        }

        if (request.Subject is { Length: > MaxSubject })
        {
            return Problems.Invalid("subject", $"Use at most {MaxSubject} characters.");
        }

        if (await identities.FindAsync(mailboxId, request.From, cancellationToken) is not { } from)
        {
            return Identities.NotYours();
        }

        // Looked at first without the lock, so a save that cannot work does not store a file.
        var before = await FindAsync(mailboxId, id, cancellationToken);
        if (await RefusalAsync(id, before, request.Version, cancellationToken) is { } refused)
        {
            return refused;
        }

        var (html, text, _) = await reader.WriteAsync(request.Html ?? string.Empty, picturesOf: null, cancellationToken);
        var body = JsonSerializer.SerializeToUtf8Bytes(new StoredBody(text, html));
        var stored = await files.SaveAsync(body, cancellationToken);
        var saved = await writer.ChangeAsync<Outcome<MailDraft>>(mailboxId, async mailbox =>
        {
            before = await FindAsync(mailboxId, id, cancellationToken);
            if (await RefusalAsync(id, before, request.Version, cancellationToken) is { } late)
            {
                return late;
            }

            var answered = request.AnswersId is { } answers
                ? await db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == answers, cancellationToken)
                : null;
            var draft = before?.Draft ?? new MailDraft { Id = id, MailboxId = mailboxId };
            (draft.Version, draft.AnswersId, draft.IsForward) = (draft.Version + 1, answered?.Id, request.IsForward && answered is not null);
            db.Drafts.Update(draft);
            if (before is null)
            {
                db.Entry(draft).State = EntityState.Added;
            }

            var message = new ReadMessage
            {
                From = new Person(from.Name, from.Address),
                To = people[0],
                Cc = people[1],
                Bcc = people[2],
                Subject = request.Subject?.Trim() ?? string.Empty,
                Text = text,
                Html = html,
                Snippet = MessageReader.SnippetOf(text),
                Attachments = [.. draft.Files.Select(SendingMapper.ToAttachment)],
            };
            var content = new WrittenMessage(id, message, SendStates.Draft, string.Empty, stored, body.Length + draft.Files.Sum(file => file.Size));
            if (!HasRoom(mailbox, content.Size - (before?.Message.Size ?? 0)))
            {
                return Full();
            }

            var folder = await db.Folders.SingleAsync(f => f.MailboxId == mailboxId && f.Kind == FolderKinds.Drafts, cancellationToken);
            var row = SendingMapper.ToRow(
                content, mailboxId, folder.Id, answered?.ThreadId ?? before?.Message.ThreadId ?? Guid.CreateVersion7(),
                mailbox.Revision, before?.Message.IsStarred ?? false, writer.Now, writer.Now);
            await writer.ReplaceAsync(mailbox, before?.Message, row, message, cancellationToken);
            return draft;
        }, cancellationToken);
        if (saved.IsRefused)
        {
            await ForgetAsync([stored], cancellationToken);
            return saved.Problem;
        }

        if (before is { } old)
        {
            await ForgetAsync([old.Message.BodyObject], cancellationToken);
        }

        return (await ReadAsync(mailboxId, id, cancellationToken))!;
    }

    public async Task<DraftDto?> ReadAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken)
    {
        if (await FindAsync(mailboxId, id, cancellationToken) is not var (draft, message))
        {
            return null;
        }

        // Pictures from the internet stay: they are in it because the person put or left them there.
        var body = await BodyAsync(message, cancellationToken);
        return SendingMapper.ToDto(
            message, draft.Version, draft.AnswersId, draft.IsForward, body?.Html ?? string.Empty, [.. draft.Files.Select(SendingMapper.ToDto)]);
    }

    /// <summary>Throws a draft away for good, files and all.</summary>
    public async Task<Outcome<bool>> DiscardAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken)
    {
        if (await FindAsync(mailboxId, id, cancellationToken) is not { } found)
        {
            return NotThere();
        }

        var done = await writer.ChangeAsync<Outcome<bool>>(mailboxId, async mailbox =>
        {
            if (await FindAsync(mailboxId, id, cancellationToken) is not { } now)
            {
                return NotThere();
            }

            if (!IsOpen(now.Message))
            {
                return OnItsWay();
            }

            found = now;
            await writer.DeleteAsync(mailbox, [now.Message], cancellationToken);
            return true;
        }, cancellationToken);
        if (!done.IsRefused)
        {
            await ForgetAsync([found.Message.BodyObject, .. found.Draft.Files.Select(file => file.Object)], cancellationToken);
        }

        return done;
    }

    public async Task<Outcome<DraftFileDto>> AddFileAsync(
        Guid mailboxId, Guid id, Stream content, string? name, string? type, bool inline, CancellationToken cancellationToken)
    {
        if (await FindAsync(mailboxId, id, cancellationToken) is null)
        {
            return NotThere();
        }

        using var bytes = new MemoryStream();
        var buffer = new byte[64 * 1024];
        while (await content.ReadAsync(buffer, cancellationToken) is > 0 and var read)
        {
            if (bytes.Length + read > MaxFileBytes)
            {
                return TooMuch();
            }

            bytes.Write(buffer, 0, read);
        }

        var added = await AddAsync(mailboxId, id, [new OutgoingFile(name ?? string.Empty, type ?? string.Empty, bytes.ToArray(), null, inline)], cancellationToken);
        return added.IsRefused ? added.Problem : added.Value[0];
    }

    /// <summary>Takes along what another message of the person has attached.</summary>
    public async Task<Outcome<IReadOnlyList<DraftFileDto>>> CopyFilesAsync(Guid mailboxId, Guid id, CopyFilesRequest request, CancellationToken cancellationToken)
    {
        if (await db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == request.MessageId, cancellationToken) is not { } message
            || await files.OpenAsync(message.RawObject, cancellationToken) is not { } raw)
        {
            return Problems.Of(Problems.NotFound, "That message is not in your mailbox.");
        }

        using var content = new MemoryStream();
        await using (raw)
        {
            await raw.CopyToAsync(content, cancellationToken);
        }

        var copies = new List<OutgoingFile>();
        foreach (var file in message.Attachments.Where(file => file.Inline || !request.PicturesOnly))
        {
            content.Position = 0;
            if (MessageReader.OpenAttachment(content, file.Index) is { } opened)
            {
                using (opened)
                using (var bytes = new MemoryStream())
                {
                    await opened.Content.CopyToAsync(bytes, cancellationToken);
                    copies.Add(new OutgoingFile(file.FileName, file.ContentType, bytes.ToArray(), file.ContentId, file.Inline));
                }
            }
        }

        return copies.Count == 0 ? Array.Empty<DraftFileDto>() : await AddAsync(mailboxId, id, copies, cancellationToken);
    }

    public async Task<Outcome<bool>> RemoveFileAsync(Guid mailboxId, Guid id, int index, CancellationToken cancellationToken)
    {
        DraftFile? gone = null;
        var done = await ChangeFilesAsync(mailboxId, id, (_, draft) =>
        {
            gone = draft.Files.SingleOrDefault(file => file.Index == index);
            draft.Files = [.. draft.Files.Where(file => file.Index != index)];
            return null;
        }, cancellationToken);
        if (!done.IsRefused && gone is not null)
        {
            await ForgetAsync([gone.Object], cancellationToken);
        }

        return done;
    }

    /// <summary>One file of a draft, by its number.</summary>
    public async Task<(DraftFile File, Stream Content)?> OpenFileAsync(Guid mailboxId, Guid id, int index, CancellationToken cancellationToken) =>
        await FindAsync(mailboxId, id, cancellationToken) is { } found
        && found.Draft.Files.SingleOrDefault(file => file.Index == index) is { } file
        && await files.OpenAsync(file.Object, cancellationToken) is { } content
            ? (file, content)
            : null;

    /// <summary>The draft as it would go out, with the ids and the date it keeps over every try.</summary>
    public async Task<OutgoingDraft?> LoadAsync(Guid mailboxId, Guid id, string headerId, DateTimeOffset date, CancellationToken cancellationToken)
    {
        if (await FindAsync(mailboxId, id, cancellationToken) is not var (draft, message))
        {
            return null;
        }

        var attached = new List<OutgoingFile>();
        foreach (var file in draft.Files)
        {
            await using var stored = await files.OpenAsync(file.Object, cancellationToken)
                ?? throw new ObjectStoreUnavailableException($"The file {file.FileName} of a draft is not in the store.");
            using var content = new MemoryStream();
            await stored.CopyToAsync(content, cancellationToken);
            attached.Add(new OutgoingFile(file.FileName, file.ContentType, content.ToArray(), file.ContentId, file.Inline));
        }

        var (inReplyTo, references) = await ConversationAsync(mailboxId, draft, cancellationToken);
        var body = await BodyAsync(message, cancellationToken);
        return new OutgoingDraft(
            id, new Person(message.FromName, message.FromAddress), message.Recipients, message.Subject, body?.Html ?? string.Empty,
            headerId, inReplyTo, references, date, attached);
    }

    public async Task<(MailDraft Draft, MailMessage Message)?> FindAsync(Guid mailboxId, Guid id, CancellationToken cancellationToken)
    {
        var found = await db.Drafts.AsNoTracking()
            .Where(d => d.MailboxId == mailboxId && d.Id == id)
            .Join(db.Messages.AsNoTracking(), d => d.Id, m => m.Id, (d, m) => new { Draft = d, Message = m })
            .SingleOrDefaultAsync(cancellationToken);
        return found is null ? null : (found.Draft, found.Message);
    }

    /// <summary>Deletes files that are no longer in use. When the store is away, the daily sweep takes them.</summary>
    public async Task ForgetAsync(IReadOnlyCollection<string> objects, CancellationToken cancellationToken)
    {
        try
        {
            await files.DeleteAsync(objects, cancellationToken);
        }
        catch (ObjectStoreUnavailableException)
        {
            // They stay until then, encrypted and with nothing pointing at them.
        }
    }

    /// <summary>It can be changed: it is not waiting to go, on its way, or gone.</summary>
    public static bool IsOpen(MailMessage message) => message.SendState is SendStates.Draft or SendStates.Failed;

    public static ProblemHttpResult NotThere() => Problems.Of(Problems.NotFound, "That draft is not there any more.");

    public static ProblemHttpResult OnItsWay() => Problems.Of(Problems.AlreadySent, "The message is on its way already. Take it back first, if there is still time.");

    private static ProblemHttpResult TooMuch() => Problems.Of(Problems.PayloadTooLarge, $"A message can have {MaxFileBytes / 1024 / 1024} MB of files.");

    private static ProblemHttpResult Full() => Problems.Of(Problems.MailboxFull, "Your mailbox is full. Delete something first.");

    private static bool HasRoom(Mailbox mailbox, long more) => more <= 0 || mailbox.UsedBytes + more <= (mailbox.QuotaBytes ?? Deliverer.DefaultQuotaBytes);

    /// <summary>Kept as they were typed, as a draft can be unfinished. Sending looks at them closely.</summary>
    private static IReadOnlyList<Person> Tidy(IReadOnlyList<Person>? people) =>
    [
        .. (people ?? [])
            .Where(person => !string.IsNullOrWhiteSpace(person?.Address))
            .Select(person => new Person(
                MessageReader.Clean(person.Name, 200) is { Length: > 0 } name ? name : null,
                MessageReader.Clean(person.Address, 320)!.ToLowerInvariant()))
            .DistinctBy(person => person.Address),
    ];

    private async Task<ProblemHttpResult?> RefusalAsync(
        Guid id, (MailDraft Draft, MailMessage Message)? found, int version, CancellationToken cancellationToken)
    {
        if (found is not var (draft, message))
        {
            // Also one that went out and was deleted since. Starting over with its id would take it out
            // of what was sent today.
            return await db.Messages.AnyAsync(m => m.Id == id, cancellationToken) || await db.Outgoing.AnyAsync(o => o.Id == id, cancellationToken) ? OnItsWay()
                : version == 0 ? null
                : NotThere();
        }

        return !IsOpen(message) ? OnItsWay()
            : draft.Version == version ? null
            : Problems.Of(Problems.Conflict, "The draft was changed on another device. Open it again to see how it is now.");
    }

    private async Task<StoredBody?> BodyAsync(MailMessage message, CancellationToken cancellationToken)
    {
        await using var stored = await files.OpenAsync(message.BodyObject, cancellationToken);
        return stored is null ? null : await JsonSerializer.DeserializeAsync<StoredBody>(stored, cancellationToken: cancellationToken);
    }

    private async Task<Outcome<IReadOnlyList<DraftFileDto>>> AddAsync(
        Guid mailboxId, Guid id, List<OutgoingFile> added, CancellationToken cancellationToken)
    {
        var stored = new List<(OutgoingFile File, string Object)>();
        foreach (var file in added)
        {
            stored.Add((file, await files.SaveAsync(file.Content, cancellationToken)));
        }

        var made = new List<DraftFile>();
        var done = await ChangeFilesAsync(mailboxId, id, (mailbox, draft) =>
        {
            var size = added.Sum(file => (long)file.Content.Length);
            if (draft.Files.Count + added.Count > MaxFiles || draft.Files.Sum(file => file.Size) + size > MaxFileBytes)
            {
                return TooMuch();
            }

            if (!HasRoom(mailbox, size))
            {
                return Full();
            }

            var next = draft.Files.Count == 0 ? 0 : draft.Files.Max(file => file.Index) + 1;
            foreach (var (file, name) in stored)
            {
                var index = next++;
                made.Add(new DraftFile(
                    index, MessageReader.SafeFileName(file.FileName, index), TypeOf(file.ContentType), file.Content.Length,
                    file.ContentId ?? (file.Inline ? $"{Guid.NewGuid():N}@runova-mail" : null), file.Inline, name));
            }

            draft.Files = [.. draft.Files, .. made];
            return null;
        }, cancellationToken);
        if (done.IsRefused)
        {
            await ForgetAsync([.. stored.Select(file => file.Object)], cancellationToken);
            return done.Problem;
        }

        return made.ConvertAll(SendingMapper.ToDto);
    }

    private Task<Outcome<bool>> ChangeFilesAsync(
        Guid mailboxId, Guid id, Func<Mailbox, MailDraft, ProblemHttpResult?> change, CancellationToken cancellationToken) =>
        writer.ChangeAsync<Outcome<bool>>(mailboxId, async mailbox =>
        {
            var draft = await db.Drafts.SingleOrDefaultAsync(d => d.MailboxId == mailboxId && d.Id == id, cancellationToken);
            var message = await db.Messages.SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == id, cancellationToken);
            if (draft is null || message is null)
            {
                return NotThere();
            }

            if (!IsOpen(message))
            {
                return OnItsWay();
            }

            var before = draft.Files.Sum(file => file.Size);
            if (change(mailbox, draft) is { } refused)
            {
                return refused;
            }

            var more = draft.Files.Sum(file => file.Size) - before;
            mailbox.UsedBytes += more;
            message.Size += more;
            message.Attachments = [.. draft.Files.Select(SendingMapper.ToAttachment)];
            message.HasFiles = draft.Files.Any(file => !file.Inline);
            message.Revision = mailbox.Revision;
            return true;
        }, cancellationToken);

    /// <summary>The ids a mail program needs to show an answer under what it answers.</summary>
    private async Task<(string? InReplyTo, IReadOnlyList<string> References)> ConversationAsync(Guid mailboxId, MailDraft draft, CancellationToken cancellationToken)
    {
        if (draft is not { AnswersId: { } answers, IsForward: false }
            || await db.Messages.AsNoTracking().SingleOrDefaultAsync(m => m.MailboxId == mailboxId && m.Id == answers, cancellationToken) is not { } answered)
        {
            return (null, []);
        }

        // The provider's id is the one the other side has seen.
        var id = answered.OtherHeaderId ?? answered.HeaderId;
        var earlier = await db.References.AsNoTracking().Where(r => r.MessageSeq == answered.Seq).Select(r => r.HeaderId).ToListAsync(cancellationToken);
        return (id, id is null ? earlier : [.. earlier.Where(other => other != id).TakeLast(20), id]);
    }

    private static string TypeOf(string type) => MimeKit.ContentType.TryParse(type, out var parsed) ? parsed.MimeType.ToLowerInvariant() : "application/octet-stream";
}
