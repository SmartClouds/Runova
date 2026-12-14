using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace Runova.Website.IntegrationTests.Infrastructure;

/// <summary>An owner's mail server and the phones that listen to it (E159), over the same routes they use.</summary>
internal static class TestMail
{
    public const string ClientId = "runova-mail";
    public const string Redirect = "com.runovahq.mail:/auth/callback";

    public sealed record Server(long Id, Guid ServerId, string Secret, HttpClient Client);

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    /// <summary>The row and the key the owner is shown.</summary>
    public static async Task<(JsonElement Row, string Key)> AddAsync(ApiClient owner, string name = "Home")
    {
        var added = await ApiClient.ReadJsonAsync(await owner.SendAsync(HttpMethod.Post, "/api/v1/mail-servers", new { name }), HttpStatusCode.Created);
        return (added.GetProperty("server"), added.GetProperty("key").GetString()!);
    }

    public static async Task<HttpResponseMessage> TradeAsync(WebsiteApiFactory factory, string? key) =>
        await factory.CreateClient().PostAsJsonAsync("/api/v1/mail-server-registrations", new { key }, Ct);

    /// <summary>A server that traded its key.</summary>
    public static async Task<Server> RegisterAsync(WebsiteApiFactory factory, ApiClient owner, string name = "Home")
    {
        var (row, key) = await AddAsync(owner, name);
        var traded = await ApiClient.ReadJsonAsync(await TradeAsync(factory, key), HttpStatusCode.Created);
        var secret = traded.GetProperty("secret").GetString()!;
        return new Server(row.GetProperty("id").GetInt64(), traded.GetProperty("serverId").GetGuid(), secret, TestPhones.BearerClient(factory, secret));
    }

    /// <summary>A phone with the mail app signed in, and its push token when there is one.</summary>
    public static async Task<TestPhones.Phone> PhoneAsync(WebsiteApiFactory factory, ApiClient browser, string? pushToken = "mail-token-1", string platform = "android")
    {
        var phone = await TestPhones.SignInAsync(factory, browser, platform, ClientId, Redirect);
        if (pushToken is not null)
        {
            var registered = await phone.Client.PutAsJsonAsync("/api/v1/accounts/me/push-devices/current", new { platform, pushToken }, Ct);
            Assert.Equal(HttpStatusCode.OK, registered.StatusCode);
        }

        return phone;
    }

    public static async Task<HttpResponseMessage> TrySubscribeAsync(HttpClient phone, Guid serverId, string? accountTag = "mailbox-1") =>
        await phone.PostAsJsonAsync("/api/v1/mail-subscriptions", new { serverId, accountTag }, Ct);

    public static async Task<Guid> SubscribeAsync(TestPhones.Phone phone, Server server, string accountTag = "mailbox-1") =>
        (await ApiClient.ReadJsonAsync(await TrySubscribeAsync(phone.Client, server.ServerId, accountTag), HttpStatusCode.OK)).GetProperty("id").GetGuid();

    public static async Task<HttpResponseMessage> TrySendAsync(Server server, object body) =>
        await server.Client.PostAsJsonAsync("/api/v1/mail-events", body, Ct);

    /// <summary>Tells of one new message, and gives back the subscriptions that are gone.</summary>
    public static async Task<IReadOnlyList<Guid>> SendAsync(Server server, string message, params Guid[] subscriptions)
    {
        var answer = await ApiClient.ReadJsonAsync(
            await TrySendAsync(server, new { events = subscriptions.Select(subscription => new { subscription, message }) }), HttpStatusCode.OK);
        return [.. answer.GetProperty("gone").EnumerateArray().Select(g => g.GetGuid())];
    }
}
