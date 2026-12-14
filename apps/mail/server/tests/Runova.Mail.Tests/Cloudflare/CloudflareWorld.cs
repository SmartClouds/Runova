using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Cloudflare;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>An owner at a server whose Cloudflare account is the fake one.</summary>
internal sealed class CloudflareWorld : IAsyncDisposable
{
    public MailWorld Mail { get; } = new();

    public MailFactory Factory => Mail.Factory;

    public FakeCloudflare Fake => Factory.Cloudflare;

    public HttpClient Owner { get; private set; } = null!;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <param name="ready">Connected, and on mail.example.com.</param>
    public static async Task<CloudflareWorld> StartAsync(bool ready = true)
    {
        var world = new CloudflareWorld();
        (world.Owner, _) = await world.Factory.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner);
        if (ready)
        {
            world.Fake.AddZone("example.com");
            await world.ConnectAsync();
            await OkAsync(await world.SetAddressAsync("mail.example.com"));
        }

        return world;
    }

    public async Task ConnectAsync() =>
        await OkAsync(await Owner.PutAsJsonAsync("/api/v1/admin/cloudflare/token", new { token = FakeCloudflare.Token }, Cancel));

    public Task<HttpResponseMessage> SetAddressAsync(string hostname, params string[] replace) =>
        Owner.PutAsJsonAsync("/api/v1/admin/address", new { hostname, replace }, Cancel);

    public Task<HttpResponseMessage> RemoveAddressAsync() => Owner.DeleteAsync("/api/v1/admin/address", Cancel);

    public Task<HttpResponseMessage> AddAsync(string name, params string[] replace) =>
        Owner.PostAsJsonAsync("/api/v1/admin/domains", new { name, replace }, Cancel);

    public async Task<DomainDto> AddedAsync(string name, params string[] replace)
    {
        var response = await AddAsync(name, replace);
        await OkAsync(response);
        return (await response.Content.ReadFromJsonAsync<DomainDto>(Cancel))!;
    }

    public Task<HttpResponseMessage> RemoveAsync(DomainDto domain, string query = "") =>
        Owner.DeleteAsync($"/api/v1/admin/domains/{domain.Id}{query}", Cancel);

    public async Task<DomainListDto> DomainsAsync() => (await Owner.GetFromJsonAsync<DomainListDto>("/api/v1/admin/domains", Cancel))!;

    public async Task<DomainDto> DomainAsync(string name) => (await DomainsAsync()).Domains.Single(d => d.Name == name);

    public async Task<CloudflareStatusDto> StatusAsync() => (await Owner.GetFromJsonAsync<CloudflareStatusDto>("/api/v1/admin/cloudflare", Cancel))!;

    public static async Task OkAsync(HttpResponseMessage response) =>
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(Cancel));

    /// <summary>The kinds of things that are in the way, and what each one is.</summary>
    public static async Task<Dictionary<string, string[]>> ConflictsAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>(Cancel);
        Assert.EndsWith("/in-use", body.GetProperty("type").GetString(), StringComparison.Ordinal);
        return body.GetProperty("conflicts").EnumerateArray().ToDictionary(
            c => c.GetProperty("kind").GetString()!, c => c.GetProperty("details").EnumerateArray().Select(d => d.GetString()!).ToArray());
    }

    /// <summary>Hands a message over as the Worker does.</summary>
    public Task<HttpResponseMessage> IngestAsync(byte[] raw, string to) => IngestAsync(Factory, Factory.App(), raw, "kim@example.org", to);

    public static async Task<HttpResponseMessage> IngestAsync(MailFactory factory, HttpClient client, byte[] raw, string from, string to)
    {
        var secret = await factory.Services.GetRequiredService<IngestSecret>().ReadOrMakeAsync(Cancel);
        var time = factory.Time.GetUtcNow().ToUnixTimeMilliseconds().ToString(CultureInfo.InvariantCulture);
        var (nonce, size) = (Guid.NewGuid().ToString("N"), raw.Length.ToString(CultureInfo.InvariantCulture));
        var text = string.Join('\n', "v1", time, nonce, size, from, to);
        var request = new HttpRequestMessage(HttpMethod.Post, "/ingest") { Content = new ByteArrayContent(raw) };
        request.Headers.Add("X-Mail-Time", time);
        request.Headers.Add("X-Mail-Nonce", nonce);
        request.Headers.Add("X-Mail-Size", size);
        request.Headers.Add("X-Mail-From", Uri.EscapeDataString(from));
        request.Headers.Add("X-Mail-To", Uri.EscapeDataString(to));
        request.Headers.Add("X-Mail-Signature", Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(text))));
        return await client.SendAsync(request, Cancel);
    }

    public ValueTask DisposeAsync() => Mail.DisposeAsync();
}
