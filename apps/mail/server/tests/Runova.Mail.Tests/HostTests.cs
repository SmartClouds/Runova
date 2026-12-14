using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Accounts;
using Runova.Mail.Audit;
using Runova.Mail.Cli;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests;

public sealed class HostTests(MailFactory factory) : IClassFixture<MailFactory>
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private List<RouteEndpoint> Routes() =>
        [.. factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()];

    /// <summary>AC7: the fallback policy would catch it, but a route nobody decided about should not ship.</summary>
    [Fact]
    public void Every_route_names_its_policy()
    {
        var undecided = Routes()
            .Where(route => route.Metadata.GetMetadata<IAllowAnonymous>() is null
                && !route.Metadata.GetOrderedMetadata<IAuthorizeData>().Any(data => !string.IsNullOrEmpty(data.Policy)))
            .Select(route => route.RoutePattern.RawText);

        Assert.Empty(undecided);
    }

    [Fact]
    public void Only_these_routes_are_open_to_anybody()
    {
        var open = Routes()
            .Where(route => route.Metadata.GetMetadata<IAllowAnonymous>() is not null)
            .Select(route => route.RoutePattern.RawText!)
            .Order(StringComparer.Ordinal);

        Assert.Equal(
            ["/api/v1/auth/refresh", "/api/v1/auth/sign-in", "/api/v1/auth/tokens", "/api/v1/health", "/api/v1/setup", "/api/v1/setup/backups", "/api/v1/setup/restore", "/api/v1/setup/restore", "/api/{**path}", "/hooks/{id:guid}", "/ingest", "/ingest/check", "/openapi/{documentName}.json", "{**path}"],
            open);
    }

    /// <summary>
    /// The clients are written against this file. Run with UPDATE_SNAPSHOTS=1 to accept a change,
    /// and read the difference before committing it.
    /// </summary>
    [Fact]
    public async Task The_api_document_matches_its_snapshot()
    {
        var document = JsonNode.Parse(await factory.App().GetStringAsync("/openapi/v1.json", Cancel))!;
        var actual = document.ToJsonString(new JsonSerializerOptions { WriteIndented = true, NewLine = "\n" }) + "\n";

        if (Environment.GetEnvironmentVariable("UPDATE_SNAPSHOTS") == "1")
        {
            await File.WriteAllTextAsync(Path.Combine(ProjectDirectory(), "Snapshots", "openapi-v1.json"), actual, Cancel);
            return;
        }

        var expected = await File.ReadAllTextAsync(Path.Combine(AppContext.BaseDirectory, "Snapshots", "openapi-v1.json"), Cancel);
        Assert.Equal(expected.ReplaceLineEndings("\n"), actual);
    }

    [Fact]
    public async Task Errors_have_one_shape_even_for_a_browser_asking_for_a_page()
    {
        using var client = factory.App();
        client.DefaultRequestHeaders.Accept.ParseAdd("text/html");

        Assert.Equal("not-found", await (await client.GetAsync("/api/v1/nothing-here", Cancel)).ProblemAsync());
        Assert.Equal("unauthorized", await (await client.GetAsync("/api/v1/me", Cancel)).ProblemAsync());
    }

    [Fact]
    public async Task Only_admins_read_the_audit_trail()
    {
        var (person, _) = await factory.SignedInAsync("person@example.com");
        var (domainAdmin, _) = await factory.SignedInAsync("domains@example.com", MailRoles.DomainAdmin);
        var (admin, _) = await factory.SignedInAsync("admin@example.com", MailRoles.Admin);

        Assert.Equal("forbidden", await (await person.GetAsync("/api/v1/audit", Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.Forbidden, (await domainAdmin.GetAsync("/api/v1/audit", Cancel)).StatusCode);
        var page = await admin.GetFromJsonAsync<AuditPageDto>("/api/v1/audit?limit=1", Cancel);
        var newest = Assert.Single(page!.Items);
        Assert.Equal("auth.signIn", newest.Action);
        Assert.Equal("admin@example.com", newest.Actor);
        var older = await admin.GetFromJsonAsync<AuditPageDto>($"/api/v1/audit?limit=100&before={page.Next}", Cancel);
        Assert.All(older!.Items, item => Assert.True(item.Id < newest.Id));
    }

    [Theory]
    [InlineData("10.0.0.9", "203.0.113.7", "10.0.0.9")]
    [InlineData("127.0.0.1", "203.0.113.7", "203.0.113.7")]
    [InlineData("127.0.0.1", "not an address", "127.0.0.1")]
    [InlineData("::ffff:127.0.0.1", "203.0.113.7", "203.0.113.7")]
    [InlineData("::ffff:10.0.0.9", "203.0.113.7", "10.0.0.9")]
    [InlineData("::1", "2001:db8:1:2:3:4:5:6", "20010db800010002::/64")]
    public async Task The_caller_header_is_believed_from_this_machine_only(string connection, string header, string expected)
    {
        string? caller = null;
        var app = new ApplicationBuilder(new ServiceCollection().BuildServiceProvider());
        app.UseCallerAddress();
        app.Run(http =>
        {
            caller = http.Caller();
            return Task.CompletedTask;
        });
        var context = new DefaultHttpContext();
        context.Connection.RemoteIpAddress = IPAddress.Parse(connection);
        context.Request.Headers["CF-Connecting-IP"] = header;

        await app.Build()(context);

        Assert.Equal(expected, caller);
    }

    [Fact]
    public async Task The_audit_chain_verifies_and_shows_where_it_was_changed()
    {
        using var own = new MailFactory();
        var audit = own.Services.GetRequiredService<AuditLog>();
        for (var i = 0; i < 4; i++)
        {
            await audit.AppendAsync(new AuditEntry("test", AuditResults.Success, Parameters: new Dictionary<string, string?> { ["password"] = "hunter2hunter2", ["n"] = $"{i}" }), Cancel);
        }

        Assert.Equal(new AuditVerification(true, 4, null), await audit.VerifyAsync(Cancel));
        Assert.DoesNotContain(
            await own.WithDbAsync(db => db.AuditEvents.Select(e => e.Parameters).ToListAsync(Cancel)),
            parameters => parameters!.Contains("hunter2", StringComparison.Ordinal));

        await own.WithDbAsync(db => db.AuditEvents.Where(e => e.Id == 3).ExecuteUpdateAsync(set => set.SetProperty(e => e.Result, "denied"), Cancel));
        Assert.Equal(new AuditVerification(false, 2, 3), await audit.VerifyAsync(Cancel));
    }

    [Fact]
    public async Task Old_audit_events_are_pruned_and_the_rest_still_verify()
    {
        using var own = new MailFactory();
        var audit = own.Services.GetRequiredService<AuditLog>();
        await audit.AppendAsync(new AuditEntry("old", AuditResults.Success), Cancel);
        own.Time.Advance(AuditLog.Keep + TimeSpan.FromDays(1));
        await audit.AppendAsync(new AuditEntry("new", AuditResults.Success), Cancel);

        await audit.PruneAsync(Cancel);
        await audit.AppendAsync(new AuditEntry("newer", AuditResults.Success), Cancel);

        Assert.Equal(new AuditVerification(true, 2, null), await audit.VerifyAsync(Cancel));
    }

    [Fact]
    public async Task The_console_resets_a_password_and_ends_every_session()
    {
        var (client, _) = await factory.SignedInAsync("locked-out@example.com", MailRoles.Owner);
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Mail:DataDirectory"] = factory.DataDirectory }).Build();
        using var errors = new StringWriter();

        Assert.Equal(1, await MailCommands.ResetPasswordAsync(configuration, "locked-out@example.com", new StringReader("short\n"), TextWriter.Null, errors, Cancel));
        Assert.Equal(1, await MailCommands.ResetPasswordAsync(configuration, "nobody@example.com", new StringReader("a fine new phrase\n"), TextWriter.Null, errors, Cancel));
        Assert.Equal(0, await MailCommands.ResetPasswordAsync(configuration, "locked-out@example.com", new StringReader("a fine new phrase\n"), TextWriter.Null, errors, Cancel));

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        await factory.SignInAsync("locked-out@example.com", "a fine new phrase");
    }

    /// <summary>Somebody who got in may be changing things in the account right then.</summary>
    [Fact]
    public async Task The_console_resets_a_password_whatever_changes_while_it_is_typed()
    {
        await factory.SignedInAsync("in-the-middle@example.com", MailRoles.Owner);
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["Mail:DataDirectory"] = factory.DataDirectory }).Build();
        using var typing = new SlowTyping("a fine new phrase", () => factory.WithDbAsync(async db =>
        {
            var user = await db.Users.SingleAsync(u => u.Email == "in-the-middle@example.com", Cancel);
            (user.DisplayName, user.ConcurrencyStamp) = ("Somebody else", Guid.NewGuid().ToString());
            return await db.SaveChangesAsync(Cancel);
        }));

        Assert.Equal(0, await MailCommands.ResetPasswordAsync(configuration, "in-the-middle@example.com", typing, TextWriter.Null, TextWriter.Null, Cancel));

        await factory.SignInAsync("in-the-middle@example.com", "a fine new phrase");
    }

    private sealed class SlowTyping(string line, Func<Task> meanwhile) : StringReader(line)
    {
        public override async ValueTask<string?> ReadLineAsync(CancellationToken cancellationToken)
        {
            await meanwhile();
            return await base.ReadLineAsync(cancellationToken);
        }
    }

    [Fact]
    public void The_account_mapper_copies_what_people_see_and_no_secret()
    {
        var user = AccountMapper.NewUser("map@example.com", "Map", MailRoles.Admin, 5);
        user.PasswordHash = "hash-secret";
        user.SecurityStamp = "stamp-secret";
        user.TwoFactorEnabled = true;

        var dto = AccountMapper.ToDto(user);

        Assert.Equal(new AccountDto(user.Id, "map@example.com", "Map", MailRoles.Admin, false, true, 5), dto);
        Assert.DoesNotContain("secret", JsonSerializer.Serialize(dto), StringComparison.Ordinal);
    }

    [Fact]
    public void The_session_mapper_leaves_the_refresh_hashes_out()
    {
        var session = new UserSession { Client = "ios", Name = "Phone", CreatedAt = 1, LastSeenAt = 2, RefreshHash = [1], PreviousRefreshHash = [2] };

        Assert.Equal(new SessionDto(session.Id, "ios", "Phone", 1, 2, true), AccountMapper.ToDto(session, current: true));
    }

    [Fact]
    public void The_audit_mapper_fills_both_ways()
    {
        var actor = Guid.NewGuid();
        var stored = AuditMapper.ToEvent(new AuditEntry("a", "success", actor, "t"), 7, 8, "{}", "prev");

        Assert.Equal((7, 8, actor, "a", "t", "{}", "success", "prev", ""), (stored.Id, stored.At, stored.ActorId!.Value, stored.Action, stored.Target, stored.Parameters, stored.Result, stored.PrevHash, stored.Hash));
        Assert.Equal(new AuditEventDto(7, 8, "x@example.com", "a", "t", "{}", "success"), AuditMapper.ToDto(stored, "x@example.com"));
    }

    [Theory]
    [InlineData("Sam@Example.com", "sam@example.com")]
    [InlineData(" a.b+c@xn--bcher-kva.example. ", "a.b+c@xn--bcher-kva.example")]
    [InlineData("a@b", null)]
    [InlineData("a..b@example.com", null)]
    [InlineData("a b@example.com", null)]
    [InlineData("a@example.com\n", "a@example.com")]
    [InlineData("a\r\nBcc: x@example.com", null)]
    [InlineData("a@-example.com", null)]
    [InlineData("@example.com", null)]
    [InlineData(null, null)]
    public void Addresses_are_checked_and_put_in_one_form(string? text, string? expected) =>
        Assert.Equal(expected, EmailAddress.Parse(text)?.ToString());

    [Theory]
    [InlineData("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0", "Edge on Windows")]
    [InlineData("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/19.0 Safari/605.1.15", "Safari on macOS")]
    [InlineData("", "Browser")]
    public void A_browser_gets_a_readable_name(string userAgent, string expected) =>
        Assert.Equal(expected, AccountEndpoints.BrowserName(userAgent));

    private static string ProjectDirectory()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "Runova.Mail.Tests.csproj")))
        {
            directory = directory.Parent;
        }

        return directory?.FullName ?? throw new DirectoryNotFoundException("The test project folder was not found.");
    }
}

