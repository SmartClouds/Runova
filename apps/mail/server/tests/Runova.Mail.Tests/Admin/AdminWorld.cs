using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Admin;
using Runova.Mail.Data;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Admin;

/// <summary>A server with example.com and other.example, run by an owner.</summary>
internal sealed class AdminWorld(MailFactory? factory = null) : IAsyncDisposable
{
    public MailWorld Mail { get; } = new(factory);

    public MailFactory Factory => Mail.Factory;

    public HttpClient Owner { get; private set; } = null!;

    public Guid OwnerId { get; private set; }

    public MailDomain Example { get; private set; } = null!;

    public MailDomain Other { get; private set; } = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public static async Task<AdminWorld> StartAsync(MailFactory? factory = null)
    {
        var world = new AdminWorld(factory);
        (world.Owner, var tokens) = await world.Factory.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner);
        world.OwnerId = tokens.Account.Id;
        await using var scope = world.Factory.Services.CreateAsyncScope();
        var book = scope.ServiceProvider.GetRequiredService<AddressBook>();
        await book.CreateMailboxAsync(world.OwnerId, Cancel);
        world.Example = await book.AddDomainAsync("example.com", Cancel);
        world.Other = await book.AddDomainAsync("other.example", Cancel);
        return world;
    }

    public static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode} {await response.Content.ReadAsStringAsync(Cancel)}");
        return (await response.Content.ReadFromJsonAsync<T>(Cancel))!;
    }

    public Task<HttpResponseMessage> AddAsync(string email, string role = MailRoles.User, HttpClient? by = null, Guid[]? domainIds = null, long? quotaBytes = null) =>
        (by ?? Owner).PostAsJsonAsync("/api/v1/admin/people", new { email, displayName = email.Trim().Split('@')[0], role, domainIds, quotaBytes }, Cancel);

    public async Task<PersonDto> AddedAsync(string email, string role = MailRoles.User, params Guid[] domainIds) =>
        (await ReadAsync<NewPersonDto>(await AddAsync(email, role, domainIds: domainIds))).Person;

    public Task<HttpResponseMessage> ChangeAsync(PersonDto person, HttpClient? by = null) => (by ?? Owner).PutAsJsonAsync(
        $"/api/v1/admin/people/{person.Id}",
        new { email = person.Email, displayName = person.DisplayName, role = person.Role, disabled = person.DisabledAt is not null, quotaBytes = person.QuotaBytes, domainIds = person.DomainIds },
        Cancel);

    public async Task<PersonDto> PersonAsync(Guid id, HttpClient? by = null) =>
        (await (by ?? Owner).GetFromJsonAsync<PersonDto>($"/api/v1/admin/people/{id}", Cancel))!;

    public async Task<PeoplePageDto> PeopleAsync(string query = "", HttpClient? by = null) =>
        (await (by ?? Owner).GetFromJsonAsync<PeoplePageDto>("/api/v1/admin/people" + query, Cancel))!;

    /// <summary>Somebody made by the owner, signed in with a password of their own.</summary>
    public async Task<(PersonDto Person, HttpClient Client)> JoinsAsync(string email, string role = MailRoles.User, params Guid[] domainIds)
    {
        var added = await ReadAsync<NewPersonDto>(await AddAsync(email, role, domainIds: domainIds));
        var client = Factory.App((await Factory.SignInAsync(email, added.Password)).AccessToken);
        var chosen = await client.PutAsJsonAsync("/api/v1/me/password", new { currentPassword = added.Password, newPassword = MailFactory.Password }, Cancel);
        Assert.True(chosen.IsSuccessStatusCode, await chosen.Content.ReadAsStringAsync(Cancel));
        return (added.Person, client);
    }

    /// <summary>Access tokens last 15 minutes, so the owner signs in again.</summary>
    public async Task LaterAsync(TimeSpan time)
    {
        Factory.Time.Advance(time);
        Owner.DefaultRequestHeaders.Authorization = new("Bearer", (await Factory.SignInAsync(MailFactory.OwnerEmail)).AccessToken);
    }

    public Task<HttpResponseMessage> SetAddressAsync(string address, params Guid[] people) =>
        Owner.PostAsJsonAsync("/api/v1/admin/addresses", new { address, personIds = people }, Cancel);

    public ValueTask DisposeAsync() => Mail.DisposeAsync();
}
