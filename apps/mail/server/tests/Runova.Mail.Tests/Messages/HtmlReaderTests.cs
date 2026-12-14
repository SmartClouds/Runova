using System.Diagnostics;
using Microsoft.Extensions.Logging;
using Runova.Mail.Messages;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Messages;

/// <summary>
/// HTML from strangers is read in a process of its own (E168), because some of it ends the process
/// that reads it, or keeps it busy for hours, and neither can be stopped from the inside.
/// </summary>
public sealed class HtmlReaderTests : IAsyncDisposable
{
    private readonly ListLogger<HtmlReader> _log = new();
    private readonly HtmlReader _reader;

    public HtmlReaderTests() => _reader = new HtmlReader(_log, TimeProvider.System);

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static string Many(string text, int count) => string.Concat(Enumerable.Repeat(text, count));

    public async ValueTask DisposeAsync() => await _reader.DisposeAsync();

    [Fact]
    public async Task It_answers_what_the_code_itself_would()
    {
        const string letter = """<p>Grüße, سلام</p><a href="https://evil.example/x">https://bank.example</a><img src="https://a.example/1.png">""";

        Assert.Equal(HtmlWork.Look(letter), await _reader.LookAsync(letter, Cancel));
        Assert.True((await _reader.LookAsync(letter, Cancel))!.HasMisleadingLink);
        Assert.Equal(HtmlCleaner.Clean(letter, remoteImages: false), await _reader.CleanAsync(letter, remoteImages: false, Cancel));
        Assert.Equal(HtmlCleaner.Clean(letter, remoteImages: true), await _reader.CleanAsync(letter, remoteImages: true, Cancel));
        Assert.Empty(_log.Messages);
    }

    [Fact]
    public async Task It_answers_with_the_pictures_somebody_pasted()
    {
        var id = Guid.NewGuid();
        const string html = "<p>Look</p><img src=\"data:image/png;base64,iVBORw0KGgo=\">";

        var written = await _reader.WriteAsync(html, id, Cancel);

        var picture = Assert.Single(written.Pictures);
        Assert.Equal(Convert.FromBase64String("iVBORw0KGgo="), picture.Content);
        Assert.Contains("cid:" + picture.ContentId, written.Html, StringComparison.Ordinal);
        Assert.Equal("Look", written.Text);
        Assert.Contains("data:image/png", (await _reader.WriteAsync(html, null, Cancel)).Html, StringComparison.Ordinal);
    }

    /// <summary>Each is a small message that ends the process that parses it, with no way to catch that.</summary>
    public static TheoryData<string, string> Crashes => new()
    {
        { "rules in rules", "<style>" + Many("@media all{", 60_000) + "</style>deep" },
        { "brackets in a condition", "<style>@supports " + Many("(", 200_000) + "</style>deep" },
        { "sums in sums", "<p style=\"width:" + Many("calc(", 200_000) + "\">deep" },
    };

    [Theory]
    [MemberData(nameof(Crashes))]
    public async Task HTML_that_ends_its_reader_is_taken_as_text(string kind, string html)
    {
        Assert.True(await _reader.LookAsync(html, Cancel) is null, kind);
        var shown = await _reader.CleanAsync(html, remoteImages: false, Cancel);
        Assert.StartsWith("<pre>", shown.Html, StringComparison.Ordinal);
        Assert.Contains("deep", (await _reader.WriteAsync(html, null, Cancel)).Text, StringComparison.Ordinal);

        Assert.Equal("fine", (await _reader.LookAsync("<p>fine</p>", Cancel))!.Text);
        Assert.Contains(_log.Messages, line => line.Contains("HTML", StringComparison.Ordinal));
    }

    /// <summary>Left alone these take minutes to hours, most of them growing with the square of their length.</summary>
    public static TheoryData<string, string> Slow => new()
    {
        { "brackets and nothing else", Many("<", 3_000_000) + " deep" },
        { "one tag with many attributes", "<p " + string.Concat(Enumerable.Range(0, 300_000).Select(i => $"a{i} ")) + ">deep" },
        { "a long style sheet", "deep<style>" + Many("a{color:red}", 300_000) + "</style>" },
        { "text in tables", "deep<table>" + Many("<b>x", 350) + Many("x</i>", 800_000) },
    };

