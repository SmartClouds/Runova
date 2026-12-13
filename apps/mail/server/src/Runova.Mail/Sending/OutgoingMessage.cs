using System.Security.Cryptography;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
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

    public static OutgoingMessage Make(OutgoingDraft draft)
    {
        var clean = HtmlCleaner.Clean(draft.Html, remoteImages: true).Html;
        var files = new List<OutgoingFile>(draft.Files.Select(file => file with
        {
            FileName = MessageReader.SafeFileName(file.FileName, 0),
            ContentType = ContentType.TryParse(file.ContentType, out var type) ? type.MimeType : "application/octet-stream",
        }));
        var html = AttachPictures(clean, draft.Id, files);
        return new OutgoingMessage(draft with { Recipients = Once(draft.Recipients) }, html, HtmlText.Of(html), files);
    }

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

    /// <summary>Moves pictures that are written into the HTML to files next to it.</summary>
    private static string AttachPictures(string html, Guid id, List<OutgoingFile> files)
    {
        if (!html.Contains("data:", StringComparison.Ordinal))
        {
            return html;
        }

        using var document = BoundedHtml.Parse(html);
        var changed = false;
        foreach (var picture in document.QuerySelectorAll("img[src]"))
        {
            if (DataPicture().Match(picture.GetAttribute("src")!) is not { Success: true } match)
            {
                continue;
            }

            changed = true;
            var content = new byte[match.Groups["data"].Length];
            if (!Convert.TryFromBase64String(match.Groups["data"].Value, content, out var length) || length == 0)
            {
                picture.RemoveAttribute("src");
                continue;
            }

            // Named after what is in it, so the same picture is the same file every time.
            var hash = Convert.ToHexStringLower(SHA256.HashData(content.AsSpan(0, length)))[..20];
            var contentId = $"{hash}.{id:N}@runova-mail";
            if (files.All(file => file.ContentId != contentId))
            {
                var kind = match.Groups["kind"].Value;
                files.Add(new OutgoingFile($"picture-{hash[..8]}.{(kind == "jpeg" ? "jpg" : kind)}", "image/" + kind, content[..length], contentId, Inline: true));
            }

            picture.SetAttribute("src", "cid:" + contentId);
        }

        return changed ? document.Body!.InnerHtml : html;
    }

    private static string OneLine(string text)
    {
        var line = LineBreaks().Replace(text, " ").Trim();
        return line.Length <= MaxSubjectLength ? line : line[..MaxSubjectLength];
    }

    [GeneratedRegex(@"[\p{Cc}\u2028\u2029]+", RegexOptions.CultureInvariant)]
    private static partial Regex LineBreaks();

    [GeneratedRegex("^data:image/(?<kind>png|jpeg|gif|webp);base64,(?<data>.*)$", RegexOptions.CultureInvariant | RegexOptions.Singleline)]
    private static partial Regex DataPicture();
}
