using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Accounts;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Accounts;

public sealed class TwoFactorTests : IDisposable
{
    private const string Email = "second@example.com";

    private readonly MailFactory _factory = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public void Dispose() => _factory.Dispose();

    private string CodeFor(string key) =>
        Totp.Code(Totp.DecodeKey(key), _factory.Time.GetUtcNow().ToUnixTimeSeconds() / Totp.StepSeconds);

    private async Task<(HttpClient Client, string Key, RecoveryCodesDto Codes)> TurnOnAsync()
    {
        var (client, _) = await _factory.SignedInAsync(Email);
        var setup = await (await client.PostAsync("/api/v1/me/two-factor", null, Cancel)).Content.ReadFromJsonAsync<TwoFactorSetupDto>(Cancel);
        var confirmed = await client.PutAsJsonAsync("/api/v1/me/two-factor", new { code = CodeFor(setup!.Key) }, Cancel);
        Assert.Equal(HttpStatusCode.OK, confirmed.StatusCode);
        _factory.Time.Advance(TimeSpan.FromSeconds(60));
        return (client, setup.Key, (await confirmed.Content.ReadFromJsonAsync<RecoveryCodesDto>(Cancel))!);
    }

    private Task<HttpResponseMessage> SignInAsync(string? code = null, string? recoveryCode = null) => _factory.App().PostAsJsonAsync(
        "/api/v1/auth/tokens", new { email = Email, password = MailFactory.Password, client = "ios", code, recoveryCode }, Cancel);

    [Fact]
    public async Task A_code_is_asked_for_and_works_once()
    {
        var (_, key, _) = await TurnOnAsync();

        Assert.Equal("two-factor-required", await (await SignInAsync()).ProblemAsync());
        var code = CodeFor(key);
        Assert.Equal(HttpStatusCode.OK, (await SignInAsync(code)).StatusCode);
        Assert.Equal("invalid-credentials", await (await SignInAsync(code)).ProblemAsync());
    }

    [Fact]
    public async Task A_recovery_code_works_once()
    {
        var (_, _, codes) = await TurnOnAsync();

        Assert.Equal(10, codes.RecoveryCodes.Count);
        Assert.Equal(HttpStatusCode.OK, (await SignInAsync(recoveryCode: codes.RecoveryCodes[0].ToLowerInvariant())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await SignInAsync(recoveryCode: codes.RecoveryCodes[0])).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await SignInAsync(recoveryCode: codes.RecoveryCodes[1])).StatusCode);
    }

    [Fact]
    public async Task It_is_not_on_until_a_code_proves_the_app_works()
    {
        var (client, _) = await _factory.SignedInAsync(Email);
        await client.PostAsync("/api/v1/me/two-factor", null, Cancel);

        var wrong = await client.PutAsJsonAsync("/api/v1/me/two-factor", new { code = "000000" }, Cancel);

        Assert.Equal("validation-failed", await wrong.ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await SignInAsync()).StatusCode);
    }

    [Fact]
    public async Task While_it_is_on_it_can_not_be_set_up_over_the_top()
    {
        var (client, key, _) = await TurnOnAsync();

        Assert.Equal("conflict", await (await client.PostAsync("/api/v1/me/two-factor", null, Cancel)).ProblemAsync());
        Assert.Equal("conflict", await (await client.PutAsJsonAsync("/api/v1/me/two-factor", new { code = CodeFor(key) }, Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await SignInAsync(CodeFor(key))).StatusCode);
    }

    [Theory]
    [InlineData("12345")]
    [InlineData("12345a")]
    [InlineData("\u0661\u0662\u0663\u0664\u0665\u0666")]
    public async Task Anything_but_six_digits_is_not_a_code(string code)
    {
        await TurnOnAsync();

        Assert.Equal(HttpStatusCode.Unauthorized, (await SignInAsync(code)).StatusCode);
    }

    [Fact]
    public async Task Changing_it_needs_the_password_again_after_ten_minutes()
    {
        var (_, tokens) = await _factory.SignedInAsync(Email);
        _factory.Time.Advance(Sessions.StepUpWindow);
        var client = _factory.App(tokens.AccessToken);

        Assert.Equal("step-up-required", await (await client.PostAsync("/api/v1/me/two-factor", null, Cancel)).ProblemAsync());
        Assert.Equal("invalid-credentials", await (await client.PostAsJsonAsync("/api/v1/auth/step-up", new { password = "not this one" }, Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.NoContent, (await client.PostAsJsonAsync("/api/v1/auth/step-up", new { password = MailFactory.Password }, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync("/api/v1/me/two-factor", null, Cancel)).StatusCode);
    }

    [Fact]
    public async Task Turning_it_off_forgets_the_key()
    {
        var (client, key, _) = await TurnOnAsync();

        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync("/api/v1/me/two-factor", Cancel)).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await SignInAsync()).StatusCode);
        var again = await (await client.PostAsync("/api/v1/me/two-factor", null, Cancel)).Content.ReadFromJsonAsync<TwoFactorSetupDto>(Cancel);
        Assert.NotEqual(key, again!.Key);
    }

    /// <summary>AC8: neither the key nor a recovery code can be read out of the database.</summary>
    [Fact]
    public async Task The_key_and_the_codes_are_not_stored_as_they_are()
    {
        var (_, key, codes) = await TurnOnAsync();

        var stored = string.Join('\n', await _factory.WithDbAsync(db => db.UserTokens.Select(t => t.Value).ToListAsync(Cancel)));

        Assert.NotEmpty(stored);
        Assert.DoesNotContain(key, stored, StringComparison.Ordinal);
        Assert.All(codes.RecoveryCodes, code => Assert.DoesNotContain(code, stored, StringComparison.OrdinalIgnoreCase));
    }
}