public sealed class SignInThrottleTests
{
    private readonly Microsoft.Extensions.Time.Testing.FakeTimeProvider _time = new();

    [Fact]
    public void A_caller_is_blocked_for_the_window_and_others_are_not()
    {
        var throttle = new SignInThrottle(_time);
        for (var i = 0; i < SignInThrottle.PerCaller; i++)
        {
            Assert.Null(throttle.BlockedUntil("a@x.example", "1"));
            throttle.Failed("a@x.example", "1");
        }

        Assert.Equal(_time.GetUtcNow() + SignInThrottle.CallerWindow, throttle.BlockedUntil("a@x.example", "1"));
        Assert.Null(throttle.BlockedUntil("a@x.example", "2"));
        Assert.Null(throttle.BlockedUntil("b@x.example", "1"));

        _time.Advance(SignInThrottle.CallerWindow);
        Assert.Null(throttle.BlockedUntil("a@x.example", "1"));
    }

    [Fact]
    public void A_guesser_who_spreads_out_still_hits_the_addresss_own_limit()
    {
        var throttle = new SignInThrottle(_time);
        for (var i = 0; i < SignInThrottle.PerAddress; i++)
        {
            throttle.Failed("a@x.example", $"{i}");
        }

        Assert.NotNull(throttle.BlockedUntil("a@x.example", "new"));
    }

