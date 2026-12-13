using System.Text;
using Runova.Mail.Data;
using Runova.Mail.Messages;
using Runova.Mail.Sending;

namespace Runova.Mail.Tests.Sending;

/// <summary>What leaves the server, made from what a person wrote.</summary>
public sealed class OutgoingTests
{
    private const string Pixel = "iVBORw0KGgo=";

    private static OutgoingMessage Make(string html, string subject = "Hello", params OutgoingFile[] files) => OutgoingMessage.Make(new OutgoingDraft(
        Guid.Parse("01980000-0000-7000-8000-000000000001"),
        new Person("Sam Doe", "sam@example.com"),
        new Recipients([new Person("Kim", "kim@example.org")], [new Person(null, "lee@example.org")], [new Person("Secret", "boss@example.org")], []),
        subject, html, "id-1@example.com", "zero@example.org", ["root@example.org", "zero@example.org"],
        new DateTimeOffset(2026, 12, 13, 9, 0, 0, TimeSpan.Zero), files));

    private static (ReadMessage Message, string Raw) Sent(OutgoingMessage message)
    {
        var raw = message.ToMime();
        return (MessageReader.Read(new MemoryStream(raw)), Encoding.UTF8.GetString(raw));
    }

    [Fact]
    public void People_ids_and_the_conversation_are_in_it()
    {
        var (message, raw) = Sent(Make("<p>Hello <b>Kim</b></p>"));

        Assert.Equal(new Person("Sam Doe", "sam@example.com"), message.From);
        Assert.Equal([new Person("Kim", "kim@example.org")], message.To);
        Assert.Equal([new Person(null, "lee@example.org")], message.Cc);
        Assert.Equal(("id-1@example.com", "zero@example.org"), (message.MessageId, message.InReplyTo));
        Assert.Equal(["root@example.org", "zero@example.org"], message.References);
        Assert.Equal(new DateTimeOffset(2026, 12, 13, 9, 0, 0, TimeSpan.Zero), message.SentAt);
        Assert.Contains("MIME-Version: 1.0", raw, StringComparison.Ordinal);
    }

    /// <summary>AC3.</summary>
    [Fact]
    public void Blind_copies_are_nowhere_in_it()
    {
        var message = Make("<p>Hello</p>");

        Assert.DoesNotContain("boss@example.org", Sent(message).Raw, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Secret", Sent(message).Raw, StringComparison.Ordinal);
        Assert.Equal(["kim@example.org", "lee@example.org", "boss@example.org"], message.Everybody.Select(p => p.Address));
    }

    [Fact]
    public void It_has_the_words_as_plain_text_too()
    {
        var message = Make("<p>Hello Kim,</p><ul><li>one</li><li>two</li></ul>");

        Assert.Contains("Hello Kim,", message.Text, StringComparison.Ordinal);
        Assert.Contains("two", message.Text, StringComparison.Ordinal);
        Assert.DoesNotContain("<", message.Text, StringComparison.Ordinal);
        var (read, _) = Sent(message);
        Assert.Contains("Hello Kim,", read.Text, StringComparison.Ordinal);
        Assert.Contains("<li>one</li>", read.Html, StringComparison.Ordinal);
    }

    /// <summary>A client under attack, or a pasted page, must not make this server send code to others.</summary>
    [Fact]
    public void Code_in_it_does_not_go_out()
    {
        var message = Make("<p onclick=\"steal()\">Hi</p><script>steal()</script><form action=\"https://x.example\"><input></form>");

        Assert.DoesNotContain("steal", message.Html, StringComparison.Ordinal);
        Assert.DoesNotContain("<form", message.Html, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Hi", message.Html, StringComparison.Ordinal);
    }

    /// <summary>Most mail programs do not show pictures that are written into the HTML.</summary>
    [Fact]
    public void A_pasted_picture_becomes_an_attachment_in_the_text()
    {
        var message = Make($"<p>Look: <img src=\"data:image/png;base64,{Pixel}\" alt=\"me\"> and <img src=\"data:image/png;base64,{Pixel}\"></p>");

        // The same picture twice goes along once.
        var picture = Assert.Single(message.Files);
        Assert.Equal(("image/png", true), (picture.ContentType, picture.Inline));
        Assert.Equal(Convert.FromBase64String(Pixel), picture.Content);
        Assert.Contains($"src=\"cid:{picture.ContentId}\"", message.Html, StringComparison.Ordinal);
        Assert.DoesNotContain("data:image", message.Html, StringComparison.Ordinal);
        Assert.True(Assert.Single(Sent(message).Message.Attachments).Inline);
    }

    [Fact]
    public void A_picture_that_is_not_one_is_left_out()
    {
        var message = Make("<p>Look: <img src=\"data:image/png;base64,%%%\"> there</p>");

        Assert.Empty(message.Files);
        Assert.DoesNotContain("data:", message.Html, StringComparison.Ordinal);
    }

    /// <summary>Words that look like a picture are words.</summary>
    [Fact]
    public void Text_about_html_stays_as_it_is()
    {
        var message = Make("<p>Write src=\"data:image/png;base64,AAAA\" there</p>");

        Assert.Empty(message.Files);
        Assert.Contains("data:image/png;base64,AAAA", message.Text, StringComparison.Ordinal);
    }

    [Fact]
    public void Files_go_along_byte_for_byte()
    {
        var bytes = Enumerable.Range(0, 5_000).Select(i => (byte)(i * 7)).ToArray();
        var message = Make("<p>See the file.</p>", files: [new OutgoingFile("گزارش.pdf", "application/pdf", bytes, null, Inline: false)]);

        var raw = message.ToMime();
        using var opened = MessageReader.OpenAttachment(new MemoryStream(raw), 0)!;
        using var content = new MemoryStream();
        opened.Content.CopyTo(content);

        Assert.Equal(("گزارش.pdf", "application/pdf"), (opened.Attachment.FileName, opened.Attachment.ContentType));
        Assert.Equal(bytes, content.ToArray());
    }

    /// <summary>A line break in a header would start a header of the attacker's own.</summary>
    [Fact]
    public void Nothing_can_add_a_header()
    {
        var message = Make("<p>Hi</p>", subject: "Hello\r\nBcc: victim@example.org\r\n\r\nBody", files: [new OutgoingFile("a\r\nX-Evil: 1.txt", "text/plain\r\nX-Evil: 2", [1], null, false)]);

        Assert.DoesNotContain('\n', message.Subject);
        var lines = Sent(message).Raw.Split("\r\n");
        Assert.DoesNotContain(lines, line => line.StartsWith("Bcc:", StringComparison.OrdinalIgnoreCase) || line.StartsWith("X-Evil", StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>A message tried again has to be the same one, or a provider takes it for another.</summary>
    [Fact]
    public void Making_it_twice_gives_the_same()
    {
        var html = $"<p>Look: <img src=\"data:image/png;base64,{Pixel}\"></p>";

        Assert.Equal(Make(html).ToMime(), Make(html).ToMime());
    }

    [Fact]
    public void An_empty_message_can_be_sent()
    {
        var (message, _) = Sent(Make(string.Empty, subject: string.Empty));

        Assert.Equal(string.Empty, message.Subject);
        Assert.Equal("sam@example.com", message.From.Address);
    }
}
