using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;

namespace Runova.Mail.Cloudflare;

/// <summary>
/// Lets one change at Cloudflare happen at a time. Each looks first and acts on what it saw, so two
/// at once could undo each other.
/// </summary>
internal sealed class CloudflareGate : IDisposable
{
    private readonly SemaphoreSlim _one = new(1, 1);

    public async Task<IDisposable> EnterAsync(CancellationToken cancellationToken)
    {
        await _one.WaitAsync(cancellationToken);
        return new Place(_one);
    }

    public void Dispose() => _one.Dispose();

    private sealed class Place(SemaphoreSlim one) : IDisposable
    {
        private SemaphoreSlim? _one = one;

        public void Dispose() => Interlocked.Exchange(ref _one, null)?.Release();
    }
}

/// <summary>The Cloudflare token: checking it, keeping it, and making calls with it.</summary>
internal sealed class CloudflareAccess(IHttpClientFactory clients, ServerSecrets secrets, TimeProvider time, IConfiguration configuration)
{
    public const string HttpName = "cloudflare";

    /// <summary>Another address for Cloudflare's API. Only tests of the whole server set it.</summary>
    public const string ApiKey = "Mail:CloudflareApi";

    private const string TokenName = "cloudflare.token";

    /// <summary>
    /// Cloudflare's page for making a token, with these rights chosen. A key the page does not know is
    /// left out by it, and the check after pasting asks for what is missing.
    /// </summary>
    public static string TokenPage { get; } = "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=" + Uri.EscapeDataString(JsonSerializer.Serialize(new[]
    {
        new { key = "zone", type = "read" },
        new { key = "dns", type = "edit" },
        new { key = "email_routing_rule", type = "edit" },
        new { key = "zone_settings", type = "edit" },
        new { key = "workers_scripts", type = "edit" },
        new { key = "argotunnel", type = "edit" },
    })) + "&accountId=*&zoneId=all&name=Runova%20Mail";

    public async Task<bool> IsConnectedAsync(CancellationToken cancellationToken) => await secrets.ReadAsync(TokenName, cancellationToken) is not null;

    /// <exception cref="CloudflareException">There is no token.</exception>
    public async Task<CloudflareClient> OpenAsync(CancellationToken cancellationToken) =>
        Client(await secrets.ReadAsync(TokenName, cancellationToken)
            ?? throw new CloudflareException(CloudflareFault.NotConnected, "Connect Cloudflare first."));

    public Task ForgetAsync(CancellationToken cancellationToken) => secrets.ForgetAsync(TokenName, cancellationToken);

    /// <summary>Keeps a token that works and has every right, or says what is wrong with it.</summary>
    public async Task<ProblemHttpResult?> ConnectAsync(string? token, CancellationToken cancellationToken)
    {
        var trimmed = token?.Trim() ?? string.Empty;
        var client = Client(trimmed);
        try
        {
            var missing = await MissingRightsAsync(client, cancellationToken);
            if (missing.Count > 0)
            {
                var words = "The token needs more permissions: " + string.Join(", ", missing.Select(right => right.Label)) + ".";
                return Problems.Of(Problems.ValidationFailed, words, new Dictionary<string, object?>
                {
                    ["errors"] = new Dictionary<string, string[]> { ["token"] = [words] },
                    ["missingRights"] = missing.Select(right => right.Id).ToArray(),
                });
            }
        }
        catch (CloudflareException error) when (error.Fault is CloudflareFault.BadToken)
        {
            return Problems.Invalid("token", error.Message);
        }

        await secrets.WriteAsync(TokenName, trimmed, cancellationToken);
        return null;
    }

    /// <summary>
    /// Reads something behind each right, once for every account. Cloudflare does not tell a token what
    /// it may do, so a right to read where one to write is needed only shows later, at the change itself.
    /// </summary>
    private static async Task<List<CloudflareRight>> MissingRightsAsync(CloudflareClient client, CancellationToken cancellationToken)
    {
        var missing = new HashSet<CloudflareRight>();
        async Task TryAsync(Func<Task> read)
        {
            try
            {
                await read();
            }
            catch (CloudflareException error) when (error is { Fault: CloudflareFault.MissingRight, Right: { } right })
            {
                missing.Add(right);
            }
        }

        IReadOnlyList<CloudflareZone> zones = [];
        await TryAsync(async () => zones = await client.ZonesAsync(cancellationToken));
        foreach (var zone in zones.OrderByDescending(zone => zone.IsActive).DistinctBy(zone => zone.Account.Id))
        {
            await TryAsync(() => client.RecordsAsync(zone.Id, zone.Name, "MX", cancellationToken));
            await TryAsync(() => client.CatchAllAsync(zone.Id, cancellationToken));
            await TryAsync(() => client.RoutingAsync(zone.Id, cancellationToken));
            await TryAsync(() => client.WorkerBindingsAsync(zone.Account.Id, "runova-mail", cancellationToken));
            await TryAsync(() => client.TunnelsAsync(zone.Account.Id, "runova-mail", cancellationToken));
        }

        return [.. CloudflareRights.All.Where(missing.Contains)];
    }

    private CloudflareClient Client(string token)
    {
        var http = clients.CreateClient(HttpName);
        http.BaseAddress = configuration[ApiKey] is { Length: > 0 } other ? new Uri(other) : CloudflareClient.DefaultApi;
        return new CloudflareClient(http, token, time);
    }
}

/// <summary>What this server made at Cloudflare for itself.</summary>
internal static class CloudflareSetups
{
    /// <summary>The one row, made the first time, and tracked.</summary>
    public static async Task<CloudflareSetup> CloudflareSetupAsync(this MailDbContext db, CancellationToken cancellationToken)
    {
        if (await db.CloudflareSetups.SingleOrDefaultAsync(cancellationToken) is { } known)
        {
            return known;
        }

        var made = new CloudflareSetup { Tag = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(4)) };
        db.CloudflareSetups.Add(made);
        await db.SaveChangesAsync(cancellationToken);
        return made;
    }

    /// <summary>The name of its tunnel and of its Worker.</summary>
    public static string NameAtCloudflare(this CloudflareSetup setup) => "runova-mail-" + setup.Tag;

    public static string? Url(this CloudflareSetup setup) => setup.Hostname is { } hostname ? "https://" + hostname : null;
}