    [Theory]
    [MemberData(nameof(Slow))]
    public async Task HTML_that_takes_too_long_is_taken_as_text(string kind, string html)
    {
        await using var reader = new HtmlReader(_log, TimeProvider.System) { Patience = TimeSpan.FromSeconds(3) };
        Assert.NotNull(await reader.LookAsync("<p>awake</p>", Cancel));
        var started = Stopwatch.StartNew();

        Assert.True(await reader.LookAsync(html, Cancel) is null, kind);
        Assert.Contains("deep", HtmlReader.Plain(html), StringComparison.Ordinal);

        Assert.True(started.Elapsed < TimeSpan.FromSeconds(20), $"{kind} took {started.Elapsed}");
    }

    /// <summary>What a stranger sent may hold up other mail that comes in, and not the people who read theirs.</summary>
    [Fact]
    public async Task Somebody_who_reads_does_not_wait_for_mail_that_comes_in()
    {
        await using var reader = new HtmlReader(_log, TimeProvider.System) { Patience = TimeSpan.FromSeconds(20) };
        var slow = reader.LookAsync(Many("<", 3_000_000), Cancel);

        var shown = await reader.CleanAsync("<p>mine</p>", remoteImages: false, Cancel);

        Assert.Equal("<p>mine</p>", shown.Html);
        Assert.False(slow.IsCompleted);
        await reader.DisposeAsync();
        Assert.Null(await slow);
    }

    [Fact]
    public async Task Somebody_who_gives_up_waiting_leaves_a_reader_that_works()
    {
        using var left = CancellationTokenSource.CreateLinkedTokenSource(Cancel);
        var asked = _reader.LookAsync(Many("<", 3_000_000), left.Token);
        await Task.Delay(TimeSpan.FromMilliseconds(300), Cancel);
        await left.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => asked);
        Assert.Equal("next", (await _reader.LookAsync("<p>next</p>", Cancel))!.Text);
    }

    /// <summary>A program that is not there must not cost mail.</summary>
    [Fact]
    public async Task Without_its_program_everything_is_text()
    {
        await using var reader = new HtmlReader(_log, TimeProvider.System) { Program = Path.Combine(AppContext.BaseDirectory, "nothing-here") };

        Assert.Null(await reader.LookAsync("<p>a &amp; b</p>", Cancel));
        Assert.Equal("<pre>a &amp; b</pre>", (await reader.CleanAsync("<p>a &amp; b</p>", remoteImages: false, Cancel)).Html);
    }

    /// <summary>Whoever took it over would find no key and no password there.</summary>
    [Fact]
    public void It_gets_nothing_of_the_servers_settings()
    {
        Environment.SetEnvironmentVariable("Mail__Garage__SecretKey", "a-secret");

        var start = HtmlReader.StartInfo(null);

        Assert.DoesNotContain(start.Environment.Values, value => value?.Contains("a-secret", StringComparison.Ordinal) == true);
        Assert.DoesNotContain(start.Environment.Keys, name => name.StartsWith("Mail", StringComparison.OrdinalIgnoreCase));
        Assert.True(start.Environment.ContainsKey("DOTNET_GCHeapHardLimit"));
    }

    [Fact]
    public async Task One_that_nobody_needs_ends()
    {
        var time = new Microsoft.Extensions.Time.Testing.FakeTimeProvider();
        await using var reader = new HtmlReader(_log, time);
        await reader.LookAsync("<p>once</p>", Cancel);
        Assert.Equal(1, reader.Running);

        time.Advance(TimeSpan.FromMinutes(11));

        Assert.Equal(0, reader.Running);
        Assert.Equal("again", (await reader.LookAsync("<p>again</p>", Cancel))!.Text);
    }
}
