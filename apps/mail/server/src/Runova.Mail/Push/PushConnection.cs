using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Security;

namespace Runova.Mail.Push;

/// <summary>What became of an attempt to connect. <c>Detail</c> is for the person who tried.</summary>
internal sealed record Connecting(bool Done, bool IsTheKey, string? Detail);

/// <summary>What runovahq.com said to some events.</summary>
internal enum PushAnswer
{
    Taken,

    /// <summary>It does not know this server any more.</summary>
    Unknown,

    /// <summary>It will never take them.</summary>
    Refused,

    /// <summary>Later it may.</summary>
    Failed,
}

/// <summary>
/// Everything this server says to runovahq.com about phones: a key for a secret, "there is something
/// new" with two random ids, and goodbye.
/// </summary>
internal sealed partial class PushConnection(
    IHttpClientFactory clients, IDbContextFactory<MailDbContext> contexts, ServerSecrets secrets, AuditLog audit, IConfiguration configuration, TimeProvider time)
{
    public const string HttpName = "runova";
    public const string SecretName = "runova-push";
    public const string SiteSetting = "Mail:RunovaSite";

    private const string DefaultSite = "https://runovahq.com";
    private const int MaxAnswerBytes = 64 * 1024;

    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web);

    private readonly Uri _site = Uri.TryCreate(configuration[SiteSetting], UriKind.Absolute, out var site) && site.Scheme == Uri.UriSchemeHttps ? site : new Uri(DefaultSite);

    private sealed record Traded(Guid? ServerId, string? Secret);

    private sealed record Event(Guid Subscription, string Message);

    private sealed record Taken(IReadOnlyList<Guid>? Gone);

    /// <summary>Where an owner makes a key.</summary>
    public string KeysPage => new Uri(_site, "/account/mail-servers").ToString();

    public string Host => _site.Host;

    public static void Add(IServiceCollection services)
    {
        services.AddHttpClient(HttpName, client =>
            {
                client.Timeout = TimeSpan.FromSeconds(20);
                client.MaxResponseContentBufferSize = MaxAnswerBytes;
                client.DefaultRequestHeaders.UserAgent.ParseAdd("runova-mail");
            })
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
        services.AddSingleton<PushConnection>();
    }

    /// <summary>Trades the key an owner made. What is connected now stays as it is when that fails.</summary>
    public async Task<Connecting> ConnectAsync(string? key, Guid? actor, CancellationToken cancellationToken)
    {
        key = key?.Trim();
        if (key is null || !KeyForm().IsMatch(key))
        {
            return new Connecting(false, IsTheKey: true, $"That is not a key. Make one at {KeysPage}.");
        }

        Traded? traded;
        try
        {
            using var response = await SendAsync(HttpMethod.Post, "/api/v1/mail-server-registrations", secret: null, new { key }, cancellationToken);
            if (response.StatusCode == HttpStatusCode.Unauthorized)
            {
                return new Connecting(false, IsTheKey: true, $"That key was used already, or is older than a day. Make a new one at {KeysPage}.");
            }

            traded = response.IsSuccessStatusCode ? await ReadAsync<Traded>(response, cancellationToken) : null;
        }
        catch (Exception error) when (IsNetwork(error, cancellationToken))
        {
            traded = null;
        }

        if (traded is not { ServerId: { } serverId, Secret: { Length: > 0 and <= 200 } secret } || !SecretForm().IsMatch(secret))
        {
            return new Connecting(false, IsTheKey: false, $"{Host} did not answer as it should. Try again in a few minutes.");
        }

        await secrets.WriteAsync(SecretName, secret, cancellationToken);
        await using (var db = await contexts.CreateDbContextAsync(cancellationToken))
        {
            await using var transaction = await db.BeginWriteAsync(cancellationToken);
            if (await db.PushServers.SingleOrDefaultAsync(cancellationToken) is not { } server)
            {
                server = new PushServer();
                db.PushServers.Add(server);
            }

            if (server.ServerId != serverId)
            {
                // The phones subscribed to another server, and have to do it again here.
                await db.PushSubscriptions.ExecuteDeleteAsync(cancellationToken);
                server.SentAt = null;
            }

            (server.ServerId, server.ConnectedAt, server.Problem) = (serverId, time.GetUtcNow().ToUnixTimeMilliseconds(), null);
            await db.SaveChangesAsync(cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        await audit.AppendAsync(new AuditEntry("push.connect", AuditResults.Success, actor, Host), cancellationToken);
        return new Connecting(true, IsTheKey: false, null);
    }

    /// <summary>Forgets the connection here, whether or not runovahq.com can be told.</summary>
    public async Task DisconnectAsync(Guid actor, CancellationToken cancellationToken)
    {
        if (await SecretAsync(cancellationToken) is { } secret)
        {
            try
            {
                using var _ = await SendAsync(HttpMethod.Delete, "/api/v1/mail-servers/current", secret, body: null, cancellationToken);
            }
            catch (Exception error) when (IsNetwork(error, cancellationToken))
            {
                // The owner still sees it on the account page, and can remove it there.
            }
        }

        await secrets.ForgetAsync(SecretName, cancellationToken);
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        await db.PushSubscriptions.ExecuteDeleteAsync(cancellationToken);
        await db.PushServers.ExecuteDeleteAsync(cancellationToken);
        await audit.AppendAsync(new AuditEntry("push.disconnect", AuditResults.Success, actor, Host), cancellationToken);
    }

    /// <summary>Says that there is something new for these phones, and learns which of them are gone.</summary>
    public async Task<(PushAnswer Answer, IReadOnlyList<Guid> Gone)> TellAsync(IEnumerable<PushSubscription> phones, CancellationToken cancellationToken)
    {
        if (await SecretAsync(cancellationToken) is not { } secret)
        {
            return (PushAnswer.Unknown, []);
        }

        try
        {
            var events = phones.Select(phone => new Event(phone.SubscriptionId, phone.MessageId!.Value.ToString("N")));
            using var response = await SendAsync(HttpMethod.Post, "/api/v1/mail-events", secret, new { events }, cancellationToken);
            return response.StatusCode switch
            {
                HttpStatusCode.OK => (PushAnswer.Taken, (await ReadAsync<Taken>(response, cancellationToken))?.Gone ?? []),
                HttpStatusCode.Unauthorized => (PushAnswer.Unknown, []),
                HttpStatusCode.BadRequest => (PushAnswer.Refused, []),
                _ => (PushAnswer.Failed, []),
            };
        }
        catch (Exception error) when (IsNetwork(error, cancellationToken))
        {
            return (PushAnswer.Failed, []);
        }
    }

    /// <summary>Null as well when it cannot be opened, which a new key repairs.</summary>
    private async Task<string?> SecretAsync(CancellationToken cancellationToken)
    {
        try
        {
            return await secrets.ReadAsync(SecretName, cancellationToken);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private async Task<HttpResponseMessage> SendAsync(HttpMethod method, string path, string? secret, object? body, CancellationToken cancellationToken)
    {
        using var client = clients.CreateClient(HttpName);
        using var request = new HttpRequestMessage(method, new Uri(_site, path));
        request.Headers.Authorization = secret is null ? null : new AuthenticationHeaderValue("Bearer", secret);
        request.Content = body is null ? null : JsonContent.Create(body, options: _json);
        return await client.SendAsync(request, cancellationToken);
    }

    /// <summary>Null when the answer is not what it should be, such as the page of a proxy.</summary>
    private static async Task<T?> ReadAsync<T>(HttpResponseMessage response, CancellationToken cancellationToken)
        where T : class
    {
        try
        {
            return JsonSerializer.Deserialize<T>(await response.Content.ReadAsStringAsync(cancellationToken), _json);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static bool IsNetwork(Exception error, CancellationToken cancellationToken) =>
        error is HttpRequestException || (error is OperationCanceledException && !cancellationToken.IsCancellationRequested);

    [GeneratedRegex(@"\Armk1\.[A-Za-z0-9_-]{20,100}\z", RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex KeyForm();

    [GeneratedRegex(@"\A[A-Za-z0-9._-]+\z", RegexOptions.CultureInvariant | RegexOptions.NonBacktracking)]
    private static partial Regex SecretForm();
}
