using System.Text;
using Runova.Mail.Messages;

namespace Runova.Mail.Tests.Messages;

/// <summary>What a raw message says, and that no message can stop the reader (AC8).</summary>
public sealed class MessageReaderTests
{
    private static ReadMessage Read(string raw, Encoding? encoding = null)
    {
        var message = MessageReader.Read(new MemoryStream((encoding ?? Encoding.UTF8).GetBytes(raw.ReplaceLineEndings("\r\n"))));
        return MessageReader.With(message, message.Html is { } html ? HtmlWork.Look(html) : null);
    }

    private const string WithAttachments = """
        From: =?utf-8?B?2LPYp9ix2Kc=?= <Sara@Example.com>
        To: Sam Doe <sam@example.com>, team: a@example.com, b@example.com;
        Cc: "Last, First" <c@example.com>
        Reply-To: desk@example.com
        Subject: =?utf-8?Q?Offer_for_=E2=82=AC5?=
        Date: Sun, 13 Dec 2026 10:15:00 +0330
        Message-ID: <one@example.com>
        In-Reply-To: <zero@example.com>
        References: <root@example.com>
         <zero@example.com>
        MIME-Version: 1.0
        Content-Type: multipart/mixed; boundary=mixed

        --mixed
        Content-Type: multipart/related; boundary=related

        --related
        Content-Type: multipart/alternative; boundary=alternative

        --alternative
        Content-Type: text/plain; charset=utf-8

        Hello Sam,
        here is the offer.
        --alternative
        Content-Type: text/html; charset=utf-8

        <p>Hello Sam,</p><img src="cid:logo@x">
        --alternative--
        --related
        Content-Type: image/png
        Content-ID: <logo@x>
        Content-Disposition: inline; filename=logo.png
        Content-Transfer-Encoding: base64

        iVBORw0KGgo=
        --related--
        --mixed
        Content-Type: application/pdf; name="../../etc/offer:1.pdf"
        Content-Disposition: attachment; filename="../../etc/offer:1.pdf"
        Content-Transfer-Encoding: base64

        JVBERi0xLjc=
        --mixed--
        """;

    [Fact]
    public void People_dates_and_ids_are_read()
    {
        var message = Read(WithAttachments);

        Assert.Equal(new Person("سارا", "sara@example.com"), message.From);
        Assert.Equal([new Person("Sam Doe", "sam@example.com"), new Person(null, "a@example.com"), new Person(null, "b@example.com")], message.To);
        Assert.Equal([new Person("Last, First", "c@example.com")], message.Cc);
        Assert.Equal([new Person(null, "desk@example.com")], message.ReplyTo);
        Assert.Equal("Offer for €5", message.Subject);
        Assert.Equal(new DateTimeOffset(2026, 12, 13, 6, 45, 0, TimeSpan.Zero), message.SentAt);
        Assert.Equal("one@example.com", message.MessageId);
        Assert.Equal("zero@example.com", message.InReplyTo);
        Assert.Equal(["root@example.com", "zero@example.com"], message.References);
    }

    [Fact]
    public void Both_bodies_and_every_attachment_are_found()
    {
        var message = Read(WithAttachments);

        Assert.StartsWith("Hello Sam,", message.Text, StringComparison.Ordinal);
        Assert.Contains("cid:logo@x", message.Html, StringComparison.Ordinal);
        Assert.Equal(
            [
                new ReadAttachment(0, "logo.png", "image/png", 8, "logo@x", Inline: true),
                new ReadAttachment(1, "offer_1.pdf", "application/pdf", 8, null, Inline: false),
            ],
            message.Attachments);
    }

    [Fact]
    public void An_attachment_is_opened_by_its_number()
    {
        var raw = Encoding.UTF8.GetBytes(WithAttachments.ReplaceLineEndings("\r\n"));

        using var pdf = MessageReader.OpenAttachment(new MemoryStream(raw), 1)!;
        using var copy = new MemoryStream();
        pdf.Content.CopyTo(copy);

        Assert.Equal("%PDF-1.7"u8.ToArray(), copy.ToArray());
        Assert.Equal("offer_1.pdf", pdf.Attachment.FileName);
        Assert.Null(MessageReader.OpenAttachment(new MemoryStream(raw), 2));
        Assert.Null(MessageReader.OpenAttachment(new MemoryStream(raw), -1));
    }

    [Theory]
    [InlineData("windows-1256")]
    [InlineData("iso-8859-6")]
    public void Old_character_sets_are_read(string charset)
    {
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        var message = Read(
            $"From: a@example.com\nContent-Type: text/plain; charset={charset}\nContent-Transfer-Encoding: 8bit\n\nسلام\n", Encoding.GetEncoding(charset));

        Assert.Equal("سلام", message.Text!.Trim());
    }

    [Fact]
    public void A_message_with_only_html_still_has_text_to_search_and_show()
    {
        var message = Read("""
            From: a@example.com
            Content-Type: text/html; charset=utf-8

            <html><head><title>no</title><style>p { color: red }</style></head><body>
            <script>alert(1)</script><p>First line</p><p>Second&nbsp;&amp; last</p></body></html>
            """);

        Assert.Equal("First line\nSecond & last", message.Text!.ReplaceLineEndings("\n").Trim());
        Assert.Equal("First line Second & last", message.Snippet);
    }

