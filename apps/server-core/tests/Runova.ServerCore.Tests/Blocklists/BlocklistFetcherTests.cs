using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Runova.ServerCore.Blocklists;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>
/// T039: a list is downloaded with the validators of the last good copy (ETag and Last-Modified),
/// so a list that has not changed costs a 304 and keeps what is stored. A body over the size cap,
/// with or without a Content-Length, a slow server and an error answer each fail with a reason
/// a person can read. AbuseIPDB's key goes in its header, never in the URL.
/// </summary>
public sealed class BlocklistFetcherTests
{
    private const string Key = "abuse-key-0123456789abcdef";

    private static readonly BlocklistSource _firehol = BlocklistSources.Find("firehol-level1")!;

    private static readonly BlocklistSource _abuse = BlocklistSources.Find("abuseipdb")!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static BlocklistFetcher Fetcher(FakeListServer server, BlocklistOptions? options = null) =>
        new(new FakeHttpClients(server), options ?? BlocklistOptions.Default);

    private static HttpResponseMessage Ok(string body, Action<HttpResponseMessage>? headers = null)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "text/plain") };
        headers?.Invoke(response);
        return response;
    }

    [Fact]
    public async Task A_first_download_asks_without_validators_and_keeps_the_ones_it_gets()
    {
        var server = new FakeListServer(_ => Ok("45.148.10.81\n", r =>
        {
            r.Headers.ETag = new EntityTagHeaderValue("\"9ce1a7\"");
            r.Content.Headers.LastModified = new DateTimeOffset(2026, 12, 9, 12, 54, 15, TimeSpan.Zero);
        }));

        var result = await Fetcher(server).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        var fresh = Assert.IsType<BlocklistFetchResult.Fresh>(result);
        Assert.Equal("45.148.10.81\n", fresh.Text);
        Assert.Equal(new BlocklistCache("\"9ce1a7\"", "Wed, 09 Dec 2026 12:54:15 GMT"), fresh.Cache);
        var request = Assert.Single(server.Requests);
        Assert.Equal(_firehol.Feeds[0].Url, request.Url);
        Assert.Null(request.IfNoneMatch);
        Assert.Null(request.IfModifiedSince);
    }

    [Fact]
    public async Task A_later_download_sends_the_etag_and_the_date_and_a_304_keeps_the_list()
    {
        var server = new FakeListServer(_ => new HttpResponseMessage(HttpStatusCode.NotModified));

        var result = await Fetcher(server).FetchAsync(_firehol, _firehol.Feeds[0], new BlocklistCache("\"9ce1a7\"", "Wed, 09 Dec 2026 12:54:15 GMT"), null, Cancel);

        Assert.IsType<BlocklistFetchResult.NotModified>(result);
        var request = Assert.Single(server.Requests);
        Assert.Equal("\"9ce1a7\"", request.IfNoneMatch);
        Assert.Equal(new DateTimeOffset(2026, 12, 9, 12, 54, 15, TimeSpan.Zero), request.IfModifiedSince);
    }

    [Fact]
    public async Task Validators_a_server_sent_that_do_not_parse_are_not_sent_back()
    {
        var server = new FakeListServer(_ => Ok("45.148.10.81\n"));

        await Fetcher(server).FetchAsync(_firehol, _firehol.Feeds[0], new BlocklistCache("not quoted\r\nX-Evil: 1", "yesterday"), null, Cancel);

        var request = Assert.Single(server.Requests);
        Assert.Null(request.IfNoneMatch);
        Assert.Null(request.IfModifiedSince);
        Assert.DoesNotContain(request.Headers, header => header.StartsWith("X-Evil", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task A_body_announced_over_the_cap_fails_without_being_read()
    {
        var server = new FakeListServer(_ =>
        {
            var response = Ok("45.148.10.81\n");
            response.Content.Headers.ContentLength = BlocklistOptions.Default.MaxBytes + 1;
            return response;
        });

        var result = await Fetcher(server).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Contains("larger than", Assert.IsType<BlocklistFetchResult.Failed>(result).Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_body_with_no_length_that_runs_past_the_cap_fails()
    {
        var options = BlocklistOptions.Default with { MaxBytes = 1024 };
        var server = new FakeListServer(_ => new HttpResponseMessage(HttpStatusCode.OK) { Content = new StreamContent(new EndlessStream()) });

        var result = await Fetcher(server, options).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Contains("larger than", Assert.IsType<BlocklistFetchResult.Failed>(result).Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_body_exactly_at_the_cap_is_read()
    {
        var options = BlocklistOptions.Default with { MaxBytes = 13 };
        var server = new FakeListServer(_ => Ok("45.148.10.81\n"));

        var result = await Fetcher(server, options).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Equal("45.148.10.81\n", Assert.IsType<BlocklistFetchResult.Fresh>(result).Text);
    }

    [Fact]
    public async Task A_server_that_does_not_answer_in_time_fails()
    {
        var options = BlocklistOptions.Default with { Timeout = TimeSpan.FromMilliseconds(100) };
        var server = new FakeListServer(_ => throw new InvalidOperationException("unused")) { Delay = Timeout.InfiniteTimeSpan };

        var result = await Fetcher(server, options).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Contains("did not answer", Assert.IsType<BlocklistFetchResult.Failed>(result).Problem, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(HttpStatusCode.InternalServerError, "HTTP 500")]
    [InlineData(HttpStatusCode.NotFound, "HTTP 404")]
    [InlineData(HttpStatusCode.TooManyRequests, "too many")]
    public async Task An_error_answer_fails_with_its_status(HttpStatusCode status, string expected)
    {
        var server = new FakeListServer(_ => new HttpResponseMessage(status));

        var result = await Fetcher(server).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Contains(expected, Assert.IsType<BlocklistFetchResult.Failed>(result).Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_connection_that_fails_gives_a_reason()
    {
        var server = new FakeListServer(_ => throw new HttpRequestException("No such host is known."));

        var result = await Fetcher(server).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Contains("No such host", Assert.IsType<BlocklistFetchResult.Failed>(result).Problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task AbuseIPDBs_key_goes_in_its_header_and_never_in_the_url()
    {
        var server = new FakeListServer(_ => Ok("45.148.10.81\n"));

        await Fetcher(server).FetchAsync(_abuse, _abuse.Feeds[0], BlocklistCache.None, Key, Cancel);

        var request = Assert.Single(server.Requests);
        Assert.Contains($"Key: {Key}", request.Headers);
        Assert.DoesNotContain(Key, request.Url, StringComparison.Ordinal);
        Assert.Contains("plaintext", request.Url, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(HttpStatusCode.Unauthorized)]
    [InlineData(HttpStatusCode.Forbidden)]
    public async Task A_refused_key_says_so_without_the_key(HttpStatusCode status)
    {
        var server = new FakeListServer(_ => new HttpResponseMessage(status) { Content = new StringContent($"{{\"errors\":[{{\"detail\":\"Authentication failed for {Key}\"}}]}}") });

        var result = await Fetcher(server).FetchAsync(_abuse, _abuse.Feeds[0], BlocklistCache.None, Key, Cancel);

        var problem = Assert.IsType<BlocklistFetchResult.Failed>(result).Problem;
        Assert.Contains("key", problem, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain(Key, problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_source_that_needs_a_key_fails_without_asking_when_there_is_none()
    {
        var server = new FakeListServer(_ => Ok("45.148.10.81\n"));

        var result = await Fetcher(server).FetchAsync(_abuse, _abuse.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Contains("key", Assert.IsType<BlocklistFetchResult.Failed>(result).Problem, StringComparison.Ordinal);
        Assert.Empty(server.Requests);
    }

    [Fact]
    public async Task A_base_url_for_testing_serves_each_feed_by_its_id()
    {
        var server = new FakeListServer(_ => Ok("45.148.10.81\n"));
        var options = BlocklistOptions.Default with { BaseUrl = "http://127.0.0.1:4567/lists/" };

        await Fetcher(server, options).FetchAsync(_firehol, _firehol.Feeds[0], BlocklistCache.None, null, Cancel);

        Assert.Equal("http://127.0.0.1:4567/lists/firehol-level1", Assert.Single(server.Requests).Url);
    }

    [Fact]
    public void Every_source_downloads_over_https()
    {
        Assert.All(BlocklistSources.All.SelectMany(source => source.Feeds), feed => Assert.StartsWith("https://", feed.Url, StringComparison.Ordinal));
        Assert.Equal(["spamhaus-drop", "firehol-level1", "abuseipdb"], BlocklistSources.All.Select(source => source.Id));
        Assert.Equal(["spamhaus-drop-v4", "spamhaus-drop-v6"], BlocklistSources.Find("spamhaus-drop")!.Feeds.Select(feed => feed.Id));
    }

    /// <summary>A body that never ends, as a hostile or broken server could send.</summary>
    private sealed class EndlessStream : Stream
    {
        public override bool CanRead => true;

        public override bool CanSeek => false;

        public override bool CanWrite => false;

        public override long Length => throw new NotSupportedException();

        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }

        public override int Read(byte[] buffer, int offset, int count)
        {
            buffer.AsSpan(offset, count).Fill((byte)'9');
            return count;
        }

        public override void Flush()
        {
        }

        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

        public override void SetLength(long value) => throw new NotSupportedException();

        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
