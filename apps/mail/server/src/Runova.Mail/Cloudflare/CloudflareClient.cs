using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;

namespace Runova.Mail.Cloudflare;

internal enum CloudflareFault
{
    /// <summary>The server has no token.</summary>
    NotConnected,

    /// <summary>Cloudflare does not know the token, or it ran out or was taken back.</summary>
    BadToken,

    /// <summary>The token works, but not for this.</summary>
    MissingRight,
    NotFound,

    /// <summary>Too many calls. Later helps.</summary>
    Busy,
    Unreachable,

    /// <summary>Anything else it said no to, in its own words.</summary>
    Refused,
}

/// <summary>Cloudflare did not do it. The message is for an admin to read, and never has the token in it.</summary>
internal sealed class CloudflareException(CloudflareFault fault, string message, CloudflareRight? right = null) : Exception(message)
{
    public CloudflareFault Fault { get; } = fault;

    /// <summary>The right that is missing, when that is the fault.</summary>
    public CloudflareRight? Right { get; } = right;

    /// <summary>It may well work in a while without anybody doing something.</summary>
    public bool IsPassing => Fault is CloudflareFault.Busy or CloudflareFault.Unreachable;
}

/// <summary>The calls to Cloudflare's API that the mail server makes, with one token.</summary>
internal sealed class CloudflareClient(HttpClient http, string token, TimeProvider time)
{
    public static readonly Uri DefaultApi = new("https://api.cloudflare.com/client/v4/");

    private const int Tries = 4;
    private const int PageSize = 50;
    private const int MaxPages = 200;
    private const int MaxWords = 200;

    private static readonly TimeSpan _longestWait = TimeSpan.FromSeconds(20);

