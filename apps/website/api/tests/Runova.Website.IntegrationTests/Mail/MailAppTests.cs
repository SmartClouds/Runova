using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.Api.Mail;
using Runova.Website.Data;
using Runova.Website.IntegrationTests.Infrastructure;
using static Runova.Website.IntegrationTests.Infrastructure.TestDependencies;

namespace Runova.Website.IntegrationTests.Mail;

/// <summary>The mail app's own sign-in, and how little it reaches (E159).</summary>
public sealed class MailAppTests(PostgresFixture postgres) : IAsyncLifetime
{
    private WebsiteApiFactory _factory = null!;

    public async ValueTask InitializeAsync() => _factory = new WebsiteApiFactory(await postgres.CreateDatabaseAsync());

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static object Authorization(string clientId, string redirectUri) => new
    {
        clientId,
        redirectUri,
        codeChallenge = new string('a', 43),
        codeChallengeMethod = "S256",
        state = "state-1234567890",
        deviceName = "Sam's phone",
        platform = "android",
        appVersion = "1.0.0",
        deviceId = Guid.NewGuid(),
    };

    [Fact]
    public async Task It_signs_in_as_an_app_of_its_own()
    {
        var (_, browser) = await AccountAsync(_factory);
        await TestPhones.SignInAsync(_factory, browser);
        var mail = await TestMail.PhoneAsync(_factory, browser);

        var sessions = await ApiClient.ReadJsonAsync(await browser.GetAsync("/api/v1/sessions"), HttpStatusCode.OK);

        var listed = sessions.GetProperty("items").EnumerateArray().Single(s => s.GetProperty("id").GetInt64() == mail.SessionId);
        Assert.Equal("mail", listed.GetProperty("kind").GetString());
        Assert.Equal("Runova Mail app", listed.GetProperty("deviceName").GetString());
        Assert.Contains(sessions.GetProperty("items").EnumerateArray(), s => s.GetProperty("kind").GetString() == "mobile");
    }

    [Theory]
    [InlineData("runova-mail", "com.runovahq.app:/auth/callback")]
    [InlineData("runova-mobile", "com.runovahq.mail:/auth/callback")]
    [InlineData("runova-mail", "https://evil.example/")]
    public async Task Each_app_gets_its_code_at_its_own_address_only(string clientId, string redirectUri)
    {
        var (_, browser) = await AccountAsync(_factory);

        var response = await browser.SendAsync(HttpMethod.Post, "/api/v1/device-authorizations", Authorization(clientId, redirectUri));

        await ProblemAssert.ValidationAsync(response, "redirectUri");
    }

