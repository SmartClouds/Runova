using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Admin;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Admin;

/// <summary>Who is on the server, and who may change that.</summary>
public sealed class PeopleTests : IAsyncLifetime
{
    private AdminWorld _world = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => _world = await AdminWorld.StartAsync();

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    private static async Task<MessageDto> NewestAsync(HttpClient client)
    {
        var threads = (await client.GetFromJsonAsync<ThreadPageDto>("/api/v1/mail/threads", Cancel))!;
        var messages = (await client.GetFromJsonAsync<MessageSummaryDto[]>($"/api/v1/mail/threads/{threads.Items[0].Id}", Cancel))!;
        return (await client.GetFromJsonAsync<MessageDto>($"/api/v1/mail/messages/{messages[^1].Id}", Cancel))!;
    }

    [Fact]
    public async Task Somebody_new_signs_in_once_with_the_password_shown_and_gets_mail_at_once()
    {
        var response = await _world.AddAsync(" Sam@Example.com ", quotaBytes: 5_000_000);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var added = (await response.Content.ReadFromJsonAsync<NewPersonDto>(Cancel))!;
        Assert.Equal(("sam@example.com", "user", true, 5_000_000), (added.Person.Email, added.Person.Role, added.Person.MustChangePassword, added.Person.QuotaBytes));
        Assert.Equal(["sam@example.com"], added.Person.Addresses);
        Assert.Equal(DeliveryResult.Delivered, await _world.Mail.DeliverAsync(MailWorld.Message("a@x")));

        var tokens = await _world.Factory.SignInAsync("sam@example.com", added.Password);
        var sam = _world.Factory.App(tokens.AccessToken);
        Assert.Equal("password-change-required", await (await sam.GetAsync("/api/v1/mail", Cancel)).ProblemAsync());
        await sam.PutAsJsonAsync("/api/v1/me/password", new { currentPassword = added.Password, newPassword = MailFactory.Password }, Cancel);
        Assert.Equal(HttpStatusCode.OK, (await sam.GetAsync("/api/v1/mail", Cancel)).StatusCode);
    }