    private static readonly JsonSerializerOptions _json = new(JsonSerializerDefaults.Web)
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
    };

    /// <summary>How far Cloudflare's clock was ahead of this server's at the last answer.</summary>
    public TimeSpan? ClockAhead { get; private set; }

    public Task<IReadOnlyList<CloudflareZone>> ZonesAsync(CancellationToken cancellationToken) =>
        ListAsync<CloudflareZone>("zones", CloudflareRights.Zones, cancellationToken);

    /// <summary>
    /// The zone with exactly this name, or null when the token cannot see one. A domain that moves from
    /// one account to another is in both for a while, and the one that is active answers for it.
    /// </summary>
    public async Task<CloudflareZone?> ZoneAsync(string name, CancellationToken cancellationToken) =>
        (await ListAsync<CloudflareZone>($"zones?name={Uri.EscapeDataString(name)}", CloudflareRights.Zones, cancellationToken))
            .Where(zone => zone.Name == name).OrderByDescending(zone => zone.IsActive).FirstOrDefault();

    public async Task<IReadOnlyList<CloudflareRecord>> RecordsAsync(string zone, string name, string? type, CancellationToken cancellationToken)
    {
        var filter = type is null ? string.Empty : $"&type={Uri.EscapeDataString(type)}";
        var records = await ListAsync<CloudflareRecord>(
            $"{Zone(zone)}/dns_records?name={Uri.EscapeDataString(name)}{filter}", CloudflareRights.Dns, cancellationToken);
        // Some of these get removed, so it is checked here too that they are the ones that were asked for.
        return [.. records
            .Where(record => string.Equals(record.Name, name, StringComparison.OrdinalIgnoreCase) && (type is null || record.Type == type))
            .Select(record => record.Type == "TXT" ? record with { Content = Unquoted(record.Content) } : record)];
    }

    public Task<CloudflareRecord> AddRecordAsync(string zone, CloudflareRecord record, CancellationToken cancellationToken) =>
        SendAsync<CloudflareRecord>(HttpMethod.Post, $"{Zone(zone)}/dns_records", CloudflareRights.Dns, () => Json(record), cancellationToken);

    public Task ChangeRecordAsync(string zone, string id, string content, CancellationToken cancellationToken, bool? proxied = null) =>
        SendAsync<JsonElement>(
            HttpMethod.Patch, $"{Zone(zone)}/dns_records/{Uri.EscapeDataString(id)}", CloudflareRights.Dns,
            () => proxied is { } through ? Json(new { content, proxied = through }) : Json(new { content }), cancellationToken);

    public Task RemoveRecordAsync(string zone, string id, CancellationToken cancellationToken) =>
        GoneAsync(SendAsync<JsonElement>(
            HttpMethod.Delete, $"{Zone(zone)}/dns_records/{Uri.EscapeDataString(id)}", CloudflareRights.Dns, null, cancellationToken));

    public Task<CloudflareRouting> RoutingAsync(string zone, CancellationToken cancellationToken) =>
        SendAsync<CloudflareRouting>(HttpMethod.Get, $"{Zone(zone)}/email/routing", CloudflareRights.Settings, null, cancellationToken);

    /// <summary>Turns Email Routing on, with its DNS records. Cloudflare refuses while other MX records are there.</summary>
    public Task TurnRoutingOnAsync(string zone, CancellationToken cancellationToken) =>
        SendAsync<JsonElement>(HttpMethod.Post, $"{Zone(zone)}/email/routing/dns", CloudflareRights.Settings, () => Json(new { }), cancellationToken);

    public Task TurnRoutingOffAsync(string zone, CancellationToken cancellationToken) =>
        SendAsync<JsonElement>(HttpMethod.Delete, $"{Zone(zone)}/email/routing/dns", CloudflareRights.Settings, null, cancellationToken);

    /// <summary>Email Routing locks the records it made. This lets them be changed.</summary>
    public Task UnlockRoutingRecordsAsync(string zone, CancellationToken cancellationToken) =>
        SendAsync<JsonElement>(HttpMethod.Patch, $"{Zone(zone)}/email/routing/dns", CloudflareRights.Settings, () => Json(new { }), cancellationToken);

    public Task<RoutingRule> CatchAllAsync(string zone, CancellationToken cancellationToken) =>
        SendAsync<RoutingRule>(HttpMethod.Get, $"{Zone(zone)}/email/routing/rules/catch_all", CloudflareRights.Routing, null, cancellationToken);

    public Task SetCatchAllAsync(string zone, RoutingRule rule, CancellationToken cancellationToken) =>
        SendAsync<JsonElement>(
            HttpMethod.Put, $"{Zone(zone)}/email/routing/rules/catch_all", CloudflareRights.Routing,
            () => Json(rule with { Id = null, Priority = null }), cancellationToken);

    /// <summary>The rules for single addresses. They win over the catch-all.</summary>
    public async Task<IReadOnlyList<RoutingRule>> RulesAsync(string zone, CancellationToken cancellationToken) =>
        [.. (await ListAsync<RoutingRule>($"{Zone(zone)}/email/routing/rules", CloudflareRights.Routing, cancellationToken)).Where(rule => !rule.IsCatchAll)];

    /// <summary>Puts a rule as it was given. One that is gone meanwhile stays gone.</summary>
    public Task SetRuleAsync(string zone, RoutingRule rule, CancellationToken cancellationToken) =>
        GoneAsync(SendAsync<JsonElement>(
            HttpMethod.Put, $"{Zone(zone)}/email/routing/rules/{Uri.EscapeDataString(rule.Id ?? throw new ArgumentException("The rule has no id.", nameof(rule)))}",
            CloudflareRights.Routing, () => Json(rule with { Id = null }), cancellationToken));

    public Task<IReadOnlyList<CloudflareTunnel>> TunnelsAsync(string account, string name, CancellationToken cancellationToken) =>
        ListAsync<CloudflareTunnel>(
            $"{Account(account)}/cfd_tunnel?is_deleted=false&name={Uri.EscapeDataString(name)}", CloudflareRights.Tunnel, cancellationToken);

    /// <summary>The tunnel, or null when it was deleted.</summary>
    public async Task<CloudflareTunnel?> TunnelAsync(string account, string id, CancellationToken cancellationToken)
    {
        try
        {
            var tunnel = await SendAsync<CloudflareTunnel>(
                HttpMethod.Get, $"{Account(account)}/cfd_tunnel/{Uri.EscapeDataString(id)}", CloudflareRights.Tunnel, null, cancellationToken);
            return tunnel.DeletedAt is null ? tunnel : null;
        }
        catch (CloudflareException error) when (error.Fault is CloudflareFault.NotFound)
        {
            return null;
        }
    }

    public Task<CloudflareTunnel> MakeTunnelAsync(string account, string name, CancellationToken cancellationToken) =>
        SendAsync<CloudflareTunnel>(
            HttpMethod.Post, $"{Account(account)}/cfd_tunnel", CloudflareRights.Tunnel,
            () => Json(new { name, config_src = "cloudflare" }), cancellationToken);

    /// <summary>What cloudflared signs in with.</summary>
    public Task<string> TunnelTokenAsync(string account, string id, CancellationToken cancellationToken) =>
        SendAsync<string>(HttpMethod.Get, $"{Account(account)}/cfd_tunnel/{Uri.EscapeDataString(id)}/token", CloudflareRights.Tunnel, null, cancellationToken);

    /// <summary>Sends one hostname to a local address, and answers 404 for any other.</summary>
    public Task RouteTunnelAsync(string account, string id, string hostname, Uri to, CancellationToken cancellationToken) =>
        SendAsync<JsonElement>(
            HttpMethod.Put, $"{Account(account)}/cfd_tunnel/{Uri.EscapeDataString(id)}/configurations", CloudflareRights.Tunnel,
            () => Json(new { config = new { ingress = new object[] { new { hostname, service = to.GetLeftPart(UriPartial.Authority) }, new { service = "http_status:404" } } } }),
            cancellationToken);

    public async Task RemoveTunnelAsync(string account, string id, CancellationToken cancellationToken)
    {
        var tunnel = $"{Account(account)}/cfd_tunnel/{Uri.EscapeDataString(id)}";
        // One that still has connections cannot be deleted, and Cloudflare notices late that they ended.
        await GoneAsync(SendAsync<JsonElement>(HttpMethod.Delete, $"{tunnel}/connections", CloudflareRights.Tunnel, null, cancellationToken));
        await GoneAsync(SendAsync<JsonElement>(HttpMethod.Delete, tunnel, CloudflareRights.Tunnel, null, cancellationToken));
    }

    public Task PutWorkerAsync(string account, string name, string script, IReadOnlyList<WorkerBinding> bindings, CancellationToken cancellationToken) =>
        SendAsync<JsonElement>(
            HttpMethod.Put, $"{Account(account)}/workers/scripts/{Uri.EscapeDataString(name)}", CloudflareRights.Workers,
            () =>
            {
                const string Module = "worker.mjs";
                var code = new StringContent(script, Encoding.UTF8);
                code.Headers.ContentType = new MediaTypeHeaderValue("application/javascript+module");
                return new MultipartFormDataContent
                {
                    { Json(new { main_module = Module, compatibility_date = "2026-08-01", bindings, observability = new { enabled = false } }), "metadata" },
                    { code, Module, Module },
                };
            },
            cancellationToken);

    /// <summary>What the Worker was given, or null when it is not there.</summary>
    public async Task<IReadOnlyList<WorkerBinding>?> WorkerBindingsAsync(string account, string name, CancellationToken cancellationToken)
    {
        try
        {
            var settings = await SendAsync<JsonElement>(
                HttpMethod.Get, $"{Account(account)}/workers/scripts/{Uri.EscapeDataString(name)}/settings", CloudflareRights.Workers, null, cancellationToken);
            return settings.TryGetProperty("bindings", out var bindings) ? bindings.Deserialize<IReadOnlyList<WorkerBinding>>(_json)! : [];
        }
        catch (CloudflareException error) when (error.Fault is CloudflareFault.NotFound)
        {
            return null;
        }
    }

    public Task RemoveWorkerAsync(string account, string name, CancellationToken cancellationToken) =>
        GoneAsync(SendAsync<JsonElement>(
            HttpMethod.Delete, $"{Account(account)}/workers/scripts/{Uri.EscapeDataString(name)}", CloudflareRights.Workers, null, cancellationToken));

    /// <summary>Printable and without spaces, so it cannot break out of its header.</summary>
    public static bool LooksLikeToken(string? token) => token is { Length: >= 20 and <= 512 } && token.All(c => c is > ' ' and <= '~');

    private static string Zone(string id) => "zones/" + Uri.EscapeDataString(id);

    private static string Account(string id) => "accounts/" + Uri.EscapeDataString(id);

    private static StringContent Json<T>(T body) => new(JsonSerializer.Serialize(body, _json), Encoding.UTF8, "application/json");

    private static string Unquoted(string content) =>
        content.Length >= 2 && content[0] == '"' && content[^1] == '"' ? content[1..^1].Replace("\" \"", string.Empty, StringComparison.Ordinal) : content;

    /// <summary>Removing something that is not there is done already.</summary>
    private static async Task GoneAsync(Task removing)
    {
        try
        {
            await removing;
        }
        catch (CloudflareException error) when (error.Fault is CloudflareFault.NotFound)
        {
        }
    }

    private async Task<IReadOnlyList<T>> ListAsync<T>(string path, CloudflareRight right, CancellationToken cancellationToken)
    {
        var all = new List<T>();
        var join = path.Contains('?', StringComparison.Ordinal) ? '&' : '?';
        for (var page = 1; page <= MaxPages; page++)
        {
            var answer = await CallAsync(
                HttpMethod.Get, string.Create(CultureInfo.InvariantCulture, $"{path}{join}page={page}&per_page={PageSize}"), right, null, cancellationToken);
            var items = Read<List<T>>(answer);
            all.AddRange(items);
            if (items.Count < PageSize)
            {
                break;
            }
        }

        return all;
    }

    private async Task<T> SendAsync<T>(HttpMethod method, string path, CloudflareRight right, Func<HttpContent>? body, CancellationToken cancellationToken) =>
        Read<T>(await CallAsync(method, path, right, body, cancellationToken));

    private static T Read<T>(JsonElement result)
    {
        try
        {
            return result.Deserialize<T>(_json) ?? throw new JsonException();
        }
        catch (JsonException)
        {
            throw new CloudflareException(CloudflareFault.Refused, "Cloudflare answered with something this server does not understand.");
        }
    }

    private async Task<JsonElement> CallAsync(HttpMethod method, string path, CloudflareRight right, Func<HttpContent>? body, CancellationToken cancellationToken)
    {
        if (!LooksLikeToken(token))
        {
            throw new CloudflareException(CloudflareFault.BadToken, "That is not a Cloudflare API token.");
        }

        for (var tried = 1; ; tried++)
        {
            CloudflareException failed;
            TimeSpan? wait = null;
            // A lost answer to a POST may mean it was done, so only a 429 makes it go again.
            var repeatable = method != HttpMethod.Post;
            try
            {
                using var request = new HttpRequestMessage(method, new Uri(http.BaseAddress ?? DefaultApi, path)) { Content = body?.Invoke() };
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                using var response = await http.SendAsync(request, cancellationToken);
                ClockAhead = response.Headers.Date is { } date ? date - time.GetUtcNow() : ClockAhead;
                if (await ResultAsync(response, cancellationToken) is { } result)
                {
                    return result;
                }

                failed = await FaultAsync(response, right, cancellationToken);
                repeatable |= failed.Fault is CloudflareFault.Busy;
                wait = response.Headers.RetryAfter?.Delta;
            }
            catch (HttpRequestException)
            {
                failed = new CloudflareException(CloudflareFault.Unreachable, "Cloudflare cannot be reached from this server right now.");
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                failed = new CloudflareException(CloudflareFault.Unreachable, "Cloudflare took too long to answer.");
            }

            var pause = wait ?? TimeSpan.FromSeconds(Math.Pow(2, tried - 1));
            if (!failed.IsPassing || !repeatable || tried == Tries || pause > _longestWait)
            {
                throw failed;
            }

            await Task.Delay(pause, time, cancellationToken);
        }
    }

    private static async Task<JsonElement?> ResultAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        if (!response.IsSuccessStatusCode || await EnvelopeAsync(response, cancellationToken) is not { ValueKind: JsonValueKind.Object } envelope
            || !envelope.TryGetProperty("success", out var success) || success.ValueKind is not JsonValueKind.True)
        {
            return null;
        }

        return envelope.TryGetProperty("result", out var result) ? result : default(JsonElement);
    }

    private static async Task<CloudflareException> FaultAsync(HttpResponseMessage response, CloudflareRight right, CancellationToken cancellationToken)
    {
        var errors = await EnvelopeAsync(response, cancellationToken) is { ValueKind: JsonValueKind.Object } envelope
            && envelope.TryGetProperty("errors", out var list) && list.ValueKind is JsonValueKind.Array
                ? list.EnumerateArray().Where(error => error.ValueKind is JsonValueKind.Object).ToList()
                : [];
        var words = string.Join("; ", errors.Take(3).Select(error =>
            $"{Clean(error.TryGetProperty("message", out var message) ? message.ToString() : "No reason given")} (code {Clean(error.TryGetProperty("code", out var code) ? code.ToString() : "?")})"));
        if (words.Length == 0)
        {
            words = string.Create(CultureInfo.InvariantCulture, $"status {(int)response.StatusCode}");
        }

        return response.StatusCode switch
        {
            // Cloudflare says 403 both for a token it does not know and for a right the token does not have.
            HttpStatusCode.Unauthorized => Bad(),
            HttpStatusCode.Forbidden or HttpStatusCode.BadRequest when words.Contains("Invalid access token", StringComparison.OrdinalIgnoreCase)
                || words.Contains("Invalid API Token", StringComparison.OrdinalIgnoreCase)
                || words.Contains("Invalid request headers", StringComparison.OrdinalIgnoreCase) => Bad(),
            HttpStatusCode.Forbidden => new(
                CloudflareFault.MissingRight, $"The Cloudflare token may not {right.Can}. Give it the permission {right.Label}. Cloudflare said: {words}", right),
            HttpStatusCode.NotFound => new(CloudflareFault.NotFound, $"Cloudflare does not have it: {words}"),
            HttpStatusCode.TooManyRequests => new(CloudflareFault.Busy, "Cloudflare asked to wait, because too many calls were made. Try again in a few minutes."),
            >= HttpStatusCode.InternalServerError => new(CloudflareFault.Unreachable, $"Cloudflare has trouble of its own right now: {words}"),
            _ => new(CloudflareFault.Refused, $"Cloudflare said no: {words}"),
        };

        CloudflareException Bad() => new(CloudflareFault.BadToken, $"Cloudflare does not accept the token. It may have run out or been deleted. Cloudflare said: {words}");
    }

    private static async Task<JsonElement?> EnvelopeAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        try
        {
            await response.Content.LoadIntoBufferAsync(cancellationToken);
            return await JsonSerializer.DeserializeAsync<JsonElement>(await response.Content.ReadAsStreamAsync(cancellationToken), _json, cancellationToken);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static string Clean(string text)
    {
        var clean = new string([.. text.Select(c => char.IsControl(c) ? ' ' : c)]);
        return clean.Length <= MaxWords ? clean : clean[..MaxWords] + "...";
    }
}