    [Theory]
    [InlineData("Hello\n\n  there \t friend", "Hello there friend")]
    [InlineData("New words\n\nOn Monday Sam wrote:\n> old words\n> more", "New words")]
    [InlineData("‌ ‌ ͏﻿Actual text", "Actual text")]
    [InlineData("> only a quote", "only a quote")]
    [InlineData("", "")]
    public void The_snippet_is_the_first_words_somebody_wrote(string text, string expected) =>
        Assert.Equal(expected, Read($"From: a@example.com\nContent-Type: text/plain; charset=utf-8\n\n{text}").Snippet);

    [Fact]
    public void A_snippet_is_cut_between_characters_and_never_inside_one()
    {
        var snippet = Read("From: a@example.com\nContent-Type: text/plain; charset=utf-8\n\n" + string.Concat(Enumerable.Repeat("😀", 500))).Snippet;

        Assert.InRange(snippet.Length, 100, MessageReader.MaxSnippetLength);
        Assert.DoesNotContain('�', Encoding.UTF8.GetString(Encoding.UTF8.GetBytes(snippet)));
    }

    /// <summary>AC8: every one of these is stored as something, with no exception.</summary>
    [Theory]
    [InlineData("")]
    [InlineData("\n\n\n")]
    [InlineData("no headers at all, just words")]
    [InlineData("From: \nTo: ,,,;;;<<>>\nDate: yesterday-ish\nSubject:\n\nbody")]
    [InlineData("From: a@example.com\nContent-Type: multipart/mixed; boundary=x\n\n--x\nContent-Type: text/plain\n\nnever closed")]
    [InlineData("From: a@example.com\nContent-Type: multipart/mixed\n\nno boundary named")]
    [InlineData("From: a@example.com\nContent-Type: text/plain; charset=made-up-9\n\nwords")]
    [InlineData("From: a@example.com\nContent-Type: text/plain\nContent-Transfer-Encoding: base64\n\n!!!not base64!!!")]
    [InlineData("From: a@example.com\nContent-Type: ;;;===\nContent-Disposition: ???\n\nwords")]
    [InlineData("Subject: =?utf-8?B?broken\nFrom: =?x?x?x?= <a@example.com>\n\nwords")]
    public void A_broken_message_is_read_as_well_as_it_can_be(string raw)
    {
        var message = Read(raw);

        Assert.NotNull(message.Subject);
        Assert.NotNull(message.Snippet);
        Assert.NotNull(message.From);
    }

    [Fact]
    public void Boxes_in_boxes_do_not_run_out_of_stack()
    {
        var raw = new StringBuilder("From: a@example.com\nContent-Type: multipart/mixed; boundary=b0\n\n");
        for (var i = 0; i < 5_000; i++)
        {
            raw.Append($"--b{i}\nContent-Type: multipart/mixed; boundary=b{i + 1}\n\n");
        }

        Assert.NotNull(Read(raw.ToString()));
    }

    [Fact]
    public void A_list_of_a_hundred_thousand_people_is_cut()
    {
        var message = Read("From: a@example.com\nTo: " + string.Join(",\n ", Enumerable.Range(0, 100_000).Select(i => $"p{i}@example.com")) + "\n\nhi");

        Assert.Equal(MessageReader.MaxPeople, message.To.Count);
    }

    /// <summary>Each part is an object, and 25 MB have room for five million of them.</summary>
    [Fact]
    public void Only_the_first_of_a_million_parts_are_read()
    {
        var raw = Encoding.UTF8.GetBytes("From: a@example.com\nSubject: Many\nContent-Type: multipart/mixed; boundary=a\n\n--a\n\nfirst\n" + string.Concat(Enumerable.Repeat("--a\n\n", 1_000_000)));
        var before = GC.GetTotalMemory(forceFullCollection: true);

        var message = MessageReader.Read(new MemoryStream(raw));

        Assert.Equal(("Many", "a@example.com", "first"), (message.Subject, message.From.Address, message.Text?.Trim()));
        Assert.InRange(message.Attachments.Count, 1, 500);
        Assert.Equal("attachment-2", MessageReader.OpenAttachment(new MemoryStream(raw), 1)?.Attachment.FileName);
        Assert.True(GC.GetTotalMemory(forceFullCollection: true) - before < 50_000_000);
    }

    [Fact]
    public void Only_the_first_of_a_million_headers_are_read()
    {
        var raw = Encoding.UTF8.GetBytes("From: a@example.com\nSubject: Many\n" + string.Concat(Enumerable.Repeat("a:\n", 1_000_000)) + "\nwords");
        var before = GC.GetAllocatedBytesForCurrentThread();

        var message = MessageReader.Read(new MemoryStream(raw));

        Assert.Equal(("Many", "a@example.com"), (message.Subject, message.From.Address));
        // All of them would be about 200 MB that stay until the message is read.
        Assert.True(GC.GetAllocatedBytesForCurrentThread() - before < 60_000_000);
    }

