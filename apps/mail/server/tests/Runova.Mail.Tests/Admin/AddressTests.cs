using System.Net;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Admin;
using Runova.Mail.Api;
using Runova.Mail.Cloudflare;
using Runova.Mail.Delivery;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Tests.Cloudflare;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Admin;

/// <summary>Which address goes to whom.</summary>
public sealed class AddressTests : IAsyncLifetime
{
    private AdminWorld _world = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => _world = await AdminWorld.StartAsync();

    public ValueTask DisposeAsync() => _world.DisposeAsync();

    private async Task<MailAddressPageDto> ListAsync(string query = "", HttpClient? by = null) =>
        (await (by ?? _world.Owner).GetFromJsonAsync<MailAddressPageDto>("/api/v1/admin/addresses" + query, Cancel))!;

    private static async Task<string[]> SubjectsAsync(HttpClient client) =>
        [.. (await client.GetFromJsonAsync<ThreadPageDto>("/api/v1/mail/threads", Cancel))!.Items.Select(t => t.Subject)];

    [Fact]
    public async Task A_group_delivers_to_everybody_in_it()
    {
        var (sam, samClient) = await _world.JoinsAsync("sam@example.com");
        var (kim, kimClient) = await _world.JoinsAsync("kim@example.com");

        var team = await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("Team@Example.com", sam.Id, kim.Id, kim.Id));
        Assert.Equal(("team@example.com", _world.Example.Id), (team.Address, team.DomainId));
        Assert.Equal(["kim@example.com", "sam@example.com"], team.People.Select(p => p.Email));
        await _world.Mail.DeliverAsync(MailWorld.Message("a@x", "First"), "team@example.com");
        Assert.Contains("First", await SubjectsAsync(samClient));
        Assert.Contains("First", await SubjectsAsync(kimClient));

        Assert.Equal(HttpStatusCode.OK, (await _world.Owner.PutAsJsonAsync($"/api/v1/admin/addresses/{team.Id}", new { personIds = new[] { kim.Id } }, Cancel)).StatusCode);
        await _world.Mail.DeliverAsync(MailWorld.Message("b@x", "Second"), "team@example.com");
        Assert.DoesNotContain("Second", await SubjectsAsync(samClient));
        Assert.Contains("Second", await SubjectsAsync(kimClient));

