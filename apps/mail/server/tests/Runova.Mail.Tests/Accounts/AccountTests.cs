using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Accounts;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Accounts;

/// <summary>What people change about their own account, and what a client can not talk its way past.</summary>
public sealed class AccountTests : IDisposable
{
    private readonly MailFactory _factory = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose() => _factory.Dispose();

    [Theory]
    [InlineData("  Sam\u0007 Doe\r\n ", "Sam Doe")]
    [InlineData("", "name")]
    [InlineData(null, "name")]
    public async Task A_display_name_is_cleaned_and_never_empty(string? typed, string expected)
    {
        var (client, _) = await _factory.SignedInAsync("name@example.com");

        var response = await client.PatchAsJsonAsync("/api/v1/me", new { displayName = typed }, Cancel);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(expected, (await client.GetFromJsonAsync<AccountDto>("/api/v1/me", Cancel))!.DisplayName);
    }

    [Fact]
    public void A_long_display_name_is_cut() =>
        Assert.Equal(AccountEndpoints.MaxNameLength, AccountEndpoints.CleanName(new string('x', 5_000), "a@example.com").Length);

    [Fact]
    public async Task The_current_password_has_to_be_right_and_can_not_be_guessed_here_either()
    {
        var (client, _) = await _factory.SignedInAsync("guess@example.com");
        Task<HttpResponseMessage> ChangeAsync(string current) => client.PutAsJsonAsync(
            "/api/v1/me/password", new { currentPassword = current, newPassword = "an entirely new phrase" }, Cancel);

        for (var i = 0; i < SignInThrottle.PerCaller; i++)
        {
            Assert.Equal("validation-failed", await (await ChangeAsync("wrong wrong wrong")).ProblemAsync());
        }

        Assert.Equal("sign-in-blocked", await (await ChangeAsync(MailFactory.Password)).ProblemAsync());
    }

    [Fact]
    public async Task The_same_password_again_is_not_a_new_one()
    {
        var (client, _) = await _factory.SignedInAsync("same@example.com");

        var response = await client.PutAsJsonAsync(
            "/api/v1/me/password", new { currentPassword = MailFactory.Password, newPassword = MailFactory.Password }, Cancel);

        Assert.Equal("validation-failed", await response.ProblemAsync());
    }

    [Fact]
    public async Task A_password_too_long_to_hash_cheaply_is_refused()
    {
        var (client, _) = await _factory.SignedInAsync("long@example.com");

        var response = await client.PutAsJsonAsync(
            "/api/v1/me/password", new { currentPassword = MailFactory.Password, newPassword = new string('x', MailIdentity.MaxPasswordLength + 1) }, Cancel);

        Assert.Equal("validation-failed", await response.ProblemAsync());
    }

