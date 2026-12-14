using System.Net;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Time.Testing;
using Runova.Website.Data;
using Runova.Website.Data.Mail;
using Runova.Website.IntegrationTests.Infrastructure;
using static Runova.Website.IntegrationTests.Infrastructure.TestDependencies;

namespace Runova.Website.IntegrationTests.Mail;

/// <summary>An owner's mail servers: the key, the secret it buys, and what each of them reaches (E159).</summary>
public sealed class MailServersTests(PostgresFixture postgres) : IAsyncLifetime
{
    private readonly FakeTimeProvider _time = new(DateTimeOffset.UtcNow);
    private WebsiteApiFactory _factory = null!;

    public async ValueTask InitializeAsync() => _factory = new WebsiteApiFactory(await postgres.CreateDatabaseAsync(), time: _time);

    public ValueTask DisposeAsync()
    {
        _factory.Dispose();
        return ValueTask.CompletedTask;
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private async Task<T> ReadAsync<T>(Func<AppDbContext, Task<T>> read)
    {
        using var scope = _factory.Services.CreateScope();
        return await read(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    private static async Task<System.Text.Json.JsonElement> ListAsync(ApiClient owner) =>
        await ApiClient.ReadJsonAsync(await owner.GetAsync("/api/v1/mail-servers"), HttpStatusCode.OK);

    [Fact]
    public async Task A_key_is_shown_once_and_only_hashes_are_kept()
    {
        var (_, owner) = await AccountAsync(_factory);

        var (row, key) = await TestMail.AddAsync(owner, "  Home  ");
        var traded = await ApiClient.ReadJsonAsync(await TestMail.TradeAsync(_factory, key), HttpStatusCode.Created);
        var list = await ListAsync(owner);

        var secret = traded.GetProperty("secret").GetString()!;
        Assert.Matches("^rmk1\\.[A-Za-z0-9_-]{43}$", key);
        Assert.Matches("^rms1\\.[0-9a-f]{32}\\.[A-Za-z0-9_-]{43}$", secret);
        Assert.Equal("Home", row.GetProperty("name").GetString());
        Assert.False(row.GetProperty("registered").GetBoolean());
        Assert.Equal(_time.GetUtcNow().AddDays(1), row.GetProperty("keyExpiresAt").GetDateTimeOffset(), TimeSpan.FromMilliseconds(1));
        var listed = Assert.Single(list.GetProperty("items").EnumerateArray());
        Assert.True(listed.GetProperty("registered").GetBoolean());
        Assert.Equal(System.Text.Json.JsonValueKind.Null, listed.GetProperty("keyExpiresAt").ValueKind);
        Assert.Equal(traded.GetProperty("serverId").GetGuid(), listed.GetProperty("serverId").GetGuid());
        Assert.Equal(5, list.GetProperty("limit").GetInt32());
        Assert.DoesNotContain(key, list.GetRawText(), StringComparison.Ordinal);
        Assert.DoesNotContain(secret, list.GetRawText(), StringComparison.Ordinal);
        var stored = await ReadAsync(db => db.MailServers.SingleAsync(Ct));
        Assert.Null(stored.KeyHash);
        Assert.Equal(32, stored.SecretHash!.Length);
        Assert.DoesNotContain(secret, Encoding.Latin1.GetString(stored.SecretHash), StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_key_works_once_and_for_a_day()
    {
        var (_, owner) = await AccountAsync(_factory);
        var (_, used) = await TestMail.AddAsync(owner);
        var (_, old) = await TestMail.AddAsync(owner);
        Assert.Equal(HttpStatusCode.Created, (await TestMail.TradeAsync(_factory, $" {used}\n")).StatusCode);

        var again = await TestMail.TradeAsync(_factory, used);
        _time.Advance(TimeSpan.FromDays(1));
        var late = await TestMail.TradeAsync(_factory, old);

        await ProblemAssert.IsAsync(again, HttpStatusCode.Unauthorized, "unauthorized");
        await ProblemAssert.IsAsync(late, HttpStatusCode.Unauthorized, "unauthorized");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("rmk1.")]
    [InlineData("' OR '1'='1")]
    [InlineData("rmk1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")]
    public async Task A_key_nobody_made_buys_nothing(string? key)
    {
        var (_, owner) = await AccountAsync(_factory);
        await TestMail.AddAsync(owner);

        var response = await TestMail.TradeAsync(_factory, key);

        await ProblemAssert.IsAsync(response, HttpStatusCode.Unauthorized, "unauthorized");
    }

    [Fact]
    public async Task Two_that_race_with_one_key_get_one_secret()
    {
        var (_, owner) = await AccountAsync(_factory);
        var (_, key) = await TestMail.AddAsync(owner);

        var answers = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => TestMail.TradeAsync(_factory, key)));

        Assert.Single(answers, a => a.StatusCode == HttpStatusCode.Created);
        Assert.Equal(4, answers.Count(a => a.StatusCode == HttpStatusCode.Unauthorized));
    }

    [Fact]
    public async Task A_new_key_replaces_the_secret_once_it_is_used()
    {
        var (_, owner) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, owner);
        var phone = await TestMail.PhoneAsync(_factory, owner);
        var subscription = await TestMail.SubscribeAsync(phone, server);

        var fresh = await ApiClient.ReadJsonAsync(await owner.SendAsync(HttpMethod.Post, $"/api/v1/mail-servers/{server.Id}/keys"), HttpStatusCode.Created);
        Assert.Empty(await TestMail.SendAsync(server, "m1", subscription));
        var traded = await ApiClient.ReadJsonAsync(await TestMail.TradeAsync(_factory, fresh.GetProperty("key").GetString()), HttpStatusCode.Created);

        Assert.Equal(server.ServerId, traded.GetProperty("serverId").GetGuid());
        Assert.Equal(HttpStatusCode.Unauthorized, (await TestMail.TrySendAsync(server, new { events = new[] { new { subscription, message = "m2" } } })).StatusCode);
        var renewed = server with { Client = TestPhones.BearerClient(_factory, traded.GetProperty("secret").GetString()!) };
        Assert.Empty(await TestMail.SendAsync(renewed, "m3", subscription));
    }

    [Fact]
    public async Task An_account_has_five_and_a_key_that_ran_out_makes_room()
    {
        var (user, owner) = await AccountAsync(_factory);
        var (otherUser, other) = await AccountAsync(_factory, "Kim");
        await Task.WhenAll(Enumerable.Range(0, 4).Select(i => TestMail.AddAsync(owner, $"Server {i}")));
        var last = await Task.WhenAll(Enumerable.Range(0, 3).Select(_ => owner.SendAsync(HttpMethod.Post, "/api/v1/mail-servers", new { name = "Last" })));

        Assert.Single(last, r => r.StatusCode == HttpStatusCode.Created);
        await ProblemAssert.IsAsync(last.First(r => r.StatusCode != HttpStatusCode.Created), HttpStatusCode.Conflict, "conflict");
        await TestMail.AddAsync(other);
        _time.Advance(TimeSpan.FromDays(1));
        (owner, other) = (await TestAccounts.SignedInClientAsync(_factory, user), await TestAccounts.SignedInClientAsync(_factory, otherUser));
        await TestMail.AddAsync(owner, "New");
        Assert.Equal(["New"], (await ListAsync(owner)).GetProperty("items").EnumerateArray().Select(s => s.GetProperty("name").GetString()));
        Assert.Single((await ListAsync(other)).GetProperty("items").EnumerateArray());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("   ")]
    [InlineData("two\nlines")]
    public async Task A_server_needs_a_name(string? name)
    {
        var (_, owner) = await AccountAsync(_factory);
        var (row, _) = await TestMail.AddAsync(owner);

        await ProblemAssert.ValidationAsync(await owner.SendAsync(HttpMethod.Post, "/api/v1/mail-servers", new { name }), "name");
        await ProblemAssert.ValidationAsync(await owner.SendAsync(HttpMethod.Post, "/api/v1/mail-servers", new { name = new string('a', 101) }), "name");
        await ProblemAssert.ValidationAsync(await owner.SendAsync(HttpMethod.Patch, $"/api/v1/mail-servers/{row.GetProperty("id").GetInt64()}", new { name }), "name");
    }

    [Fact]
    public async Task Nobody_touches_the_server_of_another()
    {
        var (_, owner) = await AccountAsync(_factory);
        var (_, kim) = await AccountAsync(_factory, "Kim");
        var server = await TestMail.RegisterAsync(_factory, owner);

        await ProblemAssert.IsAsync(await kim.SendAsync(HttpMethod.Patch, $"/api/v1/mail-servers/{server.Id}", new { name = "Mine" }), HttpStatusCode.NotFound, "not-found");
        await ProblemAssert.IsAsync(await kim.SendAsync(HttpMethod.Post, $"/api/v1/mail-servers/{server.Id}/keys"), HttpStatusCode.NotFound, "not-found");
        await ProblemAssert.IsAsync(await kim.SendAsync(HttpMethod.Delete, $"/api/v1/mail-servers/{server.Id}"), HttpStatusCode.NotFound, "not-found");
        Assert.Empty((await ListAsync(kim)).GetProperty("items").EnumerateArray());
        Assert.Equal("Home", Assert.Single((await ListAsync(owner)).GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
    }

    [Fact]
    public async Task A_name_is_kept_as_it_was_typed()
    {
        var (_, owner) = await AccountAsync(_factory);
        var (row, _) = await TestMail.AddAsync(owner);
        const string Hostile = "'; DROP TABLE \"MailServers\"; --";

        var renamed = await ApiClient.ReadJsonAsync(
            await owner.SendAsync(HttpMethod.Patch, $"/api/v1/mail-servers/{row.GetProperty("id").GetInt64()}", new { name = Hostile }), HttpStatusCode.OK);

        Assert.Equal(Hostile, renamed.GetProperty("name").GetString());
        Assert.Equal(Hostile, await ReadAsync(db => db.MailServers.Select(s => s.Name).SingleAsync(Ct)));
    }

    [Fact]
    public async Task A_removed_server_is_out_and_so_are_its_phones()
    {
        var (_, owner) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, owner);
        var kept = await TestMail.RegisterAsync(_factory, owner, "Work");
        var phone = await TestMail.PhoneAsync(_factory, owner);
        var subscription = await TestMail.SubscribeAsync(phone, server);
        await TestMail.SubscribeAsync(phone, kept);

        var removed = await owner.SendAsync(HttpMethod.Delete, $"/api/v1/mail-servers/{server.Id}");

        Assert.Equal(HttpStatusCode.NoContent, removed.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await TestMail.TrySendAsync(server, new { events = new[] { new { subscription, message = "m" } } })).StatusCode);
        await ProblemAssert.IsAsync(await TestMail.TrySubscribeAsync(phone.Client, server.ServerId), HttpStatusCode.NotFound, "not-found");
        var left = Assert.Single((await ListAsync(owner)).GetProperty("items").EnumerateArray());
        Assert.Equal("Work", left.GetProperty("name").GetString());
        Assert.Equal(1, left.GetProperty("phones").GetInt32());
        var activity = await ApiClient.ReadJsonAsync(await owner.GetAsync("/api/v1/activities"), HttpStatusCode.OK);
        var actions = activity.GetProperty("items").EnumerateArray().Select(a => a.GetProperty("action").GetString()).ToList();
        Assert.Contains("mail-server-removed", actions);
        Assert.Equal(2, actions.Count(a => a == "mail-server-added"));
    }

    [Fact]
    public async Task A_server_can_leave_by_itself()
    {
        var (_, owner) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, owner);
        await TestMail.RegisterAsync(_factory, owner, "Work");

        var left = await server.Client.DeleteAsync("/api/v1/mail-servers/current", Ct);

        Assert.Equal(HttpStatusCode.NoContent, left.StatusCode);
        Assert.Equal("Work", Assert.Single((await ListAsync(owner)).GetProperty("items").EnumerateArray()).GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.Unauthorized, (await server.Client.DeleteAsync("/api/v1/mail-servers/current", Ct)).StatusCode);
    }

    [Theory]
    [InlineData("/api/v1/mail-servers")]
    [InlineData("/api/v1/accounts/me")]
    [InlineData("/api/v1/sessions")]
    [InlineData("/api/v1/admin/users")]
    [InlineData("/api/v1/mail-events/")]
    public async Task A_server_reaches_nothing_of_its_owner(string path)
    {
        var (_, owner) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, owner);

        var response = await server.Client.GetAsync(path, Ct);

        Assert.Contains(response.StatusCode, new[] { HttpStatusCode.Unauthorized, HttpStatusCode.NotFound, HttpStatusCode.MethodNotAllowed });
    }

