using System.Net;
using System.Net.Http.Json;
using System.Text;
using Runova.Mail.Admin;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Admin;

/// <summary>Is there a newer version of the mail server.</summary>
public sealed class UpdateTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>Where the newest version is written down.</summary>
    private sealed class Feed : HttpMessageHandler
    {
        public Func<HttpResponseMessage> Answer { get; set; } = () => Says("""{"version":"0.0.1"}""");

        public List<HttpRequestMessage> Requests { get; } = [];

        public static HttpResponseMessage Says(string json) => new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Requests.Add(request);
            return Task.FromResult(Answer());
        }
    }

    private static async Task<(MailFactory Factory, HttpClient Owner, Feed Feed)> StartAsync()
    {
        var feed = new Feed();
        var factory = new MailFactory { Updates = feed };
        return (factory, (await factory.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner)).Client, feed);
    }

    private static async Task<UpdateDto> ReadAsync(HttpClient client) => (await client.GetFromJsonAsync<UpdateDto>("/api/v1/admin/update", Cancel))!;

    private static async Task<UpdateDto> CheckAsync(HttpClient client) =>
        await AdminWorld.ReadAsync<UpdateDto>(await client.PostAsync("/api/v1/admin/update/check", null, Cancel));

    [Fact]
    public async Task A_newer_version_is_shown_with_its_notes()
    {
        var (factory, owner, feed) = await StartAsync();
        await using var _ = factory;
        Assert.Equal(new UpdateDto(MailApplication.Version, null, null, IsNewer: false, null, null, null), await ReadAsync(owner));
        feed.Answer = () => Feed.Says("""{"version":"999.0.1","notes":"Faster search."}""");

        var found = await CheckAsync(owner);

        Assert.Equal(
            new UpdateDto(MailApplication.Version, "999.0.1", "Faster search.", IsNewer: true, factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), null, null), found);
        Assert.Equal(found, await ReadAsync(owner));
    }

    /// <summary>The place it asks learns that somebody asked, and nothing else.</summary>
    [Fact]
    public async Task Asking_tells_nothing_about_the_server()
    {
        var (factory, owner, feed) = await StartAsync();
        await using var _ = factory;

        await CheckAsync(owner);

        var request = Assert.Single(feed.Requests);
        Assert.Equal((HttpMethod.Get, "https://runovahq.com/mail/latest.json"), (request.Method, request.RequestUri!.ToString()));
        Assert.Equal("User-Agent: runova-mail", string.Join(';', request.Headers.Select(h => $"{h.Key}: {string.Join(',', h.Value)}")));
    }

    [Fact]
    public async Task It_looks_once_a_day_by_itself()
    {
        var (factory, owner, feed) = await StartAsync();
        await using var _ = factory;
        Assert.Empty(feed.Requests);

        for (var i = 0; i < 200 && feed.Requests.Count == 0; i++)
        {
            factory.Time.Advance(TimeSpan.FromMinutes(1));
            await Task.Delay(20, Cancel);
        }

        Assert.Single(feed.Requests);
        factory.Time.Advance(TimeSpan.FromHours(20));
        await Task.Delay(100, Cancel);
        Assert.Single(feed.Requests);
        for (var i = 0; i < 200 && feed.Requests.Count == 1; i++)
        {
            factory.Time.Advance(TimeSpan.FromHours(1));
            await Task.Delay(20, Cancel);
        }

        Assert.True(feed.Requests.Count > 1);
        Assert.NotNull(owner);
    }

    [Theory]
    [InlineData("0.0.1", "0.0.1", false)]
    [InlineData("0.0.1", "0.0.2", true)]
    [InlineData("0.9.9", "0.10.0", true)]
    [InlineData("1.0.0", "0.10.0", false)]
    [InlineData("1.0.0-beta.2", "1.0.0", true)]
    [InlineData("1.0.1-beta.2", "1.0.0", false)]
    public void Versions_are_compared_by_their_numbers(string current, string latest, bool isNewer) =>
        Assert.Equal(isNewer, UpdateCheck.IsNewer(latest, current));

    /// <summary>It is only a notice, so nothing it gets wrong may get in the way.</summary>
    [Fact]
    public async Task An_odd_answer_is_said_and_the_last_good_one_stays()
    {
        var (factory, owner, feed) = await StartAsync();
        await using var _ = factory;
        feed.Answer = () => Feed.Says("""{"version":"999.0.1","notes":"Faster search."}""");
        await CheckAsync(owner);

        Func<HttpResponseMessage>[] odd =
        [
            () => throw new HttpRequestException("No route to host"),
            () => throw new TaskCanceledException("Too slow"),
            () => new HttpResponseMessage(HttpStatusCode.InternalServerError),
            () => new HttpResponseMessage(HttpStatusCode.Redirect) { Headers = { Location = new Uri("https://elsewhere.example/") } },
            () => Feed.Says("<html>"),
            () => Feed.Says("[]"),
            () => Feed.Says("null"),
            () => Feed.Says("""{"version":7}"""),
            () => Feed.Says("""{"version":"latest"}"""),
            () => Feed.Says("""{"version":"1.2.3; rm -rf /"}"""),
            () => Feed.Says("""{"version":"99999999999.0.0"}"""),
            () => Feed.Says($$"""{"version":"999.0.2","notes":"{{new string('x', 200_000)}}"}"""),
        ];
        foreach (var answer in odd)
        {
            feed.Answer = answer;
            var found = await CheckAsync(owner);
            Assert.Equal(("999.0.1", true), (found.Latest, found.IsNewer));
            Assert.NotNull(found.Problem);
        }

        feed.Answer = () => Feed.Says("""{"version":"999.0.2","more":{"of":"later"}}""");
        var next = await CheckAsync(owner);
        Assert.Equal(("999.0.2", null, null), (next.Latest, next.Notes, next.Problem));
    }

    [Theory]
    [InlineData("")]
    [InlineData("http://runovahq.com/mail/latest.json")]
    public async Task It_can_be_turned_off(string setting)
    {
        var feed = new Feed();
        await using var factory = new MailFactory { Updates = feed, UpdateFeed = setting };
        var (owner, _) = await factory.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner);

        Assert.Equal("not-found", await (await owner.PostAsync("/api/v1/admin/update/check", null, Cancel)).ProblemAsync());
        Assert.Null((await ReadAsync(owner)).CheckedAt);
        factory.Time.Advance(TimeSpan.FromHours(2));
        await Task.Delay(100, Cancel);

        Assert.Empty(feed.Requests);
    }
}