    [Fact]
    public async Task It_reaches_the_routes_that_are_marked_for_it_and_no_other()
    {
        var (_, browser) = await AccountAsync(_factory);
        var mail = await TestMail.PhoneAsync(_factory, browser);
        var routes = _factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(e => e.RoutePattern.RawText!.StartsWith("/api/v1/", StringComparison.Ordinal))
            .SelectMany(e => e.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Select(method => (Method: method, Route: e.RoutePattern.RawText!, Open: e.Metadata.GetMetadata<MailAppRoute>() is not null)))
            .ToList();

        Assert.Equal(
            [
                "DELETE /api/v1/accounts/me/push-devices/current",
                "DELETE /api/v1/mail-subscriptions/{id:guid}",
                "DELETE /api/v1/sessions/current",
                "GET /api/v1/accounts/me/",
                "POST /api/v1/mail-subscriptions",
                "PUT /api/v1/accounts/me/push-devices/current",
            ],
            routes.Where(r => r.Open).Select(r => $"{r.Method} {r.Route}").Order(StringComparer.Ordinal));
        Assert.True(routes.Count > 100);
        foreach (var (method, route, _) in routes.Where(r => !r.Open))
        {
            var path = System.Text.RegularExpressions.Regex.Replace(route, @"\{(\w+)(:\w+)?[^}]*\}", m => m.Groups[2].Value == ":guid" ? Guid.NewGuid().ToString() : "1");
            using var request = new HttpRequestMessage(new HttpMethod(method), path);
            if (method is not "GET" and not "DELETE")
            {
                request.Content = JsonContent.Create(new { });
            }

            using var response = await mail.Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, Ct);

            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{method} {route} answered {(int)response.StatusCode}");
        }
    }

    [Fact]
    public async Task The_live_hubs_are_closed_to_it()
    {
        var (_, browser) = await AccountAsync(_factory);
        var mail = await TestMail.PhoneAsync(_factory, browser);
        var hubs = _factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Select(e => e.RoutePattern.RawText!).Where(r => r.EndsWith("/negotiate", StringComparison.Ordinal)).Distinct().ToList();

        Assert.NotEmpty(hubs);
        foreach (var hub in hubs)
        {
            using var response = await mail.Client.PostAsync($"{hub}?negotiateVersion=1", content: null, Ct);

            Assert.True(response.StatusCode == HttpStatusCode.Forbidden, $"{hub} answered {(int)response.StatusCode}");
        }
    }

    [Fact]
    public async Task It_reads_whose_account_it_is_and_signs_out()
    {
        var (user, browser) = await AccountAsync(_factory);
        var mail = await TestMail.PhoneAsync(_factory, browser);

        var me = await ApiClient.ReadJsonAsync(await mail.Client.GetAsync("/api/v1/accounts/me", Ct), HttpStatusCode.OK);
        var signedOut = await mail.Client.DeleteAsync("/api/v1/sessions/current", Ct);
        var after = await mail.Client.GetAsync("/api/v1/accounts/me", Ct);

        Assert.Equal(user.Email, me.GetProperty("email").GetString());
        Assert.Equal(HttpStatusCode.NoContent, signedOut.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, after.StatusCode);
    }

    [Fact]
    public async Task Both_apps_on_one_phone_stay_signed_in()
    {
        var (_, browser) = await AccountAsync(_factory);
        var phone = Guid.NewGuid();
        var runova = await TestPhones.SignInAsync(_factory, browser, deviceId: phone);
        var mail = await TestPhones.SignInAsync(_factory, browser, clientId: TestMail.ClientId, redirect: TestMail.Redirect, deviceId: phone);

        Assert.Equal(HttpStatusCode.OK, (await runova.Client.GetAsync("/api/v1/accounts/me", Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await mail.Client.GetAsync("/api/v1/accounts/me", Ct)).StatusCode);
    }

    [Fact]
    public async Task Runovas_own_notifications_do_not_count_it_as_a_phone()
    {
        var (_, browser) = await AccountAsync(_factory);
        var desktop = TestPhones.BearerClient(_factory, await DeviceTokenAsync(_factory, browser));
        await TestMail.PhoneAsync(_factory, browser);

        var listeners = await ApiClient.ReadJsonAsync(await desktop.GetAsync("/api/v1/accounts/me/notification-listeners", Ct), HttpStatusCode.OK);
        var forwarded = await ApiClient.ReadJsonAsync(
            await desktop.PostAsJsonAsync("/api/v1/notification-events", new { category = "agent-finished", agent = "Claude Code", project = "Shop" }, Ct), HttpStatusCode.Created);

        Assert.Equal(0, listeners.GetProperty("count").GetInt32());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, forwarded.GetProperty("notificationId").ValueKind);
    }

    [Fact]
    public async Task Its_subscriptions_end_with_its_sign_in()
    {
        var (_, browser) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, browser);
        var first = await TestMail.PhoneAsync(_factory, browser, "mail-token-1");
        var second = await TestMail.PhoneAsync(_factory, browser, "mail-token-2");
        await TestMail.SubscribeAsync(first, server);
        var kept = await TestMail.SubscribeAsync(second, server);

        await browser.SendAsync(HttpMethod.Delete, $"/api/v1/sessions/{first.SessionId}");

        using var scope = _factory.Services.CreateScope();
        var left = await scope.ServiceProvider.GetRequiredService<AppDbContext>().MailSubscriptions.Select(s => s.PublicId).ToListAsync(Ct);
        Assert.Equal([kept], left);
    }
}
