using System.Net.Http.Json;
using Runova.Mail.Api;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Api;

public sealed class SearchTests : IAsyncDisposable
{
    private readonly MailWorld _world = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    private async Task<MailPerson> WithMailAsync()
    {
        var sam = await MailPerson.JoinAsync(_world);
        await sam.GetsAsync("a@x", "Summer offer", from: "Shop <news@shop.example>", text: "Beach towels and café chairs");
        await sam.GetsAsync("b@x", "Meeting notes", from: "Kim <kim@example.org>", text: "The towels are in the office. قرارداد جدید");
        await sam.GetsAsync("c@x", "Invoice 2026-12", from: "Lee <lee@example.org>", text: "Please pay");
        return sam;
    }

    [Theory]
    [InlineData("towels", "Meeting notes|Summer offer")]
    [InlineData("TOWEL", "Meeting notes|Summer offer")]
    [InlineData("towels office", "Meeting notes")]
    [InlineData("cafe", "Summer offer")]
    [InlineData("قرارداد", "Meeting notes")]
    [InlineData("from:kim", "Meeting notes")]
    [InlineData("from:kim@example.org", "Meeting notes")]
    [InlineData("from:kim beach", "")]
    [InlineData("to:sam", "Invoice 2026-12|Meeting notes|Summer offer")]
    [InlineData("subject:towels", "")]
    [InlineData("subject:offer", "Summer offer")]
    [InlineData("\"beach towels\"", "Summer offer")]
    [InlineData("\"towels beach\"", "")]
    [InlineData("subject:\"meeting notes\"", "Meeting notes")]
    [InlineData("2026-12", "Invoice 2026-12")]
    [InlineData("nothing-like-it", "")]
    [InlineData("is:unread", "Invoice 2026-12|Meeting notes|Summer offer")]
    [InlineData("is:starred", "")]
    [InlineData("has:attachment", "")]
    [InlineData("before:2026-12-13", "")]
    [InlineData("after:2026-12-13 pay", "Invoice 2026-12")]
    [InlineData("after:someday", "")]
    public async Task Words_and_operators_find_what_they_say(string query, string expected)
    {
        var sam = await WithMailAsync();

        Assert.Equal(expected, string.Join('|', await sam.SearchAsync(query)));
    }

    /// <summary>
    /// AC7. Each of these means something to the index or to SQL. Here they are text, which none of
    /// the messages has, and afterwards everything is still there.
    /// </summary>
    [Theory]
    [InlineData("'; DROP TABLE Messages; --")]
    [InlineData("' OR '1'='1")]
    [InlineData("\" OR \"zzz\"=\"zzz")]
    [InlineData("towels\" OR subject:\"pay")]
    [InlineData("zzz OR pay")]
    [InlineData("zzz NOT towels")]
    [InlineData("NEAR(towels office, 1)")]
    [InlineData("{subject body} : zzz")]
    [InlineData("body:towels")]
    [InlineData("rowid:1")]
    [InlineData("*")]
    [InlineData("to*s")]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("^towels zzz")]
    [InlineData("\"")]
    [InlineData("\"\"\"")]
    [InlineData("from:")]
    [InlineData("from:\"")]
    [InlineData("in:' OR 1=1 --")]
    [InlineData("label:%")]
    [InlineData("\0")]
    public async Task A_query_is_only_ever_text(string query)
    {
        var sam = await WithMailAsync();

        var found = await sam.SearchAsync(query);

        // A query with nothing in it to look for is no query, and shows everything.
        Assert.True(found.Length is 0 or 3, $"found {string.Join('|', found)}");
        Assert.Equal(3, (await sam.ListAsync()).Length);
    }

    [Fact]
    public async Task Spam_and_trash_are_searched_only_when_named()
    {
        var sam = await WithMailAsync();
        await sam.DoAsync("trash", await sam.GetsAsync("d@x", "Old towels"));

        Assert.DoesNotContain("Old towels", await sam.SearchAsync("subject:towels"));
        Assert.Equal(["Old towels"], await sam.SearchAsync("in:trash towels"));
        Assert.DoesNotContain("Old towels", await sam.SearchAsync("in:inbox towels"));
    }

    [Fact]
    public async Task A_label_is_searched_by_its_name()
    {
        var sam = await WithMailAsync();
        var made = await sam.Client.PostAsJsonAsync("/api/v1/mail/labels", new { name = "To do", color = "red" }, Cancel);
        var label = (await made.Content.ReadFromJsonAsync<LabelDto>(Cancel))!;
        await sam.DoAsync(new { action = "label", messageIds = new[] { (await sam.GetsAsync("e@x", "Call Lee")).Id }, labelId = label.Id });

        Assert.Equal(["Call Lee"], await sam.SearchAsync("label:\"to do\""));
        Assert.Empty(await sam.SearchAsync("label:\"to d%\""));
    }

    [Fact]
    public async Task A_search_goes_on_page_by_page()
    {
        var sam = await MailPerson.JoinAsync(_world);
        for (var i = 0; i < 5; i++)
        {
            await sam.GetsAsync($"p{i}@x", $"Page {i}", text: "findme");
        }

        var first = await sam.GetAsync<ThreadPageDto>("/threads?q=findme&limit=3");
        var second = await sam.GetAsync<ThreadPageDto>($"/threads?q=findme&limit=3&cursor={first.Next}");

        Assert.Equal(["Page 4", "Page 3", "Page 2", "Page 1", "Page 0"], first.Items.Concat(second.Items).Select(t => t.Subject));
        Assert.Null(second.Next);
    }

    /// <summary>The way in: what a sender writes goes into the index as text, and comes out of the list as it was.</summary>
    [Theory]
    [InlineData("'; DROP TABLE Messages; --")]
    [InlineData("x'); DELETE FROM MessageSearch; --")]
    [InlineData("\" OR \"1\"=\"1 ' OR '1'='1")]
    [InlineData("100% _under_ \\ back")]
    public async Task A_message_made_of_sql_is_only_a_message(string hostile)
    {
        var sam = await WithMailAsync();

        var message = await sam.GetsAsync("sql@x", hostile + " needle", text: hostile + " haystack");

        Assert.Equal(hostile + " needle", message.Subject);
        Assert.Equal([hostile + " needle"], await sam.SearchAsync("needle"));
        Assert.Equal([hostile + " needle"], await sam.SearchAsync("haystack"));
        Assert.Equal(["Meeting notes", "Summer offer"], await sam.SearchAsync("towels"));
        Assert.Equal(4, (await sam.ListAsync()).Length);
    }

    [Fact]
    public async Task A_deleted_message_is_out_of_the_index()
    {
        var sam = await MailPerson.JoinAsync(_world);
        var message = await sam.GetsAsync("a@x", text: "findme");
        await sam.DoAsync("trash", message);
        await sam.DoAsync("delete", message);

        Assert.Equal(0, await _world.Factory.WithDbAsync(async db =>
        {
            var rows = await Microsoft.EntityFrameworkCore.EntityFrameworkQueryableExtensions.ToListAsync(
                Microsoft.EntityFrameworkCore.RelationalDatabaseFacadeExtensions.SqlQuery<long>(
                    db.Database, $"SELECT rowid AS Value FROM MessageSearch WHERE MessageSearch MATCH {"findme"}"),
                Cancel);
            return rows.Count;
        }));
    }
}