    [Fact]
    public async Task A_secret_belongs_to_the_server_it_names()
    {
        var (_, owner) = await AccountAsync(_factory);
        var first = await TestMail.RegisterAsync(_factory, owner);
        var second = await TestMail.RegisterAsync(_factory, owner, "Work");
        var mixed = $"rms1.{second.ServerId:N}.{first.Secret.Split('.')[2]}";

        foreach (var secret in new[] { mixed, "rms1.", "rms1.a.b", first.Secret + "x", first.Secret.ToUpperInvariant().Replace("RMS1", "rms1", StringComparison.Ordinal) })
        {
            var response = await TestPhones.BearerClient(_factory, secret).DeleteAsync("/api/v1/mail-servers/current", Ct);

            Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        }

        Assert.Equal(2, await ReadAsync(db => db.Set<MailServer>().CountAsync(Ct)));
    }

    [Fact]
    public async Task The_servers_of_a_disabled_account_are_out()
    {
        var (user, owner) = await AccountAsync(_factory);
        var server = await TestMail.RegisterAsync(_factory, owner);
        var (_, key) = await TestMail.AddAsync(owner, "Work");
        await ReadAsync(db => db.Users.Where(u => u.Id == user.Id).ExecuteUpdateAsync(u => u.SetProperty(x => x.DisabledAt, _time.GetUtcNow()), Ct));

        Assert.Equal(HttpStatusCode.Unauthorized, (await server.Client.DeleteAsync("/api/v1/mail-servers/current", Ct)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await TestMail.TradeAsync(_factory, key)).StatusCode);
    }
}