    [Fact]
    public async Task One_session_can_be_ended_by_its_id()
    {
        var (client, _) = await _factory.SignedInAsync("one@example.com");
        var second = _factory.App((await _factory.SignInAsync("one@example.com")).AccessToken);
        var sessions = (await client.GetFromJsonAsync<List<SessionDto>>("/api/v1/me/sessions", Cancel))!;

        var ended = await client.DeleteAsync($"/api/v1/me/sessions/{sessions.Single(s => !s.Current).Id}", Cancel);

        Assert.Equal(HttpStatusCode.NoContent, ended.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await second.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    [Fact]
    public async Task A_session_lives_while_it_is_used_and_ends_when_it_is_not()
    {
        await _factory.AddUserAsync("idle@example.com");
        using var browser = _factory.Browser();
        await browser.PostAsJsonAsync("/api/v1/auth/sign-in", new { email = "idle@example.com", password = MailFactory.Password }, Cancel);

        for (var i = 0; i < 3; i++)
        {
            _factory.Time.Advance(Sessions.ShortIdle - TimeSpan.FromHours(1));
            Assert.Equal(HttpStatusCode.OK, (await browser.GetAsync("/api/v1/me", Cancel)).StatusCode);
        }

        _factory.Time.Advance(Sessions.ShortIdle);
        Assert.Equal(HttpStatusCode.Unauthorized, (await browser.GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Sessions_that_ended_long_ago_are_deleted_and_live_ones_are_kept()
    {
        var (client, _) = await _factory.SignedInAsync("prune@example.com");
        await _factory.SignInAsync("prune@example.com");
        await client.DeleteAsync("/api/v1/me/sessions", Cancel);
        _factory.Time.Advance(TimeSpan.FromDays(31));

        await using var scope = _factory.Services.CreateAsyncScope();
        // The daily cleanup may have been first, since the clock just jumped a month.
        await scope.ServiceProvider.GetRequiredService<Sessions>().PruneAsync(Cancel);
        Assert.Equal(1, await _factory.WithDbAsync(db => db.Sessions.CountAsync(Cancel)));
    }

    /// <summary>A cookie and an access token are sealed for different purposes, so neither passes for the other.</summary>
    [Fact]
    public async Task A_forged_or_swapped_token_signs_nobody_in()
    {
        var (_, tokens) = await _factory.SignedInAsync("forge@example.com");
        var sessionId = await _factory.WithDbAsync(db => db.Sessions.Select(s => s.Id).SingleAsync(Cancel));
        var cookie = _factory.Services.GetRequiredService<SessionTokens>().IssueCookie(sessionId);

        foreach (var bearer in new[] { "x", "rma1.", "rma1.AAAA", "rma1." + cookie, tokens.RefreshToken, tokens.AccessToken + "A", "rma1." + new string('A', 5_000) })
        {
            Assert.Equal(HttpStatusCode.Unauthorized, (await _factory.App(bearer).GetAsync("/api/v1/me", Cancel)).StatusCode);
        }

        foreach (var value in new[] { "x", "AAAA", tokens.AccessToken["rma1.".Length..], new string('A', 5_000) })
        {
            using var client = _factory.App();
            client.DefaultRequestHeaders.Add("Cookie", $"__Host-runova-mail={value}");
            Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        }
    }

    [Fact]
    public async Task A_bad_authorization_header_is_not_rescued_by_a_good_cookie()
    {
        await _factory.AddUserAsync("mixed@example.com");
        using var browser = _factory.Browser();
        await browser.PostAsJsonAsync("/api/v1/auth/sign-in", new { email = "mixed@example.com", password = MailFactory.Password }, Cancel);

        browser.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", "rma1.nonsense");

        Assert.Equal(HttpStatusCode.Unauthorized, (await browser.GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    [Fact]
    public async Task One_caller_can_only_try_so_often_a_minute_and_others_are_not_held_up()
    {
        async Task<HttpStatusCode> TryAsync(string caller, int i)
        {
            using var client = _factory.App();
            client.DefaultRequestHeaders.Add(MailFactory.CallerHeader, caller);
            return (await client.PostAsJsonAsync("/api/v1/auth/tokens", new { email = $"nobody{i}@example.com", password = "x", client = "ios" }, Cancel)).StatusCode;
        }

        for (var i = 0; i < 30; i++)
        {
            Assert.Equal(HttpStatusCode.Unauthorized, await TryAsync("203.0.113.1", i));
        }

        Assert.Equal(HttpStatusCode.TooManyRequests, await TryAsync("203.0.113.1", 31));
        Assert.Equal(HttpStatusCode.Unauthorized, await TryAsync("203.0.113.2", 32));
    }
}

public sealed class TotpTests
{
    /// <summary>The SHA-1 vectors of RFC 6238, appendix B, cut to six digits.</summary>
    [Theory]
    [InlineData(59, "287082")]
    [InlineData(1111111109, "081804")]
    [InlineData(1111111111, "050471")]
    [InlineData(1234567890, "005924")]
    [InlineData(2000000000, "279037")]
    [InlineData(20000000000, "353130")]
    public void Codes_match_the_standard(long seconds, string expected) =>
        Assert.Equal(expected, Totp.Code("12345678901234567890"u8, seconds / Totp.StepSeconds));

    [Fact]
    public void A_key_is_read_in_any_case_with_spaces_and_padding() =>
        Assert.Equal("12345678901234567890"u8.ToArray(), Totp.DecodeKey("gezd gnbv gy3t qojq GEZDGNBVGY3TQOJQ===="));

    [Theory]
    [InlineData("")]
    [InlineData("01189")]
    public void A_key_that_is_not_base32_is_no_key(string key) => Assert.Null(Totp.DecodeKey(key));
}
