using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Runova.Mail.Accounts;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Accounts;

public sealed class SignInTests(MailFactory factory) : IClassFixture<MailFactory>
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task A_browser_gets_a_cookie_scripts_and_other_sites_can_not_use()
    {
        await factory.AddUserAsync("cookie@example.com");
        using var browser = factory.Browser();

        var response = await browser.PostAsJsonAsync("/api/v1/auth/sign-in", new { email = "Cookie@Example.com", password = MailFactory.Password }, Cancel);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var cookie = Assert.Single(response.Headers.GetValues("Set-Cookie"));
        Assert.StartsWith("__Host-runova-mail=", cookie, StringComparison.Ordinal);
        Assert.Contains("secure", cookie, StringComparison.Ordinal);
        Assert.Contains("httponly", cookie, StringComparison.Ordinal);
        Assert.Contains("samesite=strict", cookie, StringComparison.Ordinal);
        Assert.DoesNotContain("max-age", cookie, StringComparison.Ordinal);
        Assert.DoesNotContain("domain", cookie, StringComparison.Ordinal);

        var me = await browser.GetFromJsonAsync<AccountDto>("/api/v1/me", Cancel);
        Assert.Equal("cookie@example.com", me!.Email);
        Assert.Equal(MailRoles.User, me.Role);
    }

    [Fact]
    public async Task A_browser_told_to_remember_keeps_the_cookie()
    {
        await factory.AddUserAsync("remember@example.com");
        using var browser = factory.Browser();

        var response = await browser.PostAsJsonAsync(
            "/api/v1/auth/sign-in", new { email = "remember@example.com", password = MailFactory.Password, remember = true }, Cancel);

        Assert.Contains("max-age=5184000", Assert.Single(response.Headers.GetValues("Set-Cookie")), StringComparison.Ordinal);
    }

    /// <summary>AC3: the three refusals are the same answer, byte for byte, apart from the trace id.</summary>
    [Fact]
    public async Task A_wrong_password_an_unknown_address_and_a_disabled_account_look_the_same()
    {
        await factory.AddUserAsync("known@example.com");
        await factory.AddUserAsync("disabled@example.com", change: user => user.DisabledAt = 1);
        using var app = factory.App();

        var answers = new List<string>();
        foreach (var (email, password) in new[]
        {
            ("known@example.com", "not the right password"),
            ("nobody@example.com", MailFactory.Password),
            ("disabled@example.com", MailFactory.Password),
        })
        {
            var response = await app.PostAsJsonAsync("/api/v1/auth/tokens", new { email, password, client = "ios" }, Cancel);
            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
            var body = await response.Content.ReadFromJsonAsync<Dictionary<string, JsonElement>>(Cancel);
            body!.Remove("traceId");
            answers.Add(JsonSerializer.Serialize(body));
        }

        Assert.Single(answers.Distinct());
        Assert.Contains("invalid-credentials", answers[0], StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("guessed@example.com")]
    [InlineData("guessed-but-nobody@example.com")]
    public async Task Five_wrong_tries_block_the_address_for_a_while_whether_or_not_it_exists(string email)
    {
        if (email.StartsWith("guessed@", StringComparison.Ordinal))
        {
            await factory.AddUserAsync(email);
        }

        using var app = factory.App();
        for (var i = 0; i < SignInThrottle.PerCaller; i++)
        {
            var wrong = await app.PostAsJsonAsync("/api/v1/auth/tokens", new { email, password = "wrong wrong wrong", client = "ios" }, Cancel);
            Assert.Equal(HttpStatusCode.Unauthorized, wrong.StatusCode);
        }

        var blocked = await app.PostAsJsonAsync("/api/v1/auth/tokens", new { email, password = MailFactory.Password, client = "ios" }, Cancel);

        Assert.Equal((HttpStatusCode)423, blocked.StatusCode);
        Assert.Equal("sign-in-blocked", await blocked.ProblemAsync());
    }

    [Fact]
    public async Task An_unknown_client_and_an_unknown_field_are_refused()
    {
        using var app = factory.App();

        var client = await app.PostAsJsonAsync("/api/v1/auth/tokens", new { email = "a@example.com", password = "x", client = "toaster" }, Cancel);
        var field = await app.PostAsJsonAsync("/api/v1/auth/tokens", new { email = "a@example.com", passwrod = "x", client = "ios" }, Cancel);

        Assert.Equal("validation-failed", await client.ProblemAsync());
        Assert.Equal("validation-failed", await field.ProblemAsync());
    }

    [Theory]
    [InlineData("' OR '1'='1")]
    [InlineData("'; DROP TABLE Users; --")]
    [InlineData("' OR '1'='1@example.com")]
    public async Task Sql_in_the_address_signs_nobody_in(string email)
    {
        var bystander = await factory.AddUserAsync($"bystander-{Guid.NewGuid():N}@example.com");
        using var app = factory.App();

        var response = await app.PostAsJsonAsync("/api/v1/auth/tokens", new { email, password = email, client = "ios" }, Cancel);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        await factory.SignInAsync(bystander.Email!);
    }

    /// <summary>AC6: the browser attaches the cookie, but the page is somebody else's.</summary>
    [Theory]
    [InlineData("https://evil.example")]
    [InlineData("https://mail.example.com.evil.example")]
    [InlineData("null")]
    [InlineData(null)]
    public async Task A_change_from_another_site_is_refused(string? origin)
    {
        var email = $"csrf-{Guid.NewGuid():N}@example.com";
        await factory.AddUserAsync(email);
        using var browser = factory.Browser();
        await browser.PostAsJsonAsync("/api/v1/auth/sign-in", new { email, password = MailFactory.Password }, Cancel);

        browser.DefaultRequestHeaders.Remove("Origin");
        if (origin is not null)
        {
            browser.DefaultRequestHeaders.Add("Origin", origin);
        }

        var response = await browser.PostAsync("/api/v1/auth/sign-out", null, Cancel);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Equal("cross-site", await response.ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Signing_out_ends_the_session_itself_not_just_the_cookie()
    {
        var (client, _) = await factory.SignedInAsync("signout@example.com");
        using (client)
        {
            Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsync("/api/v1/auth/sign-out", null, Cancel)).StatusCode);
            var after = await client.GetAsync("/api/v1/me", Cancel);
            Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
            Assert.Equal("unauthorized", await after.ProblemAsync());
        }
    }
}
