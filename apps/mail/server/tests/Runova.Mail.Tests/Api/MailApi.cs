using System.Net;
using System.Net.Http.Json;
using Runova.Mail.Api;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Api;

/// <summary>Somebody with a mailbox, signed in from an app.</summary>
internal sealed class MailPerson(MailWorld world, Mailbox mailbox, HttpClient client, string email)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public HttpClient Client { get; } = client;

    public Mailbox Mailbox { get; } = mailbox;

    public static async Task<MailPerson> JoinAsync(MailWorld world, string email = "sam@example.com")
    {
        var mailbox = await world.PersonAsync(email);
        return new MailPerson(world, mailbox, world.Factory.App((await world.Factory.SignInAsync(email)).AccessToken), email);
    }

    /// <summary>Delivers a message and gives back how the API shows it.</summary>
    public async Task<MessageSummaryDto> GetsAsync(string id, string subject = "Hello", string from = "kim@example.org", string text = "Some words.", params string[] headers)
    {
        // Lists go by the time of arrival, so no two arrive in the same millisecond here.
        world.Factory.Time.Advance(TimeSpan.FromSeconds(1));
        var result = await world.DeliverAsync(MailWorld.Message(id, subject, from, email, text, headers), email);
        Assert.True(result is DeliveryResult.Delivered or DeliveryResult.Spam, result.ToString());
        var newest = (await world.MessagesAsync(Mailbox.Id))[^1];
        return (await MessageAsync(newest.Id)).Summary;
    }

    public async Task<T> GetAsync<T>(string path) => (await Client.GetFromJsonAsync<T>("/api/v1/mail" + path, Cancel))!;

    public Task<MailboxDto> MailboxAsync() => GetAsync<MailboxDto>(string.Empty);

    public async Task<FolderDto> FolderAsync(string kind) => (await MailboxAsync()).Folders.Single(f => f.Kind == kind);

    public Task<MessageDto> MessageAsync(Guid id) => GetAsync<MessageDto>($"/messages/{id}");

    /// <summary>The subjects of the conversations a query finds, newest first.</summary>
    public async Task<string[]> ListAsync(string query = "") =>
        [.. (await GetAsync<ThreadPageDto>("/threads" + query)).Items.Select(t => t.Subject)];

    public Task<string[]> SearchAsync(string words) => ListAsync("?q=" + Uri.EscapeDataString(words));

    public Task<HttpResponseMessage> TryAsync(object action) => Client.PostAsJsonAsync("/api/v1/mail/actions", action, Cancel);

    public async Task DoAsync(string action, params MessageSummaryDto[] messages) => await DoAsync(new { action, messageIds = messages.Select(m => m.Id) });

    public async Task DoAsync(object action)
    {
        var response = await TryAsync(action);
        Assert.True(response.StatusCode == HttpStatusCode.OK, await response.Content.ReadAsStringAsync(Cancel));
    }
}
