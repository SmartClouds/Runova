using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using MimeKit;
using MimeKit.Utils;

namespace Runova.Mail.Messages;

/// <summary>
/// Reads raw messages. Whatever is in one, reading it ends with a <see cref="ReadMessage"/>: a field
/// that makes no sense is left empty, because a message somebody can half read beats one that is lost.
/// The HTML is only taken out here. What it says is added by <see cref="With"/>.
/// </summary>
internal static partial class MessageReader
{
    public const int MaxSnippetLength = 200;
    public const int MaxPeople = 1_000;
    public const int MaxFileNameLength = 150;

    private const int MaxReferences = 100;
    private const int MaxIdLength = 500;
    private const int MaxSubjectLength = 1_000;
    private const int MaxAttachments = 500;
    private const string CloudflareServer = "mx.cloudflare.net";

    private static readonly ParserOptions _options = MakeOptions();

    public static ReadMessage Read(Stream raw)
    {
        using var message = Load(raw);
        if (message is null)
        {
            return new ReadMessage { From = new Person(null, string.Empty) };
        }

        var (textPart, htmlPart, attachments) = Walk(message.Body);
        var text = TextOf(textPart);
        return new ReadMessage
        {
            From = People(message.From).FirstOrDefault() ?? People(new InternetAddressList([message.Sender ?? new MailboxAddress(string.Empty, string.Empty)])).FirstOrDefault() ?? new Person(null, string.Empty),
            To = People(message.To),
            Cc = People(message.Cc),
            Bcc = People(message.Bcc),
            ReplyTo = People(message.ReplyTo),
            Subject = Clean(message.Subject, MaxSubjectLength) ?? string.Empty,
            SentAt = message.Date > DateTimeOffset.UnixEpoch ? message.Date : null,
            MessageId = Id(message.MessageId),
            InReplyTo = Id(message.InReplyTo),
            // The newest ones are at the end, and those are the ones a thread is found by.
            References = [.. message.References.Select(Id).OfType<string>().Distinct(StringComparer.Ordinal).TakeLast(MaxReferences)],
            Text = text,
            Html = TextOf(htmlPart),
            Snippet = SnippetOf(text ?? string.Empty),
            Attachments = [.. attachments.Select(Describe)],
            Checks = ChecksOf(message.Headers),
        };
    }

    /// <summary>
    /// The message with what its HTML says. One whose HTML is too much to read is kept as its text
    /// alone, so that nobody who opens it later has that trouble again.
    /// </summary>
    /// <param name="look">Null when the HTML was given up on.</param>
    public static ReadMessage With(ReadMessage message, HtmlLook? look)
    {
        if (message.Html is not { } html)
        {
            return message;
        }

        var text = message.Text ?? look?.Text ?? BoundedHtml.TextWithoutParsing(html);
        return message with
        {
            Text = text,
            Html = look is null ? null : html,
            Snippet = SnippetOf(text),
            HasMisleadingLink = look is { HasMisleadingLink: true },
        };
    }

    /// <summary>One attachment out of a raw message, or null when it has none with that number.</summary>
    public static OpenedAttachment? OpenAttachment(Stream raw, int index)
    {
        using var message = Load(raw);
        if (message is null || index < 0)
        {
            return null;
        }

        var (_, _, attachments) = Walk(message.Body);
        return index < attachments.Count
            ? new OpenedAttachment(Describe(attachments[index], index), ContentOf(attachments[index]))
            : null;
    }

