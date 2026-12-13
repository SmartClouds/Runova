using Runova.Mail.Delivery;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Delivery;

public sealed class ThreadingTests : IAsyncDisposable
{
    private readonly MailWorld _world = new();

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    /// <summary>Delivers these in order and compares which thread each is in, as small numbers.</summary>
    private async Task AssertThreadsAsync(int[] expected, params byte[][] messages)
    {
        var sam = await _world.PersonAsync("sam@example.com");
        foreach (var message in messages)
        {
            Assert.Equal(DeliveryResult.Delivered, await _world.DeliverAsync(message));
        }

        var threads = (await _world.MessagesAsync(sam.Id)).Select(m => m.ThreadId).ToList();
        var order = threads.Distinct().ToList();
        Assert.Equal(expected, threads.Select(thread => order.IndexOf(thread)));
    }

    private static string Re(params string[] ids) => "References: " + string.Join(' ', ids.Select(id => $"<{id}>"));

    [Fact]
    public Task A_reply_joins_what_it_answers() => AssertThreadsAsync(
        [0, 0, 1],
        MailWorld.Message("a@x"),
        MailWorld.Message("b@x", "Re: Hello", headers: "In-Reply-To: <a@x>"),
        MailWorld.Message("c@x", "Something else"));

    [Fact]
    public Task A_reply_to_a_message_that_never_came_joins_one_further_up() => AssertThreadsAsync(
        [0, 0],
        MailWorld.Message("a@x"),
        MailWorld.Message("c@x", "Re: Hello", headers: Re("a@x", "lost@x")));

    [Fact]
    public Task A_reply_that_comes_first_is_joined_by_what_it_answers() => AssertThreadsAsync(
        [0, 0],
        MailWorld.Message("b@x", "Re: Hello", headers: Re("a@x")),
        MailWorld.Message("a@x"));

    [Fact]
    public Task A_message_that_ties_two_threads_together_makes_them_one() => AssertThreadsAsync(
        [0, 0, 0],
        MailWorld.Message("a@x", "One"),
        MailWorld.Message("b@x", "Two"),
        MailWorld.Message("c@x", "Re: One", headers: Re("a@x", "b@x")));

    /// <summary>Some programs send replies with no ids at all.</summary>
    [Fact]
    public Task A_reply_without_ids_joins_by_subject_when_the_sender_is_in_the_thread() => AssertThreadsAsync(
        [0, 0],
        MailWorld.Message("a@x", "Lunch on Friday"),
        MailWorld.Message("b@x", "RE: lunch on  friday"));

    [Fact]
    public Task The_same_subject_is_not_enough_by_itself() => AssertThreadsAsync(
        [0, 1, 2],
        MailWorld.Message("a@x", "Invoice"),
        MailWorld.Message("b@x", "Invoice"),
        MailWorld.Message("c@x", "Re: Invoice", from: "stranger@example.net"));

    [Fact]
    public async Task An_old_thread_is_not_joined_by_subject()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        await _world.DeliverAsync(MailWorld.Message("a@x", "Lunch"));
        _world.Factory.Time.Advance(TimeSpan.FromDays(31));
        await _world.DeliverAsync(MailWorld.Message("b@x", "Re: Lunch"));

        var messages = await _world.MessagesAsync(sam.Id);
        Assert.NotEqual(messages[0].ThreadId, messages[1].ThreadId);
    }

    /// <summary>Someone who knows one id of a thread should not reach into another person's mailbox.</summary>
    [Fact]
    public async Task Threads_stay_inside_one_mailbox()
    {
        var sam = await _world.PersonAsync("sam@example.com");
        var kim = await _world.PersonAsync("kim@example.com");
        await _world.DeliverAsync(MailWorld.Message("a@x"), "sam@example.com");
        await _world.DeliverAsync(MailWorld.Message("b@x", "Re: Hello", headers: Re("a@x")), "kim@example.com");

        Assert.NotEqual((await _world.MessagesAsync(sam.Id))[0].ThreadId, (await _world.MessagesAsync(kim.Id))[0].ThreadId);
    }

    [Theory]
    [InlineData("Re: Re: Fwd: Hello  World", "hello world", true)]
    [InlineData("AW: WG: Hallo", "hallo", true)]
    [InlineData("Re[2]: Hello", "hello", true)]
    [InlineData("پاسخ: سلام", "سلام", true)]
    [InlineData("Regarding: money", "regarding: money", false)]
    [InlineData("Re:", "", true)]
    [InlineData("Hello", "hello", false)]
    public void Reply_marks_are_taken_off(string subject, string expected, bool reply) =>
        Assert.Equal((expected, reply), Threads.BaseSubject(subject));
}