    [Fact]
    public async Task No_two_passwords_are_alike_and_none_is_written_anywhere()
    {
        var passwords = new List<string>();
        for (var i = 0; i < 5; i++)
        {
            passwords.Add((await AdminWorld.ReadAsync<NewPersonDto>(await _world.AddAsync($"p{i}@example.com"))).Password);
        }

        Assert.Equal(5, passwords.Distinct().Count());
        Assert.All(passwords, password => Assert.InRange(password.Length, 20, 40));
        var audit = await _world.Owner.GetStringAsync("/api/v1/audit", Cancel);
        var people = await _world.Owner.GetStringAsync("/api/v1/admin/people", Cancel);
        Assert.Contains("person.add", audit, StringComparison.Ordinal);
        Assert.DoesNotContain(passwords, password => audit.Contains(password, StringComparison.Ordinal) || people.Contains(password, StringComparison.Ordinal));
        Assert.DoesNotContain("hash", people, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData("nobody")]
    [InlineData("a\"b@example.com")]
    [InlineData("owner@example.com")]
    public async Task An_address_that_can_not_be_theirs_is_refused(string email)
    {
        var response = await _world.AddAsync(email);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("\"email\"", await response.Content.ReadAsStringAsync(Cancel), StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_address_that_is_a_group_already_stays_one()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("team@example.com", sam.Id));

        Assert.Equal("conflict", await (await _world.AddAsync("team@example.com")).ProblemAsync());

        Assert.Equal(2, (await _world.PeopleAsync()).Total);
    }

    /// <summary>Somebody who helps run the server and has mail elsewhere. They have a mailbox with no address.</summary>
    [Fact]
    public async Task An_admin_can_add_somebody_with_an_address_from_elsewhere()
    {
        var helper = await _world.AddedAsync("helper@elsewhere.example", MailRoles.Admin);
        Assert.Empty(helper.Addresses);

        var (_, admin) = await _world.JoinsAsync("admin@example.com", MailRoles.Admin);
        Assert.Equal(HttpStatusCode.Created, (await _world.AddAsync("kim@elsewhere.example", by: admin)).StatusCode);
        var (_, domainAdmin) = await _world.JoinsAsync("da@example.com", MailRoles.DomainAdmin, _world.Example.Id);
        Assert.Equal("forbidden", await (await _world.AddAsync("lee@elsewhere.example", by: domainAdmin)).ProblemAsync());
    }

    [Fact]
    public async Task Nobody_gives_a_role_at_or_above_their_own_but_an_owner()
    {
        var (_, admin) = await _world.JoinsAsync("admin@example.com", MailRoles.Admin);
        var (_, domainAdmin) = await _world.JoinsAsync("da@example.com", MailRoles.DomainAdmin, _world.Example.Id);
        var (_, user) = await _world.JoinsAsync("user@example.com");

        async Task<HttpStatusCode[]> TryAsync(HttpClient by, string prefix)
        {
            var answers = new List<HttpStatusCode>();
            foreach (var role in MailRoles.All)
            {
                answers.Add((await _world.AddAsync($"{prefix}-{role}@example.com", role, by, role == MailRoles.DomainAdmin ? [_world.Example.Id] : null)).StatusCode);
            }

            return [.. answers];
        }

        const HttpStatusCode Yes = HttpStatusCode.Created;
        const HttpStatusCode No = HttpStatusCode.Forbidden;
        Assert.Equal([Yes, Yes, Yes, Yes], await TryAsync(_world.Owner, "o"));
        Assert.Equal([No, No, Yes, Yes], await TryAsync(admin, "a"));
        Assert.Equal([No, No, No, Yes], await TryAsync(domainAdmin, "d"));
        Assert.Equal([No, No, No, No], await TryAsync(user, "u"));
        Assert.Equal("validation-failed", await (await _world.AddAsync("x@example.com", "god")).ProblemAsync());
    }

    /// <summary>Every way to change somebody, tried on somebody of each role by somebody of each role.</summary>
    [Fact]
    public async Task Only_somebody_above_changes_somebody()
    {
        var targets = new Dictionary<string, PersonDto>();
        foreach (var role in MailRoles.All)
        {
            targets[role] = await _world.AddedAsync($"t-{role}@example.com", role, role == MailRoles.DomainAdmin ? [_world.Example.Id] : []);
        }

        targets["elsewhere"] = await _world.AddedAsync("t@other.example");
        var (_, admin) = await _world.JoinsAsync("admin@example.com", MailRoles.Admin);
        var (_, domainAdmin) = await _world.JoinsAsync("da@example.com", MailRoles.DomainAdmin, _world.Example.Id);
        var ways = new Func<HttpClient, PersonDto, Task<HttpResponseMessage>>[]
        {
            (by, person) => _world.ChangeAsync(person, by),
            (by, person) => by.PostAsync($"/api/v1/admin/people/{person.Id}/password", null, Cancel),
            (by, person) => by.DeleteAsync($"/api/v1/admin/people/{person.Id}/two-factor", Cancel),
            (by, person) => by.DeleteAsync($"/api/v1/admin/people/{person.Id}/sessions", Cancel),
        };

        foreach (var way in ways)
        {
            foreach (var (by, mayNot) in new[] { (admin, new[] { "owner", "admin" }), (domainAdmin, ["owner", "admin", "domainAdmin", "elsewhere"]) })
            {
                foreach (var (name, person) in targets)
                {
                    var response = await way(by, person);
                    Assert.True(response.IsSuccessStatusCode == !mayNot.Contains(name), $"{name}: {response.StatusCode}");
                }
            }
        }

        foreach (var (by, may) in new[] { (domainAdmin, new[] { "user" }), (admin, ["domainAdmin", "elsewhere"]), (_world.Owner, ["owner", "admin"]) })
        {
            foreach (var (name, person) in targets.ToList())
            {
                var response = await by.DeleteAsync($"/api/v1/admin/people/{person.Id}", Cancel);
                Assert.True(response.IsSuccessStatusCode == may.Contains(name), $"{name}: {response.StatusCode}");
                if (response.IsSuccessStatusCode)
                {
                    targets.Remove(name);
                }
            }
        }

        Assert.Empty(targets);
    }

    /// <summary>AC2. Every way the last owner could be lost.</summary>
    [Fact]
    public async Task There_is_always_an_owner()
    {
        var me = await _world.PersonAsync(_world.OwnerId);

        Assert.Equal("conflict", await (await _world.ChangeAsync(me with { Role = MailRoles.User })).ProblemAsync());
        Assert.Equal("conflict", await (await _world.ChangeAsync(me with { DisabledAt = 1 })).ProblemAsync());
        Assert.Equal("conflict", await (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{me.Id}", Cancel)).ProblemAsync());

        // Two owners at once, each taking the other's role away.
        var (second, client) = await _world.JoinsAsync("second@example.com", MailRoles.Owner);
        var both = await Task.WhenAll(
            _world.ChangeAsync(second with { Role = MailRoles.User }),
            _world.ChangeAsync(me with { Role = MailRoles.User }, client));

        Assert.Equal(1, both.Count(r => r.IsSuccessStatusCode));
        Assert.Equal(1, await _world.Factory.WithDbAsync(db => db.Users.CountAsync(u => u.Role == MailRoles.Owner, Cancel)));
    }

    /// <summary>One who is turned off is no owner who can sign in.</summary>
    [Fact]
    public async Task Two_owners_can_not_turn_each_other_off()
    {
        var me = await _world.PersonAsync(_world.OwnerId);
        var (second, client) = await _world.JoinsAsync("second@example.com", MailRoles.Owner);

        var both = await Task.WhenAll(
            _world.ChangeAsync(second with { DisabledAt = 1 }),
            _world.ChangeAsync(me with { DisabledAt = 1 }, client));

        Assert.Equal(1, both.Count(r => r.IsSuccessStatusCode));
        Assert.Equal(1, await _world.Factory.WithDbAsync(db => db.Users.CountAsync(u => u.Role == MailRoles.Owner && u.DisabledAt == null, Cancel)));
    }

    /// <summary>With a second owner there would still be one, but whoever does it would be out.</summary>
    [Fact]
    public async Task Nobody_locks_themselves_out()
    {
        await _world.JoinsAsync("second@example.com", MailRoles.Owner);
        var me = await _world.PersonAsync(_world.OwnerId);

        Assert.Equal("conflict", await (await _world.ChangeAsync(me with { DisabledAt = 1 })).ProblemAsync());
        Assert.Equal("conflict", await (await _world.ChangeAsync(me with { Role = MailRoles.Admin })).ProblemAsync());
        Assert.Equal("conflict", await (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{me.Id}", Cancel)).ProblemAsync());
        Assert.Equal("conflict", await (await _world.Owner.PostAsync($"/api/v1/admin/people/{me.Id}/password", null, Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await _world.ChangeAsync(me with { DisplayName = "The boss", QuotaBytes = 1_000_000 })).StatusCode);
    }

    [Fact]
    public async Task Somebody_turned_off_is_out_at_once_and_gets_no_mail()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");

        var off = await AdminWorld.ReadAsync<PersonDto>(await _world.ChangeAsync(sam with { DisabledAt = 1 }));

        Assert.Equal(_world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), off.DisabledAt);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(DeliveryResult.NoSuchAddress, await _world.Mail.DeliverAsync(MailWorld.Message("a@x")));
        // On again, and the old sign-in does not come back with it.
        Assert.Null((await AdminWorld.ReadAsync<PersonDto>(await _world.ChangeAsync(off with { DisabledAt = null }))).DisabledAt);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(DeliveryResult.Delivered, await _world.Mail.DeliverAsync(MailWorld.Message("a@x")));
    }

    /// <summary>An admin could sign in as the person now. They are told, and it is written down.</summary>
    [Fact]
    public async Task A_reset_ends_every_session_and_the_person_is_told()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");

        var reset = await AdminWorld.ReadAsync<NewPasswordDto>(await _world.Owner.PostAsync($"/api/v1/admin/people/{sam.Id}/password", null, Cancel));

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        var tokens = await _world.Factory.SignInAsync("sam@example.com", reset.Password);
        Assert.True(tokens.Account.MustChangePassword);
        var audit = await _world.Owner.GetStringAsync("/api/v1/audit", Cancel);
        Assert.Contains("person.resetPassword", audit, StringComparison.Ordinal);
        Assert.DoesNotContain(reset.Password, audit, StringComparison.Ordinal);

        client = _world.Factory.App(tokens.AccessToken);
        await client.PutAsJsonAsync("/api/v1/me/password", new { currentPassword = reset.Password, newPassword = MailFactory.Password }, Cancel);
        var told = await NewestAsync(client);
        Assert.Contains("password", told.Summary.Subject, StringComparison.OrdinalIgnoreCase);
        Assert.Equal("Runova Mail", told.Summary.From.Name);
        Assert.Contains("owner@example.com", told.Text, StringComparison.Ordinal);
        Assert.DoesNotContain(reset.Password, told.Text, StringComparison.Ordinal);
    }

    /// <summary>They need it for the next time, and it may not have been their idea.</summary>
    [Fact]
    public async Task Somebody_hears_that_they_sign_in_with_another_address()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");

        await _world.ChangeAsync(sam with { Email = "samuel@example.com" });

        var told = await NewestAsync(client);
        Assert.Contains("samuel@example.com", told.Summary.Subject, StringComparison.Ordinal);
        Assert.Contains("owner@example.com", told.Text, StringComparison.Ordinal);
    }

    /// <summary>It is about their safety, so a full mailbox or a rule does not keep it away.</summary>
    [Fact]
    public async Task What_the_server_says_always_gets_through()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");
        await _world.ChangeAsync(sam with { QuotaBytes = 0 });
        await client.PostAsJsonAsync("/api/v1/mail/senders", new { sender = "example.com", allow = false }, Cancel);

        await _world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}/two-factor", Cancel);

        var told = await NewestAsync(client);
        Assert.Equal("inbox", (await client.GetFromJsonAsync<MailboxDto>("/api/v1/mail", Cancel))!.Folders.Single(f => f.Id == told.Summary.FolderId).Kind);
    }