    /// <summary>
    /// A name that is safe to save under on any system: the last part of a path, with nothing in it
    /// that hides, reverses or redirects.
    /// </summary>
    public static string SafeFileName(string? name, int index)
    {
        var last = (name ?? string.Empty).Split('/', '\\')[^1];
        var safe = new StringBuilder();
        foreach (var character in last)
        {
            if (char.IsControl(character) || char.GetUnicodeCategory(character) is UnicodeCategory.Format)
            {
                continue;
            }

            safe.Append("<>:\"|?*".Contains(character, StringComparison.Ordinal) ? '_' : character);
        }

        var clean = safe.ToString().Trim().Trim('.').Trim();
        if (clean.Length == 0)
        {
            return string.Create(CultureInfo.InvariantCulture, $"attachment-{index + 1}");
        }

        if (clean.Length <= MaxFileNameLength)
        {
            return clean;
        }

        var extension = Path.GetExtension(clean);
        return extension.Length is > 1 and <= 12
            ? CutText(clean, MaxFileNameLength - extension.Length) + extension
            : CutText(clean, MaxFileNameLength);
    }

    private static ParserOptions MakeOptions()
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        return new ParserOptions
        {
            MaxMimeDepth = 50,
            MaxHeaderLength = 4 * 1024 * 1024,
            CharsetEncoding = Encoding.UTF8,
        };
    }

    private static MimeMessage? Load(Stream raw)
    {
        try
        {
            return MimeMessage.Load(_options, MimeBounds.Cut(raw, _options));
        }
        // What the parser gives up on: no headers at all, or ones past its limits.
        catch (Exception error) when (error is FormatException or ParseException or ArgumentException or InvalidOperationException)
        {
            return null;
        }
    }

    /// <summary>The first text and HTML a person would be shown, and everything else as attachments.</summary>
    private static (TextPart? Text, TextPart? Html, List<MimeEntity> Attachments) Walk(MimeEntity? body)
    {
        TextPart? text = null;
        TextPart? html = null;
        var attachments = new List<MimeEntity>();
        var left = new Stack<MimeEntity>();
        if (body is not null)
        {
            left.Push(body);
        }

        while (left.TryPop(out var entity) && attachments.Count < MaxAttachments)
        {
            if (entity is Multipart parts)
            {
                for (var i = parts.Count - 1; i >= 0; i--)
                {
                    left.Push(parts[i]);
                }
            }
            else if (entity is TextPart { IsAttachment: false } words && words.ContentType.Name is null && text is null && !words.IsHtml && words.IsPlain)
            {
                text = words;
            }
            else if (entity is TextPart { IsAttachment: false, IsHtml: true } markup && html is null)
            {
                html = markup;
            }
            else
            {
                attachments.Add(entity);
            }
        }

        return (text, html, attachments);
    }

    private static ReadAttachment Describe(MimeEntity entity, int index)
    {
        using var content = ContentOf(entity);
        var name = entity switch
        {
            MessagePart inner when string.IsNullOrWhiteSpace(inner.ContentDisposition?.FileName) =>
                (string.IsNullOrWhiteSpace(inner.Message?.Subject) ? "message" : inner.Message.Subject.Replace('/', '_').Replace('\\', '_')) + ".eml",
            MimePart part => part.FileName,
            _ => entity.ContentDisposition?.FileName,
        };
        var contentId = Id(entity.ContentId);
        return new ReadAttachment(
            index,
            SafeFileName(name, index),
            entity.ContentType.MimeType.ToLowerInvariant(),
            content.Length,
            contentId,
            // Only a part the HTML can point at is inside the message. Some senders call every file inline.
            Inline: contentId is not null && !entity.IsAttachment);
    }

    private static MemoryStream ContentOf(MimeEntity entity)
    {
        var content = new MemoryStream();
        switch (entity)
        {
            case MimePart { Content: { } encoded }:
                encoded.DecodeTo(content);
                break;
            case MessagePart { Message: { } inner }:
                inner.WriteTo(content);
                break;
        }

        content.Position = 0;
        return content;
    }

    private static string? TextOf(TextPart? part)
    {
        if (part?.Content is null)
        {
            return null;
        }

        try
        {
            return part.Text;
        }
        // A character set nobody has heard of. The words are mostly ASCII either way.
        catch (Exception error) when (error is NotSupportedException or ArgumentException or FormatException)
        {
            using var content = ContentOf(part);
            return Encoding.UTF8.GetString(content.ToArray());
        }
    }

    private static List<Person> People(InternetAddressList list) =>
        [.. list.Mailboxes
            .Where(mailbox => !string.IsNullOrWhiteSpace(mailbox.Address))
            .Take(MaxPeople)
            .Select(mailbox => new Person(Clean(mailbox.Name, 200), CutText(mailbox.Address.Trim().ToLowerInvariant(), 320)))];

    private static string? Id(string? id)
    {
        var bare = id?.Trim().TrimStart('<').TrimEnd('>').Trim();
        return bare is { Length: > 0 and <= MaxIdLength } ? bare : null;
    }

    /// <summary>One line without control characters, or null when nothing is left.</summary>
    public static string? Clean(string? text, int max)
    {
        var line = new string([.. (text ?? string.Empty).Select(c => char.IsControl(c) ? ' ' : c)]).Trim();
        return line.Length == 0 ? null : CutText(line, max);
    }

    /// <summary>Never cuts a character in half.</summary>
    private static string CutText(string text, int max)
    {
        if (text.Length <= max)
        {
            return text;
        }

        return char.IsHighSurrogate(text[max - 1]) ? text[..(max - 1)] : text[..max];
    }

    /// <summary>
    /// The first words somebody wrote: no quoted lines, and none of the invisible padding newsletters
    /// put behind their preview line.
    /// </summary>
    public static string SnippetOf(string text)
    {
        var own = new StringBuilder();
        foreach (var line in text.ReplaceLineEndings("\n").Split('\n'))
        {
            var trimmed = line.Trim();
            if (trimmed.StartsWith('>'))
            {
                continue;
            }

            if (QuoteIntroduction().IsMatch(trimmed) && own.Length > 0)
            {
                break;
            }

            own.Append(trimmed).Append(' ');
            if (own.Length > MaxSnippetLength * 4)
            {
                break;
            }
        }

        var words = Squeeze(own.ToString());
        return CutText(words.Length > 0 ? words : Squeeze(QuoteMarks().Replace(text, string.Empty)), MaxSnippetLength);
    }

    private static string Squeeze(string text)
    {
        var output = new StringBuilder();
        foreach (var character in text.Length > 10_000 ? text[..10_000] : text)
        {
            // U+034F joins letters and shows nothing. The others are in the Format category.
            if (character == '͏' || (char.GetUnicodeCategory(character) is UnicodeCategory.Format && character is not ('‌' or '‍')))
            {
                continue;
            }

            var invisible = char.IsWhiteSpace(character) || char.IsControl(character);
            if (!invisible)
            {
                // A joiner matters between letters (Persian, emoji) and is padding anywhere else.
                if (character is '‌' or '‍' && (output.Length == 0 || output[^1] == ' '))
                {
                    continue;
                }

                output.Append(character);
            }
            else if (output.Length > 0 && output[^1] != ' ')
            {
                output.Append(' ');
            }
        }

        return output.ToString().TrimEnd(' ', '‌', '‍');
    }

    /// <summary>
    /// Cloudflare's verdict. It is only believed above the first Received header, which is where the
    /// last server to handle the message writes: anything below came with the message.
    /// </summary>
    private static SenderChecks ChecksOf(HeaderList headers)
    {
        foreach (var header in headers)
        {
            if (header.Id is HeaderId.Received)
            {
                break;
            }

            if (header.Id is HeaderId.AuthenticationResults && AuthenticationResults.Read(header.Value, CloudflareServer) is { } checks)
            {
                return checks;
            }
        }

        return SenderChecks.None;
    }

    [GeneratedRegex(@"^(on\b.{0,200}\bwrote:|-{3,}\s*(original message|forwarded message)\b.*|_{10,})$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex QuoteIntroduction();

    [GeneratedRegex("^[ \t>]+", RegexOptions.Multiline | RegexOptions.CultureInvariant)]
    private static partial Regex QuoteMarks();
}
