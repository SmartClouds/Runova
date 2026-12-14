using System.Net;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Hosting;

/// <summary>The web app the server hands out (E160): the admin panel and the webmail.</summary>
public sealed class WebAppTests : IAsyncLifetime
{
    private const string Page = "<!doctype html><title>Runova Mail</title>";

    private readonly string _folder = Path.Combine(Path.GetTempPath(), "runova-mail-tests", "web-" + Guid.NewGuid().ToString("N"));
    private MailFactory _factory = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync()
    {
        Directory.CreateDirectory(Path.Combine(_folder, "assets"));
        await File.WriteAllTextAsync(Path.Combine(_folder, "index.html"), Page, Cancel);
        await File.WriteAllTextAsync(Path.Combine(_folder, "assets", "app-1a2b.js"), "let a", Cancel);
        await File.WriteAllTextAsync(Path.Combine(_folder, "icon.svg"), "<svg/>", Cancel);
        _factory = new MailFactory { WebFolder = _folder };
    }

    public async ValueTask DisposeAsync()
    {
        await _factory.DisposeAsync();
        Directory.Delete(_folder, recursive: true);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/index.html")]
    [InlineData("/admin/domains")]
    [InlineData("/admin/people/1?search=a.b")]
    public async Task Every_address_of_a_screen_is_the_page(string path)
    {
        var page = await _factory.App().GetAsync(path, Cancel);

        Assert.Equal(HttpStatusCode.OK, page.StatusCode);
        Assert.Equal(Page, await page.Content.ReadAsStringAsync(Cancel));
        Assert.Equal("text/html", page.Content.Headers.ContentType?.MediaType);
        // Asked for each time, or a browser would go on with files an update took away.
        Assert.True(page.Headers.CacheControl?.NoCache);
    }

    [Theory]
    [InlineData("/")]
    [InlineData("/admin/domains")]
    public async Task The_page_lets_no_script_in_but_its_own(string path)
    {
        var page = await _factory.App().GetAsync(path, Cancel);

        var policy = Assert.Single(page.Headers.GetValues("Content-Security-Policy")).Split("; ");
        Assert.Contains("default-src 'none'", policy);
        Assert.Contains("script-src 'self'", policy);
        Assert.Contains("frame-ancestors 'none'", policy);
        // Pictures in a letter, once somebody asked for them. The frame of a letter is stricter until then.
        Assert.Contains("img-src 'self' data: blob: https:", policy);
        Assert.Contains("base-uri 'none'", policy);
        Assert.Equal("no-referrer", Assert.Single(page.Headers.GetValues("Referrer-Policy")));
        Assert.Equal("nosniff", Assert.Single(page.Headers.GetValues("X-Content-Type-Options")));
    }

    [Fact]
    public async Task A_file_with_a_hash_in_its_name_is_kept()
    {
        var script = await _factory.App().GetAsync("/assets/app-1a2b.js", Cancel);
        var icon = await _factory.App().GetAsync("/icon.svg", Cancel);

        Assert.Equal("let a", await script.Content.ReadAsStringAsync(Cancel));
        Assert.Equal("public, max-age=31536000, immutable", script.Headers.GetValues("Cache-Control").Single());
        Assert.Equal("nosniff", Assert.Single(script.Headers.GetValues("X-Content-Type-Options")));
        Assert.True(icon.Headers.CacheControl?.NoCache);
    }

    /// <summary>The page in place of a script that is gone would only be a puzzling error in the browser.</summary>
    [Theory]
    [InlineData("/assets/app-old.js")]
    [InlineData("/api/v1/nothing")]
    [InlineData("/assets/..%2f..%2fmail.db")]
    public async Task What_is_not_there_is_not_the_page(string path)
    {
        var answer = await _factory.App().GetAsync(path, Cancel);

        Assert.Equal(HttpStatusCode.NotFound, answer.StatusCode);
        Assert.DoesNotContain("<title>", await answer.Content.ReadAsStringAsync(Cancel), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Without_the_files_the_server_still_runs()
    {
        await using var factory = new MailFactory();

        Assert.Equal(HttpStatusCode.NotFound, (await factory.App().GetAsync("/", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await factory.App().GetAsync("/api/v1/health", Cancel)).StatusCode);
    }
}
