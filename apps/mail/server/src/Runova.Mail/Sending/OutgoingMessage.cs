using System.Text.RegularExpressions;
using MimeKit;
using MimeKit.Text;
using Runova.Mail.Data;
using Runova.Mail.Messages;

namespace Runova.Mail.Sending;

/// <param name="ContentId">What the HTML calls it, without the brackets, for a picture in the text.</param>
internal sealed record OutgoingFile(string FileName, string ContentType, byte[] Content, string? ContentId, bool Inline);

/// <summary>What a person wrote, with the ids and the date it keeps over every try.</summary>
internal sealed record OutgoingDraft(
    Guid Id,
    Person From,
    Recipients Recipients,
    string Subject,
    string Html,
    string HeaderId,
    string? InReplyTo,
    IReadOnlyList<string> References,
    DateTimeOffset Date,
    IReadOnlyList<OutgoingFile> Files);

/// <summary>
/// A message as it leaves the server. Made twice from the same draft it is the same, byte for byte, so
/// a provider that is asked again knows it.
/// </summary>
internal sealed partial record OutgoingMessage(OutgoingDraft Draft, string Html, string Text, IReadOnlyList<OutgoingFile> Files)
{
    private const int MaxSubjectLength = 1_000;

    public Guid Id => Draft.Id;

    public Person From => Draft.From;

    public Recipients Recipients => Draft.Recipients;

    public string Subject { get; } = OneLine(Draft.Subject);

    public string HeaderId => Draft.HeaderId;

    /// <summary>Everybody who gets it, blind copies last.</summary>
    public IEnumerable<Person> Everybody => Recipients.To.Concat(Recipients.Cc).Concat(Recipients.Bcc);

    /// <summary>The headers that put it into its conversation.</summary>
    public IEnumerable<KeyValuePair<string, string>> ThreadHeaders()
    {
        if (Draft.InReplyTo is { } answered)
        {
            yield return new("In-Reply-To", $"<{answered}>");
        }

        if (Draft.References.Count > 0)
        {
            yield return new("References", string.Join(' ', Draft.References.Select(id => $"<{id}>")));
        }
    }

    /// <summary>For HTML the server wrote itself. A person's goes through <see cref="HtmlReader"/> first.</summary>
    public static OutgoingMessage Make(OutgoingDraft draft) => Make(draft, HtmlWork.Write(draft.Html, draft.Id));

    public static OutgoingMessage Make(OutgoingDraft draft, WrittenHtml written) => new(
        draft with { Recipients = Once(draft.Recipients) },
        written.Html,
        written.Text,
        [
            .. draft.Files.Select(file => file with
            {
                FileName = MessageReader.SafeFileName(file.FileName, 0),
                ContentType = ContentType.TryParse(file.ContentType, out var type) ? type.MimeType : "application/octet-stream",
            }),
            .. written.Pictures.Select(picture => new OutgoingFile(picture.FileName, picture.ContentType, picture.Content, picture.ContentId, Inline: true)),
        ]);

    /// <summary>Everybody once, where most people see them. SendGrid refuses an address that comes twice.</summary>
    private static Recipients Once(Recipients all)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        List<Person> New(IEnumerable<Person> people) => [.. people.Where(person => seen.Add(person.Address))];
        return new Recipients(New(all.To), New(all.Cc), New(all.Bcc), all.ReplyTo);
    }

    /// <summary>The whole message, as the sender keeps it and as people on this server get it. Blind copies are not in it.</summary>
    public byte[] ToMime()
    {
        using var message = new MimeMessage();
        // MimeKit's own list starts with a date and an id made up on the spot.
        message.Headers.Clear();
        message.From.Add(Address(From));
        message.To.AddRange(Recipients.To.Select(Address));
        message.Cc.AddRange(Recipients.Cc.Select(Address));
        message.Subject = Subject;
        message.Date = Draft.Date;
        message.MessageId = HeaderId;
        if (Draft.InReplyTo is { } answered)
        {
            message.InReplyTo = answered;
        }

        foreach (var id in Draft.References)
        {
            message.References.Add(id);
        }

        message.MimeVersion = new Version(1, 0);
        message.Body = Body();
        using var raw = new MemoryStream();
        var format = FormatOptions.Default.Clone();
        format.NewLineFormat = NewLineFormat.Dos;
        message.WriteTo(format, raw);
        return raw.ToArray();
    }

    private MimeEntity Body()
    {
        var boundaries = 0;
        T Bounded<T>(T part) where T : Multipart
        {
            part.Boundary = $"=-{Id:N}-{++boundaries}";
            return part;
        }

        MimeEntity body = Bounded(new MultipartAlternative(TextOf(TextFormat.Plain, Text), TextOf(TextFormat.Html, Html)));
        var pictures = Files.Where(file => file.Inline).ToList();
        if (pictures.Count > 0)
        {
            var related = Bounded(new MultipartRelated { Root = body });
            pictures.ForEach(file => related.Add(Part(file)));
            body = related;
        }

        var attached = Files.Where(file => !file.Inline).ToList();
        if (attached.Count > 0)
        {
            var mixed = Bounded(new Multipart("mixed") { body });
            attached.ForEach(file => mixed.Add(Part(file)));
            body = mixed;
        }

        return body;
    }

    private static TextPart TextOf(TextFormat format, string text)
    {
        var part = new TextPart(format) { ContentTransferEncoding = ContentEncoding.QuotedPrintable };
        part.SetText("utf-8", text);
        return part;
    }

    private static MimePart Part(OutgoingFile file)
    {
        var part = new MimePart(ContentType.Parse(file.ContentType))
        {
            Content = new MimeContent(new MemoryStream(file.Content, writable: false)),
            ContentDisposition = new ContentDisposition(file.Inline ? ContentDisposition.Inline : ContentDisposition.Attachment),
            ContentTransferEncoding = ContentEncoding.Base64,
            FileName = file.FileName,
        };
        if (file.ContentId is { } id)
        {
            part.ContentId = id;
        }

        return part;
    }

    private static MailboxAddress Address(Person person) => new(person.Name is { } name ? OneLine(name) : null, person.Address);

    private static string OneLine(string text)
    {
        var line = LineBreaks().Replace(text, " ").Trim();
        return line.Length <= MaxSubjectLength ? line : line[..MaxSubjectLength];
    }

    [GeneratedRegex(@"[\p{Cc}\u2028\u2029]+", RegexOptions.CultureInvariant)]
    private static partial Regex LineBreaks();
}
