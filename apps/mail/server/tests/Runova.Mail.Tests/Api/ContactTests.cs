using Runova.Mail.Messages;
using Runova.Mail.Tests.Sending;

namespace Runova.Mail.Tests.Api;

/// <summary>Who somebody may mean when they begin to type a name.</summary>
public sealed class ContactTests : IAsyncLifetime
{
    private SendingWorld _world = null!;

    public async ValueTask InitializeAsync() => _world = await SendingWorld.StartAsync();

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    private async Task<string[]> FindAsync(string words) =>
        [.. (await _world.Sam.GetAsync<Person[]>("/contacts?q=" + Uri.EscapeDataString(words))).Select(person => person.Address)];

    [Fact]
    public async Task People_somebody_wrote_to_come_first()
    {
        await _world.Sam.GetsAsync("a@x", from: "Kimberly Moss <kimberly@example.org>");
        await _world.Sam.GetsAsync("b@x", from: "Lee <lee@example.org>");
        await _world.SendsAsync(await _world.WritesAsync());

        Assert.Equal(["kim@example.org", "kimberly@example.org"], await FindAsync("KIM"));
        Assert.Equal(["kimberly@example.org"], await FindAsync("moss"));
        Assert.Empty(await FindAsync("nobody"));
        Assert.Equal(3, (await FindAsync(string.Empty)).Length);
    }

    [Fact]
    public async Task Senders_of_spam_and_what_was_thrown_away_are_not_suggested()
    {
        await _world.Sam.DoAsync("spam", await _world.Sam.GetsAsync("a@x", from: "win@example.org"));
        await _world.Sam.DoAsync("trash", await _world.Sam.GetsAsync("b@x", from: "old@example.org"));

        Assert.Empty(await FindAsync("example.org"));
    }

    [Theory]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("\\")]
    [InlineData("' OR '1'='1")]
    [InlineData("'; DROP TABLE Messages; --")]
    public async Task Words_are_only_ever_words(string words)
    {
        await _world.Sam.GetsAsync("a@x", from: "kim@example.org");

        Assert.Empty(await FindAsync(words));
        Assert.Equal(["kim@example.org"], await FindAsync("kim"));
    }

    [Fact]
    public async Task Nobody_sees_the_people_of_others()
    {
        await _world.Sam.GetsAsync("a@x", from: "kim@example.org");
        var lee = await MailPerson.JoinAsync(_world.Mail, "lee@example.com");

        Assert.Empty(await lee.GetAsync<Person[]>("/contacts?q=kim"));
    }

    /// <summary>A list of sent mail is about who it went to.</summary>
    [Fact]
    public async Task A_conversation_says_who_it_is_to_and_what_waits_in_it()
    {
        await _world.SendsAsync(await _world.WritesAsync());
        var sent = Assert.Single((await _world.Sam.GetAsync<Mail.Api.ThreadPageDto>($"/threads?folder={(await _world.Sam.FolderAsync("sent")).Id}")).Items);
        Assert.Equal(("kim@example.org", null), (Assert.Single(sent.To).Address, sent.SendState));

        await _world.PressSendAsync(await _world.WritesAsync(), undoSeconds: 30);
        var waiting = Assert.Single((await _world.Sam.GetAsync<Mail.Api.ThreadPageDto>($"/threads?folder={(await _world.Sam.FolderAsync("drafts")).Id}")).Items);
        Assert.Equal("scheduled", waiting.SendState);
    }

    /// <summary>Clearing the inbox must not empty Sent.</summary>
    [Fact]
    public async Task Archiving_a_conversation_leaves_sent_mail_in_sent_and_the_trash_takes_all()
    {
        var question = await _world.Sam.GetsAsync("a@x");
        var answer = await _world.SendsAsync(await _world.WritesAsync(answersId: question.Id));
        Assert.Equal(question.ThreadId, answer.ThreadId);

        await _world.Sam.DoAsync(new { action = "archive", threadIds = new[] { question.ThreadId } });
        Assert.Equal(("archive", "sent"), (await _world.FolderOfAsync(question.Id), await _world.FolderOfAsync(answer.Id)));

        await _world.Sam.DoAsync(new { action = "trash", threadIds = new[] { question.ThreadId } });
        Assert.Equal(("trash", "trash"), (await _world.FolderOfAsync(question.Id), await _world.FolderOfAsync(answer.Id)));
    }
}
