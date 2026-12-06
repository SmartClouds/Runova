using System.Globalization;
using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.Core.Identity;
using Runova.Website.Data;
using Runova.Website.Data.Identity;
using Runova.Website.IntegrationTests.Infrastructure;

namespace Runova.Website.IntegrationTests.Users;

/// <summary>
/// An Admin helping someone whose verification email went missing: confirming the address for
/// them, or sending a fresh link.
/// </summary>
public sealed class AccountVerificationTests(PostgresFixture postgres) : IDisposable
{
    private const string Users = "/api/v1/users";
    private const string VerifyPage = "/account/verify-email";

    private readonly WebsiteApiFactory _factory = new(postgres.ConnectionString);

    public void Dispose() => _factory.Dispose();

    [Fact]
    public async Task An_admin_verifies_an_account_so_it_can_sign_in_and_the_emailed_link_stops_working()
    {
        var admin = await AdminClientAsync();
        var account = await RegisteredAsync();
        var token = await TestAccounts.TokenFromLatestEmailAsync(_factory.Services, account.Email!, VerifyPage);
        Assert.NotEqual(HttpStatusCode.NoContent, (await _factory.CreateApiClient().SignInAsync(account.Email!, TestAccounts.Password)).StatusCode);

        var response = await admin.SendAsync(HttpMethod.Post, $"{Users}/{account.Id}/email-verifications");

        var dto = await ApiClient.ReadJsonAsync(response, HttpStatusCode.OK);
        Assert.True(dto.GetProperty("emailConfirmed").GetBoolean());
        Assert.Equal($"\"{dto.GetProperty("version").GetString()}\"", response.Headers.ETag?.ToString());
        Assert.True((await TestAccounts.ReloadAsync(_factory.Services, account.Id)).EmailConfirmed);
        Assert.Equal(HttpStatusCode.NoContent, (await _factory.CreateApiClient().SignInAsync(account.Email!, TestAccounts.Password)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await VerifyWithLinkAsync(token)).StatusCode);
        Assert.Equal(["user.email-verify"], await AuditActionsAsync(account.Id));
    }

    [Fact]
    public async Task An_admin_sends_a_new_verification_email_whose_link_works_and_the_old_one_does_not()
    {
        var admin = await AdminClientAsync();
        var account = await RegisteredAsync();
        var first = await TestAccounts.TokenFromLatestEmailAsync(_factory.Services, account.Email!, VerifyPage);

        var response = await admin.SendAsync(HttpMethod.Post, $"{Users}/{account.Id}/verification-emails");

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        var emails = await TestAccounts.EmailsToAsync(_factory.Services, account.Email!);
        Assert.Equal(2, emails.Count(m => m.Kind == "verify-email"));
        var second = await TestAccounts.TokenFromLatestEmailAsync(_factory.Services, account.Email!, VerifyPage);
        Assert.NotEqual(first, second);
        Assert.Equal(HttpStatusCode.NotFound, (await VerifyWithLinkAsync(first)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await VerifyWithLinkAsync(second)).StatusCode);
        Assert.Equal(["user.verification-email"], await AuditActionsAsync(account.Id));
    }

    [Theory]
    [InlineData("/email-verifications")]
    [InlineData("/verification-emails")]
    public async Task An_account_whose_email_is_verified_already_answers_409_and_gets_no_email(string suffix)
    {
        var admin = await AdminClientAsync();
        var account = await TestAccounts.CreateAsync(_factory.Services);
        var path = $"{Users}/{account.Id}{suffix}";

        var response = await admin.SendAsync(HttpMethod.Post, path);

        await ProblemAssert.IsProblemAsync(response, HttpStatusCode.Conflict, ProblemAssert.Type("conflict"), path);
        Assert.Empty(await TestAccounts.EmailsToAsync(_factory.Services, account.Email!));
        Assert.Empty(await AuditActionsAsync(account.Id));
    }

    [Theory]
    [InlineData("/email-verifications")]
    [InlineData("/verification-emails")]
    public async Task Invited_staff_confirm_their_email_with_their_invitation_so_both_answer_409(string suffix)
    {
        var admin = await AdminClientAsync();
        var invited = await ApiClient.ReadJsonAsync(
            await admin.SendAsync(HttpMethod.Post, Users, new { email = TestAccounts.NewEmail(), displayName = "Invited Editor", roles = new[] { Roles.Editor } }),
            HttpStatusCode.Created);
        var id = invited.GetProperty("user").GetProperty("id").GetInt64();
        var path = $"{Users}/{id}{suffix}";

        var response = await admin.SendAsync(HttpMethod.Post, path);

        await ProblemAssert.IsProblemAsync(response, HttpStatusCode.Conflict, ProblemAssert.Type("conflict"), path);
        Assert.False((await TestAccounts.ReloadAsync(_factory.Services, id)).EmailConfirmed);
    }

    [Fact]
    public async Task A_disabled_account_gets_no_verification_email()
    {
        var admin = await AdminClientAsync();
        var account = await TestAccounts.CreateAsync(_factory.Services, emailConfirmed: false);
        await DisableAsync(account.Id);
        var path = $"{Users}/{account.Id}/verification-emails";

        var response = await admin.SendAsync(HttpMethod.Post, path);

        await ProblemAssert.IsProblemAsync(response, HttpStatusCode.Conflict, ProblemAssert.Type("conflict"), path);
        Assert.Empty(await TestAccounts.EmailsToAsync(_factory.Services, account.Email!));
    }

    private async Task<ApiClient> AdminClientAsync() =>
        await TestUsers.SignedInClientAsync(_factory, await TestUsers.CreateAsync(_factory.Services, Roles.Admin));

    /// <summary>An account that signed up through the API and has its verification email waiting.</summary>
    private async Task<AppUser> RegisteredAsync()
    {
        var email = TestAccounts.NewEmail();
        Assert.Equal(HttpStatusCode.Accepted, (await TestAccounts.RegisterAsync(_factory.CreateApiClient(), email)).StatusCode);
        return (await TestAccounts.FindAsync(_factory.Services, email))!;
    }

    private async Task<HttpResponseMessage> VerifyWithLinkAsync(string token)
    {
        var client = _factory.CreateApiClient();
        await client.RefreshAntiforgeryTokenAsync();
        return await client.SendAsync(HttpMethod.Post, "/api/v1/email-verifications", new { token });
    }

    private async Task DisableAsync(long id)
    {
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await db.Users.Where(u => u.Id == id).ExecuteUpdateAsync(s => s.SetProperty(u => u.DisabledAt, DateTimeOffset.UtcNow), TestContext.Current.CancellationToken);
    }

    private async Task<string[]> AuditActionsAsync(long id)
    {
        using var scope = _factory.Services.CreateScope();
        var target = id.ToString(CultureInfo.InvariantCulture);
        return await scope.ServiceProvider.GetRequiredService<AppDbContext>().AuditEntries.AsNoTracking()
            .Where(e => e.TargetType == "user" && e.TargetId == target)
            .OrderBy(e => e.Id)
            .Select(e => e.Action)
            .ToArrayAsync(TestContext.Current.CancellationToken);
    }
}
