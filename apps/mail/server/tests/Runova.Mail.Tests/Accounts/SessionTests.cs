using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Accounts;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Accounts;

/// <summary>These move the clock, so each test has a server of its own.</summary>
public sealed class SessionTests : IDisposable
{
    private readonly MailFactory _factory = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose() => _factory.Dispose();

    private Task<HttpResponseMessage> RefreshAsync(string token) =>
        _factory.App().PostAsJsonAsync("/api/v1/auth/refresh", new { refreshToken = token }, Cancel);

    private static async Task<TokensDto> TokensOf(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<TokensDto>(Cancel))!;
    }

    [Fact]
    public async Task An_access_token_runs_out_and_the_refresh_token_gets_the_next_one()
    {
        var (client, tokens) = await _factory.SignedInAsync("expiry@example.com");
        _factory.Time.Advance(SessionTokens.AccessLifetime);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);

        var next = await TokensOf(await RefreshAsync(tokens.RefreshToken));
        Assert.NotEqual(tokens.RefreshToken, next.RefreshToken);
        Assert.Equal(HttpStatusCode.OK, (await _factory.App(next.AccessToken).GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    /// <summary>AC4, the first half: both answers of a retry work, because the first may never have arrived.</summary>
    [Fact]
    public async Task A_retry_right_after_a_lost_answer_works()
    {
        var (_, tokens) = await _factory.SignedInAsync("retry@example.com");

        await TokensOf(await RefreshAsync(tokens.RefreshToken));
        _factory.Time.Advance(TimeSpan.FromSeconds(20));
        var retried = await TokensOf(await RefreshAsync(tokens.RefreshToken));

        await TokensOf(await RefreshAsync(retried.RefreshToken));
    }

    /// <summary>AC4, the second half.</summary>
    [Fact]
    public async Task An_old_refresh_token_used_later_ends_the_session_for_whoever_holds_it()
    {
        var (_, tokens) = await _factory.SignedInAsync("stolen@example.com");
        var next = await TokensOf(await RefreshAsync(tokens.RefreshToken));
        _factory.Time.Advance(TimeSpan.FromMinutes(1));

        var reused = await RefreshAsync(tokens.RefreshToken);

        Assert.Equal("unauthorized", await reused.ProblemAsync());
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(next.RefreshToken)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await _factory.App(next.AccessToken).GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Two_trades_of_one_token_at_once_leave_a_session_that_still_works()
    {
        var (_, tokens) = await _factory.SignedInAsync("twice@example.com");

        var both = await Task.WhenAll(RefreshAsync(tokens.RefreshToken), RefreshAsync(tokens.RefreshToken));

        var results = await Task.WhenAll(both.Select(TokensOf));
        Assert.All(results, result => Assert.False(string.IsNullOrEmpty(result.RefreshToken)));
        Assert.Contains(
            await Task.WhenAll(results.Select(async result => (await RefreshAsync(result.RefreshToken)).StatusCode)),
            status => status == HttpStatusCode.OK);
    }

    [Theory]
    [InlineData("")]
    [InlineData("rmr1.")]
    [InlineData("rmr1.nothex.secret")]
    [InlineData("rmr1.00000000000000000000000000000000.secret")]
    [InlineData("' OR '1'='1")]
    public async Task A_made_up_refresh_token_is_refused(string token) =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(token)).StatusCode);

    /// <summary>AC5.</summary>
    [Fact]
    public async Task A_new_password_ends_every_other_session_at_once()
    {
        var (changing, _) = await _factory.SignedInAsync("change@example.com");
        var other = _factory.App((await _factory.SignInAsync("change@example.com")).AccessToken);

        var response = await changing.PutAsJsonAsync(
            "/api/v1/me/password", new { currentPassword = MailFactory.Password, newPassword = "an entirely new phrase" }, Cancel);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await other.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await changing.GetAsync("/api/v1/me", Cancel)).StatusCode);
        await _factory.SignInAsync("change@example.com", "an entirely new phrase");
    }

    [Theory]
    [InlineData("short", "12")]
    [InlineData("password1234", "common")]
    [InlineData("my name is weakling", "name")]
    public async Task A_weak_new_password_is_refused_with_the_reason(string password, string reason)
    {
        var (client, _) = await _factory.SignedInAsync("weakling@example.com");

        var response = await client.PutAsJsonAsync("/api/v1/me/password", new { currentPassword = MailFactory.Password, newPassword = password }, Cancel);

        Assert.Equal("validation-failed", await response.ProblemAsync());
        Assert.Contains(reason, await response.Content.ReadAsStringAsync(Cancel), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Somebody_who_owes_a_new_password_can_do_nothing_else()
    {
        await _factory.AddUserAsync("owes@example.com", change: user => user.MustChangePassword = true);
        var tokens = await _factory.SignInAsync("owes@example.com");
        var client = _factory.App(tokens.AccessToken);

        Assert.True(tokens.Account.MustChangePassword);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal("password-change-required", await (await client.GetAsync("/api/v1/me/sessions", Cancel)).ProblemAsync());

        var changed = await client.PutAsJsonAsync(
            "/api/v1/me/password", new { currentPassword = MailFactory.Password, newPassword = "an entirely new phrase" }, Cancel);
        Assert.Equal(HttpStatusCode.OK, changed.StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/v1/me/sessions", Cancel)).StatusCode);
    }

    [Fact]
    public async Task Disabling_an_account_stops_it_on_the_next_request()
    {
        var (client, tokens) = await _factory.SignedInAsync("disable@example.com");

        await _factory.WithDbAsync(db => db.Users.Where(u => u.Email == "disable@example.com")
            .ExecuteUpdateAsync(set => set.SetProperty(u => u.DisabledAt, 1), Cancel));

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await RefreshAsync(tokens.RefreshToken)).StatusCode);
    }

    [Fact]
    public async Task People_see_and_end_their_own_sessions_and_nobody_elses()
    {
        var (mine, _) = await _factory.SignedInAsync("mine@example.com");
        var second = _factory.App((await _factory.SignInAsync("mine@example.com", client: "desktop")).AccessToken);
        var (theirs, _) = await _factory.SignedInAsync("theirs@example.com");
        var theirSession = Assert.Single((await theirs.GetFromJsonAsync<List<SessionDto>>("/api/v1/me/sessions", Cancel))!);

        var sessions = (await mine.GetFromJsonAsync<List<SessionDto>>("/api/v1/me/sessions", Cancel))!;
        Assert.Equal(2, sessions.Count);
        Assert.Equal("android", Assert.Single(sessions, s => s.Current).Client);

        Assert.Equal(HttpStatusCode.NotFound, (await mine.DeleteAsync($"/api/v1/me/sessions/{theirSession.Id}", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await theirs.GetAsync("/api/v1/me", Cancel)).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await mine.DeleteAsync("/api/v1/me/sessions", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await second.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await mine.GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    /// <summary>AC8: the database holds hashes, so a copy of it signs nobody in.</summary>
    [Fact]
    public async Task No_token_is_stored_as_it_is()
    {
        var (_, tokens) = await _factory.SignedInAsync("stored@example.com");

        var session = await _factory.WithDbAsync(db => db.Sessions.SingleAsync(Cancel));

        Assert.Equal(32, session.RefreshHash!.Length);
        Assert.DoesNotContain(Convert.ToHexStringLower(session.RefreshHash), tokens.RefreshToken, StringComparison.Ordinal);
    }
}