    [Fact]
    public async Task A_lost_phone_does_not_lock_somebody_out_for_ever()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");
        await using (var scope = _world.Factory.Services.CreateAsyncScope())
        {
            var users = scope.ServiceProvider.GetRequiredService<UserManager<MailUser>>();
            await users.SetTwoFactorEnabledAsync((await users.FindByIdAsync(sam.Id.ToString()))!, true);
        }

        Assert.True((await _world.PersonAsync(sam.Id)).TwoFactorEnabled);

        Assert.Equal(HttpStatusCode.NoContent, (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}/two-factor", Cancel)).StatusCode);

        await _world.Factory.SignInAsync("sam@example.com");
        Assert.False((await _world.PersonAsync(sam.Id)).TwoFactorEnabled);
        Assert.Contains("person.turnOffTwoFactor", await _world.Owner.GetStringAsync("/api/v1/audit", Cancel), StringComparison.Ordinal);
        Assert.Contains("second step", (await NewestAsync(client)).Summary.Subject, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Signing_somebody_out_ends_every_session()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");
        var second = _world.Factory.App((await _world.Factory.SignInAsync("sam@example.com")).AccessToken);

        Assert.Equal(HttpStatusCode.NoContent, (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}/sessions", Cancel)).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await second.GetAsync("/api/v1/me", Cancel)).StatusCode);
    }

    /// <summary>AC3, over every table there is, so a new one cannot be forgotten.</summary>
    [Fact]
    public async Task Nothing_is_left_of_somebody_who_is_removed()
    {
        var kim = await _world.AddedAsync("kim@example.com");
        var (sam, client) = await _world.JoinsAsync("sam@example.com");
        await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("team@example.com", sam.Id, kim.Id));
        await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("alone@example.com", sam.Id));
        Assert.Equal(DeliveryResult.Delivered, await _world.Mail.DeliverAsync(MailWorld.Message("mine@x", text: "unmistakable")));
        Assert.Equal(DeliveryResult.Delivered, await _world.Mail.DeliverAsync(MailWorld.Message("ours@x"), "team@example.com"));
        var draft = $"/api/v1/mail/drafts/{Guid.CreateVersion7()}";
        Assert.True((await client.PutAsJsonAsync(draft, new { version = 0, subject = "Draft", html = "x" }, Cancel)).IsSuccessStatusCode);
        Assert.True((await client.PostAsync(draft + "/files?name=a.txt", new ByteArrayContent([1, 2]), Cancel)).IsSuccessStatusCode);
        var mailbox = await _world.Factory.WithDbAsync(db => db.Mailboxes.SingleAsync(m => m.UserId == sam.Id, Cancel));
        // What came within the last hour waits for the daily cleanup.
        await _world.LaterAsync(TimeSpan.FromHours(2));

        Assert.Equal(HttpStatusCode.NoContent, (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}", Cancel)).StatusCode);

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/v1/me", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _world.Owner.GetAsync($"/api/v1/admin/people/{sam.Id}", Cancel)).StatusCode);
        await using var db = await _world.Factory.Services.GetRequiredService<IDbContextFactory<MailDbContext>>().CreateDbContextAsync(Cancel);
        foreach (var type in db.Model.GetEntityTypes().Where(t => t.ClrType != typeof(AuditEvent)))
        {
            foreach (var column in type.GetProperties().Where(p => p.ClrType == typeof(Guid) || p.ClrType == typeof(Guid?)).Select(p => p.GetColumnName()))
            {
                // Both names come from the model.
                var sql = $"SELECT COUNT(*) AS Value FROM \"{type.GetTableName()}\" WHERE \"{column}\" IN ({{0}}, {{1}})";
                Assert.True(await db.Database.SqlQueryRaw<int>(sql, sam.Id, mailbox.Id).SingleAsync(Cancel) == 0, $"{type.GetTableName()}.{column} still names them");
            }
        }

        // What the group got is Kim's as well, and everything else went from the store.
        var left = await db.Messages.SingleAsync(Cancel);
        Assert.Equal(new[] { left.RawObject, left.BodyObject }.Order(), _world.Mail.Store.Names.Order());
        Assert.Equal(0, await db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM MessageSearch WHERE MessageSearch MATCH 'unmistakable'").SingleAsync(Cancel));
        Assert.Equal(DeliveryResult.NoSuchAddress, await _world.Mail.DeliverAsync(MailWorld.Message("b@x"), "alone@example.com"));
        Assert.False(await db.Addresses.AnyAsync(a => a.LocalPart == "alone", Cancel));
        Assert.Equal(DeliveryResult.Delivered, await _world.Mail.DeliverAsync(MailWorld.Message("c@x"), "team@example.com"));
        Assert.Contains("person.remove", await _world.Owner.GetStringAsync("/api/v1/audit", Cancel), StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_sign_in_address_can_change()
    {
        var (sam, _) = await _world.JoinsAsync("sam@example.com");

        var changed = await AdminWorld.ReadAsync<PersonDto>(await _world.ChangeAsync(sam with { Email = "samuel@example.com" }));

        Assert.Equal(["sam@example.com", "samuel@example.com"], changed.Addresses);
        await _world.Factory.SignInAsync("samuel@example.com");
        Assert.Equal("validation-failed", await (await _world.ChangeAsync(changed with { Email = MailFactory.OwnerEmail })).ProblemAsync());
    }

    [Fact]
    public async Task The_list_comes_in_pages_and_finds_people()
    {
        for (var i = 0; i < 5; i++)
        {
            await _world.AddedAsync($"p{i}@example.com");
        }

        var seen = new List<string>();
        string? next = string.Empty;
        while (next is not null)
        {
            var page = await _world.PeopleAsync($"?limit=2&after={Uri.EscapeDataString(next)}");
            Assert.InRange(page.Items.Count, 1, 2);
            Assert.Equal(6, page.Total);
            seen.AddRange(page.Items.Select(p => p.Email));
            next = page.Next;
        }

        Assert.Equal(["owner@example.com", "p0@example.com", "p1@example.com", "p2@example.com", "p3@example.com", "p4@example.com"], seen);
        Assert.Equal(["p3@example.com"], (await _world.PeopleAsync("?search=P3")).Items.Select(p => p.Email));
    }

    /// <summary>What is typed is text and never part of the query.</summary>
    [Theory]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("\\")]
    [InlineData("' OR '1'='1")]
    [InlineData("'; DROP TABLE Users; --")]
    public async Task A_search_finds_only_what_it_says(string text)
    {
        await _world.AddedAsync("sam@example.com");
        var odd = await _world.AddedAsync("odd@example.com");
        Assert.Empty((await _world.PeopleAsync("?search=" + Uri.EscapeDataString(text))).Items);

        await AdminWorld.ReadAsync<PersonDto>(await _world.ChangeAsync(odd with { DisplayName = $"Odd {text} name" }));

        var found = Assert.Single((await _world.PeopleAsync("?search=" + Uri.EscapeDataString(text))).Items);
        Assert.Equal(("odd@example.com", $"Odd {text} name"), (found.Email, found.DisplayName));
        Assert.Equal(3, (await _world.PeopleAsync()).Total);
    }

    [Fact]
    public async Task A_domain_admin_sees_the_people_of_their_domains()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        var kim = await _world.AddedAsync("kim@other.example");
        var lee = await _world.AddedAsync("lee@other.example");
        await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("lee@example.com", lee.Id));
        var max = await _world.AddedAsync("max@example.com");
        await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("max@other.example", max.Id));
        var (_, admin) = await _world.JoinsAsync("da@example.com", MailRoles.DomainAdmin, _world.Example.Id);

        var seen = (await _world.PeopleAsync(by: admin)).Items;

        Assert.Equal(["da@example.com", "lee@other.example", "max@example.com", "sam@example.com"], seen.Select(p => p.Email));
        // Lee and Max also have mail at a domain this admin has no say over, whichever one they sign in with.
        Assert.Equal(["sam@example.com"], seen.Where(p => p.CanChange).Select(p => p.Email));
        Assert.Equal(sam.Id, (await _world.PersonAsync(sam.Id, admin)).Id);
        Assert.Equal("not-found", await (await admin.GetAsync($"/api/v1/admin/people/{kim.Id}", Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.Created, (await _world.AddAsync("new@example.com", by: admin)).StatusCode);
        Assert.Equal("forbidden", await (await _world.AddAsync("new@other.example", by: admin)).ProblemAsync());
        Assert.Equal("forbidden", await (await _world.ChangeAsync(sam with { Email = "sam@other.example" }, admin)).ProblemAsync());
    }

    [Fact]
    public async Task A_domain_admin_without_a_domain_is_refused()
    {
        Assert.Equal("validation-failed", await (await _world.AddAsync("da@example.com", MailRoles.DomainAdmin)).ProblemAsync());
        Assert.Equal("validation-failed", await (await _world.AddAsync("da@example.com", MailRoles.DomainAdmin, domainIds: [Guid.NewGuid()])).ProblemAsync());

        var admin = await _world.AddedAsync("da@example.com", MailRoles.DomainAdmin, _world.Example.Id, _world.Other.Id);
        Assert.Equal(2, admin.DomainIds.Count);
        Assert.Empty((await AdminWorld.ReadAsync<PersonDto>(await _world.ChangeAsync(admin with { Role = MailRoles.User }))).DomainIds);
    }

    [Fact]
    public async Task Room_for_mail_is_set_and_shown()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        Assert.Equal("validation-failed", await (await _world.ChangeAsync(sam with { QuotaBytes = -1 })).ProblemAsync());
        await _world.Mail.DeliverAsync(MailWorld.Message("a@x"));
        await AdminWorld.ReadAsync<PersonDto>(await _world.ChangeAsync(sam with { QuotaBytes = 1_000 }));

        var shown = await _world.PersonAsync(sam.Id);
        Assert.True(shown is { QuotaBytes: 1_000, UsedBytes: > 100 });
        Assert.Equal(DeliveryResult.Full, await _world.Mail.DeliverAsync(MailWorld.Message("b@x", text: new string('x', 2_000))));
    }

    [Fact]
    public async Task What_is_dangerous_asks_for_the_password_again()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        _world.Factory.Time.Advance(TimeSpan.FromMinutes(11));

        Assert.Equal("step-up-required", await (await _world.Owner.PostAsync($"/api/v1/admin/people/{sam.Id}/password", null, Cancel)).ProblemAsync());
        Assert.Equal("step-up-required", await (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}/two-factor", Cancel)).ProblemAsync());
        Assert.Equal("step-up-required", await (await _world.Owner.DeleteAsync($"/api/v1/admin/people/{sam.Id}", Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await _world.ChangeAsync(sam)).StatusCode);
    }
}