    [Fact]
    public void Old_tries_are_forgotten_so_a_flood_of_addresses_does_not_fill_the_memory()
    {
        var throttle = new SignInThrottle(_time);
        for (var i = 0; i < SignInThrottle.MaxEntries; i++)
        {
            throttle.Failed($"{i}@x.example", "1");
        }

        _time.Advance(SignInThrottle.AddressWindow);
        throttle.Failed("last@x.example", "1");

        Assert.Equal(2, throttle.Count);
    }

    [Fact]
    public void A_flood_within_one_window_is_bounded_and_keeps_the_newest_counts()
    {
        var throttle = new SignInThrottle(_time);
        for (var i = 0; i < SignInThrottle.MaxEntries; i++)
        {
            throttle.Failed($"{i}@x.example", "1");
            _time.Advance(TimeSpan.FromMilliseconds(1));
        }

        for (var i = 0; i < SignInThrottle.PerCaller; i++)
        {
            throttle.Failed("victim@x.example", "1");
        }

        Assert.InRange(throttle.Count, 1, SignInThrottle.MaxEntries);
        Assert.NotNull(throttle.BlockedUntil("victim@x.example", "1"));
    }

    [Fact]
    public void The_right_password_clears_the_callers_tries()
    {
        var throttle = new SignInThrottle(_time);
        for (var i = 0; i < SignInThrottle.PerCaller; i++)
        {
            throttle.Failed("a@x.example", "1");
        }

        throttle.Succeeded("a@x.example", "1");

        Assert.Null(throttle.BlockedUntil("a@x.example", "1"));
    }
}
