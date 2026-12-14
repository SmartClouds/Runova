using Runova.Mail.Messages;
using Runova.Mail.Spam;

namespace Runova.Mail.Tests.Spam;

public sealed class SpamFilterTests
{
    private static readonly SenderChecks _good = new("pass", "pass", "pass", "reject");

    private static ReadMessage Message(string from = "kim@example.com", string? name = null, string subject = "Lunch", string text = "See you at noon.", SenderChecks? checks = null, string? html = null, params string[] files) => new()
    {
        From = new Person(name, from),
        Subject = subject,
        Text = text,
        Html = html,
        HasMisleadingLink = html is not null && HtmlWork.Look(html).HasMisleadingLink,
        Checks = checks ?? _good,
        Attachments = [.. files.Select((file, i) => new ReadAttachment(i, file, "application/octet-stream", 10, null, false))],
    };

    private static SpamVerdict Judge(ReadMessage message, WordCounts? words = null, SenderList list = SenderList.None) =>
        SpamFilter.Judge(message, words ?? WordCounts.Empty, list);

    [Fact]
    public void Ordinary_mail_is_not_spam()
    {
        var verdict = Judge(Message());

        Assert.False(verdict.IsSpam);
        Assert.Equal(0, verdict.Score);
        Assert.Empty(verdict.Reasons);
    }

    /// <summary>The owner of the domain said to throw it away, so no other sign can save it.</summary>
    [Fact]
    public void A_forged_sender_whose_domain_says_reject_is_always_spam()
    {
        var forged = Message(checks: new SenderChecks("fail", "fail", "fail", "reject"));

        Assert.True(Judge(forged).IsSpam);
        Assert.Contains(SpamReasons.ForgedSender, Judge(forged).Reasons);
        // An allow list names a sender, and this one only says they are that sender.
        Assert.True(Judge(forged, list: SenderList.Allowed).IsSpam);
    }

    /// <summary>A forger with a server of their own passes SPF and DKIM for their own domain, and fails only DMARC.</summary>
    [Theory]
    [InlineData(SenderList.None)]
    [InlineData(SenderList.Allowed)]
    internal void A_forger_with_good_papers_of_their_own_is_still_a_forger(SenderList list) =>
        Assert.True(Judge(Message(checks: new SenderChecks("pass", "pass", "fail", "reject")), list: list).IsSpam);

    [Fact]
    public void Failing_one_check_alone_is_not_enough()
    {
        // Mailing lists and forwarders break SPF all day long.
        Assert.False(Judge(Message(checks: new SenderChecks("fail", "pass", "pass", null))).IsSpam);
        Assert.False(Judge(Message(checks: new SenderChecks("softfail", null, "none", null))).IsSpam);
        Assert.False(Judge(Message(checks: SenderChecks.None)).IsSpam);
    }

    [Fact]
    public void Failing_everything_is()
    {
        var verdict = Judge(Message(checks: new SenderChecks("fail", "fail", "fail", "quarantine")));

        Assert.True(verdict.IsSpam);
        Assert.Contains(SpamReasons.FailedChecks, verdict.Reasons);
    }

    [Theory]
    [InlineData(SenderList.Blocked, true)]
    [InlineData(SenderList.Allowed, false)]
    internal void A_persons_own_list_decides(SenderList list, bool spam)
    {
        var message = list == SenderList.Blocked ? Message() : Message(checks: new SenderChecks("fail", "fail", "none", null), files: "invoice.exe");

        Assert.Equal(spam, Judge(message, list: list).IsSpam);
    }

    [Theory]
    [InlineData("support@bank.example", "x@evil.example", true)]
    [InlineData("support@bank.example", "support@bank.example", false)]
    [InlineData("Kim at work", "x@evil.example", false)]
    public void A_name_that_claims_another_address_counts(string name, string from, bool counted) =>
        Assert.Equal(counted, Judge(Message(from: from, name: name)).Reasons.Contains(SpamReasons.MisleadingName));

    [Theory]
    [InlineData("<a href=\"https://evil.example/x\">https://bank.example/login</a>", true)]
    [InlineData("<a href=\"https://evil.example/x\">www.bank.example</a>", true)]
    [InlineData("<a href=\"https://track.bank.example/x\">bank.example</a>", false)]
    [InlineData("<a href=\"https://news.example/x\">Read more</a>", false)]
    [InlineData("<a href=\"https://news.example/x\">Version 2.5 is out</a>", false)]
    public void A_link_that_says_one_place_and_goes_to_another_counts(string html, bool counted) =>
        Assert.Equal(counted, Judge(Message(html: html)).Reasons.Contains(SpamReasons.MisleadingLink));

    [Theory]
    [InlineData("photo.jpg", false)]
    [InlineData("report.pdf", false)]
    [InlineData("invoice.pdf.exe", true)]
    [InlineData("Invoice.JS", true)]
    [InlineData("scan.iso", true)]
    public void A_file_that_runs_counts(string file, bool counted) =>
        Assert.Equal(counted, Judge(Message(files: file)).Reasons.Contains(SpamReasons.DangerousFile));

    private static WordCounts Trained(params string[] words)
    {
        var spam = SpamWords.Of(Message(subject: "Cheap pills", text: "Cheap pills winner lottery casino bonus"));
        var ham = SpamWords.Of(Message(subject: "Lunch", text: "See you at noon about the project meeting"));
        var asked = SpamWords.Of(Message(subject: string.Empty, text: string.Join(' ', words)));
        return new WordCounts(30, 30, asked.ToDictionary(w => w, w => (spam.Contains(w) ? 25 : 0, ham.Contains(w) ? 25 : 0)));
    }

    [Fact]
    public void Words_the_person_marked_before_make_it_spam_or_save_it()
    {
        var pills = Message(subject: string.Empty, text: "cheap pills casino bonus winner", checks: SenderChecks.None);
        var verdict = Judge(pills, Trained("cheap", "pills", "casino", "bonus", "winner"));
        Assert.True(verdict.IsSpam);
        Assert.Contains(SpamReasons.Words, verdict.Reasons);

        var late = Message(subject: string.Empty, text: "project meeting lunch noon", checks: new SenderChecks("fail", "fail", "none", null), files: "x.js");
        Assert.True(Judge(late).IsSpam);
        Assert.False(Judge(late, Trained("project", "meeting", "lunch", "noon")).IsSpam);
    }

    /// <summary>After one marked message every word in it would look like spam.</summary>
    [Fact]
    public void Words_say_nothing_until_enough_was_marked()
    {
        var pills = Message(text: "cheap pills casino bonus winner");
        var few = Trained("cheap", "pills", "casino", "bonus", "winner") with { Spam = SpamFilter.MinTrained - 1 };

        Assert.False(Judge(pills, few).IsSpam);
    }

    [Fact]
    public void Words_are_the_same_in_any_case_and_script_and_bounded()
    {
        var upper = SpamWords.Of(Message(subject: "CASINO سلام", text: string.Empty));
        Assert.Equal(upper, SpamWords.Of(Message(subject: "casino سلام", text: string.Empty)));
        Assert.Equal(2, upper.Count);

        // Single letters and endless runs carry nothing.
        Assert.Empty(SpamWords.Of(Message(subject: string.Empty, text: "a b c " + new string('x', 500))));
        Assert.Equal(SpamWords.MaxWords, SpamWords.Of(Message(text: string.Join(' ', Enumerable.Range(0, 50_000).Select(i => $"word{i}")))).Count);
    }
}
