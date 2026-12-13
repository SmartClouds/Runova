using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Api;
using Runova.Mail.Tests.Cloudflare;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Sending;

/// <summary>A server with example.com ready to send through one of the services, and Sam who writes from there.</summary>
internal sealed class SendingWorld : IAsyncDisposable
{
    private SendingWorld(CloudflareWorld cloudflare) => Cloudflare = cloudflare;

    public CloudflareWorld Cloudflare { get; }

    public MailWorld Mail => Cloudflare.Mail;

    public MailFactory Factory => Cloudflare.Factory;

    public FakeSenders Senders => Factory.Senders;

    public HttpClient Owner => Cloudflare.Owner;

    public MailPerson Sam { get; private set; } = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <param name="provider">Null for a server that sends nothing to others.</param>
    public static async Task<SendingWorld> StartAsync(string? provider = ProviderKinds.Resend)
    {
        var world = new SendingWorld(await CloudflareWorld.StartAsync());
        if (provider is not null)
        {
            await world.ConnectedAsync(provider);
        }

        await world.Cloudflare.AddedAsync("example.com");
        world.Sam = await MailPerson.JoinAsync(world.Mail);
        return world;
    }

    public static string KeyOf(string provider) => provider switch
    {
        ProviderKinds.Resend => FakeSenders.ResendKey,
        ProviderKinds.SendGrid => FakeSenders.SendGridKey,
        _ => FakeSenders.BrevoKey,
    };

    public Task<HttpResponseMessage> ConnectAsync(string provider, string? key = null) =>
        Owner.PutAsJsonAsync("/api/v1/admin/providers", new { kind = provider, key = key ?? KeyOf(provider) }, Cancel);

    public async Task<ProviderDto> ConnectedAsync(string provider, string? key = null) => await ReadAsync<ProviderDto>(await ConnectAsync(provider, key));

    public async Task<ProviderDto[]> ProvidersAsync() =>
        [.. (await Owner.GetFromJsonAsync<ProviderListDto>("/api/v1/admin/providers", Cancel))!.Providers];

    public static async Task<T> ReadAsync<T>(HttpResponseMessage response)
    {
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Cancel));
        return (await response.Content.ReadFromJsonAsync<T>(Cancel))!;
    }

    /// <summary>Saves a draft, for kim@example.org if nobody else is named.</summary>
    public async Task<DraftDto> WritesAsync(
        string subject = "Plans", string html = "<p>Hello</p>", Guid? answersId = null, string[]? to = null, string[]? cc = null, string[]? bcc = null, MailPerson? who = null, Guid? id = null, int version = 0)
    {
        static object[] People(string[]? addresses) => [.. (addresses ?? []).Select(address => new { name = (string?)null, address })];
        var draft = new { version, to = People(to ?? ["kim@example.org"]), cc = People(cc), bcc = People(bcc), subject, html, answersId };
        return await ReadAsync<DraftDto>(await (who ?? Sam).Client.PutAsJsonAsync($"/api/v1/mail/drafts/{id ?? Guid.CreateVersion7()}", draft, Cancel));
    }

    public Task<HttpResponseMessage> PressSendAsync(DraftDto draft, int undoSeconds = 0, long? at = null, MailPerson? who = null) =>
        (who ?? Sam).Client.PostAsJsonAsync($"/api/v1/mail/drafts/{draft.Id}/send", new { version = draft.Version, undoSeconds, at }, Cancel);

    /// <summary>Presses Send and waits until the server is done with it.</summary>
    public async Task<DraftDto> SendsAsync(DraftDto draft, MailPerson? who = null)
    {
        await ReadAsync<SendStateDto>(await PressSendAsync(draft, who: who));
        await RunAsync();
        return draft;
    }

    public Task<HttpResponseMessage> TakeBackAsync(DraftDto draft) => Sam.Client.PostAsync($"/api/v1/mail/drafts/{draft.Id}/cancel", null, Cancel);

    public Task RunAsync() => Factory.Services.GetRequiredService<OutboxRunner>().RunDueAsync(Cancel);

    public async Task LaterAsync(TimeSpan time)
    {
        Factory.Time.Advance(time);
        await RunAsync();
        // Access tokens last 15 minutes.
        Sam.Client.DefaultRequestHeaders.Authorization = new("Bearer", (await Factory.SignInAsync("sam@example.com")).AccessToken);
        Owner.DefaultRequestHeaders.Authorization = new("Bearer", (await Factory.SignInAsync(MailFactory.OwnerEmail)).AccessToken);
    }

    public Task WatchAsync(bool everything = false) => Factory.Services.GetRequiredService<DomainWatch>().CheckAsync(everything, Cancel);

    public Task<MailMessage> RowAsync(Guid id) => Factory.WithDbAsync(db => db.Messages.AsNoTracking().SingleAsync(m => m.Id == id, Cancel));

    public Task<OutgoingMail> OutgoingAsync(Guid id) => Factory.WithDbAsync(db => db.Outgoing.AsNoTracking().SingleAsync(o => o.Id == id, Cancel));

    public async Task<string> FolderOfAsync(Guid id) => await Mail.FolderOfAsync(await RowAsync(id));

    /// <summary>An event from the provider, at the address it was told.</summary>
    public async Task<HttpResponseMessage> HearAsync(string provider, object body)
    {
        var url = new Uri(Senders.Hooks.Single(h => h.Provider == provider).Url);
        return await Factory.App().SendAsync(Senders.Event(provider, url.PathAndQuery, JsonSerializer.Serialize(body)), Cancel);
    }

    /// <summary>The same thing that happened, in each provider's own words.</summary>
    public async Task HappenedAsync(string provider, Guid sendId, string what, string address, string? words = null)
    {
        object body = provider switch
        {
            ProviderKinds.Resend => new
            {
                type = what switch { "delivered" => "email.delivered", "bounced" => "email.bounced", "delayed" => "email.delivery_delayed", _ => "email.complained" },
                data = new
                {
                    email_id = Senders.Sent[^1].Id,
                    message_id = "<changed@resend.example>",
                    to = new[] { address },
                    tags = new Dictionary<string, string> { ["runova_send"] = sendId.ToString("N") },
                    bounce = new { message = words, type = "Permanent", subType = "General" },
                },
            },
            ProviderKinds.SendGrid => new object[]
            {
                new Dictionary<string, object?>
                {
                    ["event"] = what switch { "delivered" => "delivered", "bounced" => "bounce", "delayed" => "deferred", _ => "spamreport" },
                    ["email"] = address,
                    ["reason"] = words,
                    ["sg_message_id"] = Senders.Sent[^1].Id + ".filter0001",
                    ["runova_send"] = sendId.ToString("N"),
                },
            },
            _ => new Dictionary<string, object?>
            {
                ["event"] = what switch { "delivered" => "delivered", "bounced" => "hard_bounce", "delayed" => "deferred", _ => "spam" },
                ["email"] = address,
                ["reason"] = words,
                ["message-id"] = Senders.Sent[^1].Id,
                ["tags"] = new[] { "runova-send-" + sendId.ToString("N") },
            },
        };
        Assert.Equal(System.Net.HttpStatusCode.NoContent, (await HearAsync(provider, body)).StatusCode);
    }

    public ValueTask DisposeAsync() => Cloudflare.DisposeAsync();
}