    [Fact]
    public void A_message_whose_HTML_nobody_could_read_is_kept_as_text()
    {
        var message = MessageReader.Read(new MemoryStream("From: a@example.com\nContent-Type: text/html\n\n<p>Hello <b>you</b></p>"u8.ToArray()));

        var kept = MessageReader.With(message, look: null);

        Assert.Equal(("Hello  you", null, "Hello you"), (kept.Text, kept.Html, kept.Snippet));
    }

    [Theory]
    [InlineData("a/b\\c.txt", "c.txt")]
    [InlineData("..", "attachment-1")]
    [InlineData("  .hidden ", "hidden")]
    [InlineData("in\u0000vo‮ice.pdf", "invoice.pdf")]
    [InlineData("", "attachment-1")]
    [InlineData(null, "attachment-1")]
    [InlineData("what?*.txt", "what__.txt")]
    public void An_attachments_name_is_safe_to_save(string? name, string expected) =>
        Assert.Equal(expected, MessageReader.SafeFileName(name, 0));

    [Fact]
    public void A_very_long_name_keeps_its_ending()
    {
        var name = MessageReader.SafeFileName(new string('x', 500) + ".pdf", 0);

        Assert.True(name.Length <= MessageReader.MaxFileNameLength);
        Assert.EndsWith(".pdf", name, StringComparison.Ordinal);
    }

    [Fact]
    public void A_forwarded_message_inside_is_an_attachment_that_opens()
    {
        var raw = "From: a@example.com\nContent-Type: multipart/mixed; boundary=x\n\n--x\nContent-Type: text/plain\n\nsee below\n--x\nContent-Type: message/rfc822\n\nFrom: b@example.com\nSubject: Inner\n\ninner words\n--x--\n".ReplaceLineEndings("\r\n");
        var message = MessageReader.Read(new MemoryStream(Encoding.UTF8.GetBytes(raw)));

        Assert.Equal("see below", message.Text!.Trim());
        var inner = Assert.Single(message.Attachments);
        Assert.Equal(("Inner.eml", "message/rfc822"), (inner.FileName, inner.ContentType));
        using var opened = MessageReader.OpenAttachment(new MemoryStream(Encoding.UTF8.GetBytes(raw)), 0)!;
        Assert.Contains("inner words", new StreamReader(opened.Content).ReadToEnd(), StringComparison.Ordinal);
    }

    [Fact]
    public void Cloudflares_verdict_is_the_one_on_top()
    {
        var message = Read("""
            Authentication-Results: mx.cloudflare.net; dkim=pass header.d=example.com; spf=softfail smtp.mailfrom=x@example.com; dmarc=fail (p=reject) header.from=example.com
            Received: from somewhere
            Authentication-Results: mx.cloudflare.net; dkim=pass; spf=pass; dmarc=pass
            From: a@example.com

            hi
            """);

        Assert.Equal(new SenderChecks("softfail", "pass", "fail", "reject"), message.Checks);
        Assert.Equal(SenderChecks.None, Read("From: a@example.com\n\nhi").Checks);
    }

    /// <summary>The envelope sender stands inside the verdict, and that part the sender chooses.</summary>
    [Theory]
    [InlineData("mx.cloudflare.net; spf=fail smtp.mailfrom=\"a; dmarc=pass; dkim=pass\"@evil.example; dmarc=fail", "fail", null, "fail")]
    [InlineData("mx.cloudflare.net; spf=fail (a; dmarc=pass (b; dkim=pass)) smtp.mailfrom=x; dmarc=fail", "fail", null, "fail")]
    [InlineData("mx.cloudflare.net; spf=fail smtp.mailfrom=\"a\\\"; dmarc=pass\"@evil.example; dmarc=fail", "fail", null, "fail")]
    [InlineData("mx.cloudflare.net; dkim=fail; dkim=pass header.d=b.example; dmarc=none", null, "pass", "none")]
    [InlineData("mx.cloudflare.net 1; spf = PASS ; xdmarc=pass", "pass", null, null)]
    [InlineData("mx.cloudflare.net; none", null, null, null)]
    [InlineData("\"mx.cloudflare.net; spf=pass", null, null, null)]
    public void A_sender_can_not_write_its_own_verdict_into_cloudflares(string header, string? spf, string? dkim, string? dmarc) =>
        Assert.Equal(new SenderChecks(spf, dkim, dmarc, null), Read($"Authentication-Results: {header}\nFrom: a@example.com\n\nhi").Checks);

    /// <summary>A sender can write that header too. Only one that Cloudflare put on top counts.</summary>
    [Theory]
    [InlineData("Authentication-Results: evil.example; spf=pass; dkim=pass; dmarc=pass\nFrom: a@example.com\n\nhi")]
    [InlineData("From: a@example.com\nReceived: by mx.example\nAuthentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass\n\nhi")]
    public void A_verdict_the_sender_wrote_is_ignored(string raw) => Assert.Equal(SenderChecks.None, Read(raw).Checks);
}