        Assert.Equal(HttpStatusCode.NoContent, (await _world.Owner.DeleteAsync($"/api/v1/admin/addresses/{team.Id}", Cancel)).StatusCode);
        Assert.Equal(DeliveryResult.NoSuchAddress, await _world.Mail.DeliverAsync(MailWorld.Message("c@x"), "team@example.com"));
        Assert.Equal(HttpStatusCode.NotFound, (await _world.Owner.DeleteAsync($"/api/v1/admin/addresses/{team.Id}", Cancel)).StatusCode);
        var audit = await _world.Owner.GetStringAsync("/api/v1/audit", Cancel);
        Assert.All(["email.add", "email.change", "email.remove"], action => Assert.Contains(action, audit, StringComparison.Ordinal));
    }

    [Fact]
    public async Task What_can_not_be_an_address_is_refused()
    {
        var sam = await _world.AddedAsync("sam@example.com");

        Assert.Equal("validation-failed", await (await _world.SetAddressAsync("nonsense", sam.Id)).ProblemAsync());
        // Everything after a plus goes to the address in front of it.
        Assert.Equal("validation-failed", await (await _world.SetAddressAsync("a+b@example.com", sam.Id)).ProblemAsync());
        Assert.Equal("validation-failed", await (await _world.SetAddressAsync("x@nowhere.example", sam.Id)).ProblemAsync());
        Assert.Equal("validation-failed", await (await _world.SetAddressAsync("x@example.com")).ProblemAsync());
        Assert.Equal("validation-failed", await (await _world.SetAddressAsync("x@example.com", Guid.NewGuid())).ProblemAsync());
        Assert.Equal("conflict", await (await _world.SetAddressAsync("sam@example.com", sam.Id)).ProblemAsync());
    }

    /// <summary>An admin cannot read mail, and must not get at it this way without the person knowing.</summary>
    [Fact]
    public async Task Somebody_hears_when_others_get_their_mail_too()
    {
        var (_, samClient) = await _world.JoinsAsync("sam@example.com");
        var (kim, kimClient) = await _world.JoinsAsync("kim@example.com");
        var address = (await ListAsync("?search=sam")).Items.Single();

        await AdminWorld.ReadAsync<MailAddressDto>(await _world.Owner.PutAsJsonAsync(
            $"/api/v1/admin/addresses/{address.Id}", new { personIds = address.People.Select(p => p.Id).Append(kim.Id) }, Cancel));

        var told = Assert.Single((await samClient.GetFromJsonAsync<ThreadPageDto>("/api/v1/mail/threads", Cancel))!.Items);
        Assert.Contains("sam@example.com", told.Subject, StringComparison.Ordinal);
        Assert.Contains("kim@example.com", told.Snippet, StringComparison.Ordinal);
        Assert.Empty(await SubjectsAsync(kimClient));
    }

    /// <summary>Who takes an address away can give it to themselves next.</summary>
    [Fact]
    public async Task Somebody_hears_when_an_address_is_no_longer_theirs()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");
        var sales = await AdminWorld.ReadAsync<MailAddressDto>(await _world.SetAddressAsync("sales@example.com", sam.Id));

        (await _world.Owner.DeleteAsync($"/api/v1/admin/addresses/{sales.Id}", Cancel)).EnsureSuccessStatusCode();

        var told = Assert.Single((await client.GetFromJsonAsync<ThreadPageDto>("/api/v1/mail/threads", Cancel))!.Items);
        Assert.Contains("sales@example.com", told.Subject, StringComparison.Ordinal);
        Assert.Contains("owner@example.com", told.Snippet, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_address_somebody_signs_in_with_stays_theirs()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        var kim = await _world.AddedAsync("kim@example.com");
        var address = (await ListAsync("?search=sam")).Items.Single();

        Assert.Equal("conflict", await (await _world.Owner.DeleteAsync($"/api/v1/admin/addresses/{address.Id}", Cancel)).ProblemAsync());
        Assert.Equal("conflict", await (await _world.Owner.PutAsJsonAsync($"/api/v1/admin/addresses/{address.Id}", new { personIds = new[] { kim.Id } }, Cancel)).ProblemAsync());
        Assert.Equal([sam.Id], (await ListAsync("?search=sam")).Items.Single().People.Select(p => p.Id));
    }

    [Fact]
    public async Task A_catch_all_takes_what_nobody_has()
    {
        var (sam, client) = await _world.JoinsAsync("sam@example.com");
        Task<HttpResponseMessage> SetAsync(Guid? personId) =>
            _world.Owner.PutAsJsonAsync($"/api/v1/admin/domains/{_world.Example.Id}/catch-all", new { personId }, Cancel);

        Assert.Equal(sam.Id, (await AdminWorld.ReadAsync<DomainDto>(await SetAsync(sam.Id))).CatchAllPersonId);
        await _world.Mail.DeliverAsync(MailWorld.Message("a@x", "Anything"), "whatever@example.com");
        Assert.Equal(["Anything"], await SubjectsAsync(client));
        Assert.Equal(DeliveryResult.NoSuchAddress, await _world.Mail.DeliverAsync(MailWorld.Message("b@x"), "whatever@other.example"));

        Assert.Null((await AdminWorld.ReadAsync<DomainDto>(await SetAsync(null))).CatchAllPersonId);
        Assert.Equal(DeliveryResult.NoSuchAddress, await _world.Mail.DeliverAsync(MailWorld.Message("c@x"), "whatever@example.com"));
        Assert.Equal("validation-failed", await (await SetAsync(Guid.NewGuid())).ProblemAsync());
    }

    [Theory]
    [InlineData("%")]
    [InlineData("_")]
    [InlineData("'; DROP TABLE Addresses; --")]
    public async Task A_search_finds_only_what_it_says(string text)
    {
        await _world.AddedAsync("sam@example.com");

        Assert.Empty((await ListAsync("?search=" + Uri.EscapeDataString(text))).Items);

        Assert.Single((await ListAsync()).Items);
    }

    [Fact]
    public async Task The_list_comes_in_pages_for_one_domain_or_all()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        await _world.SetAddressAsync("b@other.example", sam.Id);
        await _world.SetAddressAsync("a_b@example.com", sam.Id);
        await _world.SetAddressAsync("axb@example.com", sam.Id);

        var first = await ListAsync("?limit=3");
        Assert.Equal(["a_b@example.com", "axb@example.com", "sam@example.com"], first.Items.Select(a => a.Address));
        Assert.Equal(4, first.Total);
        var second = await ListAsync($"?limit=3&after={Uri.EscapeDataString(first.Next!)}");
        Assert.Equal(["b@other.example"], second.Items.Select(a => a.Address));
        Assert.Null(second.Next);
        Assert.Equal(["b@other.example"], (await ListAsync($"?domainId={_world.Other.Id}")).Items.Select(a => a.Address));
        Assert.Equal(["a_b@example.com"], (await ListAsync("?search=a_b")).Items.Select(a => a.Address));
    }

    [Fact]
    public async Task A_domain_admin_reaches_their_domains_and_no_others()
    {
        var sam = await _world.AddedAsync("sam@example.com");
        var kim = await _world.AddedAsync("kim@other.example");
        var theirs = (await ListAsync($"?domainId={_world.Other.Id}")).Items.Single();
        var (_, admin) = await _world.JoinsAsync("da@example.com", MailRoles.DomainAdmin, _world.Example.Id);

        Assert.Equal(HttpStatusCode.Created, (await admin.PostAsJsonAsync("/api/v1/admin/addresses", new { address = "new@example.com", personIds = new[] { sam.Id } }, Cancel)).StatusCode);
        Assert.Equal("forbidden", await (await admin.PostAsJsonAsync("/api/v1/admin/addresses", new { address = "new@other.example", personIds = new[] { sam.Id } }, Cancel)).ProblemAsync());
        // Giving somebody elsewhere an address here would put mail into a mailbox that is not this admin's business.
        Assert.Equal("validation-failed", await (await admin.PostAsJsonAsync("/api/v1/admin/addresses", new { address = "kim@example.com", personIds = new[] { kim.Id } }, Cancel)).ProblemAsync());
        Assert.Equal("not-found", await (await admin.PutAsJsonAsync($"/api/v1/admin/addresses/{theirs.Id}", new { personIds = new[] { sam.Id } }, Cancel)).ProblemAsync());
        Assert.Equal("not-found", await (await admin.DeleteAsync($"/api/v1/admin/addresses/{theirs.Id}", Cancel)).ProblemAsync());
        Assert.Equal("not-found", await (await admin.PutAsJsonAsync($"/api/v1/admin/domains/{_world.Other.Id}/catch-all", new { personId = sam.Id }, Cancel)).ProblemAsync());
        Assert.Equal(HttpStatusCode.OK, (await admin.PutAsJsonAsync($"/api/v1/admin/domains/{_world.Example.Id}/catch-all", new { personId = sam.Id }, Cancel)).StatusCode);
        Assert.DoesNotContain((await ListAsync(by: admin)).Items, a => a.DomainId == _world.Other.Id);

        var domains = (await admin.GetFromJsonAsync<DomainListDto>("/api/v1/admin/domains", Cancel))!;
        Assert.Equal(["example.com"], domains.Domains.Select(d => d.Name));
        Assert.Empty(domains.Available);
        Assert.Null(domains.Problem);
    }

    /// <summary>The first owner signs up before there is any domain.</summary>
    [Fact]
    public async Task Somebody_whose_domain_comes_later_gets_their_address_with_it()
    {
        await using var world = await CloudflareWorld.StartAsync();
        await using (var scope = world.Factory.Services.CreateAsyncScope())
        {
            var owner = await world.Factory.WithDbAsync(db => db.Users.SingleAsync(Cancel));
            await scope.ServiceProvider.GetRequiredService<AddressBook>().CreateMailboxAsync(owner.Id, Cancel);
        }

        Assert.Equal(DeliveryResult.NoSuchAddress, await world.Mail.DeliverAsync(MailWorld.Message("a@x"), MailFactory.OwnerEmail));

        await world.AddedAsync("example.com");
        // Pressing Add again repairs, and must not trip over the address.
        await world.AddedAsync("example.com");

        Assert.Equal(DeliveryResult.Delivered, await world.Mail.DeliverAsync(MailWorld.Message("a@x"), MailFactory.OwnerEmail));
    }
}
