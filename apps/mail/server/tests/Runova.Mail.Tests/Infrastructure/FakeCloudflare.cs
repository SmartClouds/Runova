using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>
/// Cloudflare's API as far as the mail server uses it, with accounts, zones and records that change.
/// The paths, fields and error codes are those of Cloudflare's own SDK. It can be told to refuse or fail.
/// </summary>
internal sealed class FakeCloudflare(TimeProvider time) : HttpMessageHandler
{
    public const string Token = "cf-test-token-0123456789abcdefghij";
    public const string Account = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    private readonly Lock _lock = new();
    private int _ids;

    public sealed record Request(string Method, string Path, string Query, string Body);

    public sealed record Zone(string Id, string Name, string AccountId, string Status)
    {
        public List<JsonObject> Records { get; } = [];

        public List<JsonObject> Rules { get; } = [];

        public bool RoutingOn { get; set; }

        /// <summary>What Cloudflare thinks of the records while routing is on.</summary>
        public string RoutingStatus { get; set; } = "ready";

        public JsonObject CatchAll { get; set; } = CatchAllOf("drop", enabled: false);
    }

    public sealed record Tunnel(string Id, string Name, string AccountId)
    {
        public JsonNode? Ingress { get; set; }

        public int Connections { get; set; }
    }

    public sealed record Worker(string Script, JsonObject Metadata);

    public List<Zone> Zones { get; } = [];

    public List<Tunnel> Tunnels { get; } = [];

    public Dictionary<(string Account, string Name), Worker> Workers { get; } = [];

    public List<Request> Requests { get; } = [];

    /// <summary>Path parts the token has no right to, such as "dns_records".</summary>
    public HashSet<string> Forbidden { get; } = [];

    /// <summary>Answers to give before any real one, oldest first. A null means the connection breaks.</summary>
    public Queue<HttpResponseMessage?> Next { get; } = new();

    /// <summary>Breaks the call whose "METHOD path" has this text, once.</summary>
    public string? FailOnce { get; set; }

    /// <summary>How many such calls go through before that.</summary>
    public int FailAfter { get; set; }

    public TimeSpan ClockAhead { get; set; }

    public bool TokenWorks { get; set; } = true;

    /// <summary>Another token that works, such as one the desktop app made.</summary>
    public string? OtherToken { get; set; }

    public int Writes => Requests.Count(request => request.Method != "GET");

    public Zone AddZone(string name, string status = "active", string account = Account)
    {
        var zone = new Zone(NewId(), name, account, status);
        Zones.Add(zone);
        return zone;
    }

    public JsonObject AddRecord(Zone zone, string type, string name, string content, int? priority = null, bool proxied = false)
    {
        var record = new JsonObject { ["id"] = NewId(), ["type"] = type, ["name"] = name, ["content"] = content, ["ttl"] = 1, ["proxied"] = proxied };
        if (priority is { } value)
        {
            record["priority"] = value;
        }

        zone.Records.Add(record);
        return record;
    }

    /// <summary>What the zone holds, such as "MX example.com 10 mx.google.com", in a fixed order.</summary>
    public static IReadOnlyList<string> Lines(Zone zone) =>
    [
        .. zone.Records.Select(r => string.Create(
            CultureInfo.InvariantCulture, $"{r["type"]} {r["name"]}{(r["priority"] is { } p ? $" {p}" : string.Empty)} {r["content"]}")).Order(StringComparer.Ordinal),
    ];

    public static JsonObject CatchAllOf(string type, bool enabled, string? value = null) => new()
    {
        ["id"] = "ca",
        ["enabled"] = enabled,
        ["name"] = "catch all",
        ["matchers"] = new JsonArray(new JsonObject { ["type"] = "all" }),
        ["actions"] = new JsonArray(value is null ? new JsonObject { ["type"] = type } : new JsonObject { ["type"] = type, ["value"] = new JsonArray(value) }),
    };

    public static JsonObject RuleOf(string id, string address, string forwardTo) => new()
    {
        ["id"] = id,
        ["tag"] = id,
        ["enabled"] = true,
        ["name"] = address,
        ["priority"] = 0,
        ["matchers"] = new JsonArray(new JsonObject { ["type"] = "literal", ["field"] = "to", ["value"] = address }),
        ["actions"] = new JsonArray(new JsonObject { ["type"] = "forward", ["value"] = new JsonArray(forwardTo) }),
    };

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? string.Empty : await request.Content.ReadAsStringAsync(cancellationToken);
        lock (_lock)
        {
            var path = request.RequestUri!.AbsolutePath["/client/v4/".Length..];
            Requests.Add(new Request(request.Method.Method, path, request.RequestUri.Query, body));
            if (FailOnce is { } part && $"{request.Method} {path}".Contains(part, StringComparison.Ordinal) && FailAfter-- <= 0)
            {
                (FailOnce, FailAfter) = (null, 0);
                return Error(HttpStatusCode.BadRequest, 1004, "It broke here.");
            }

            if (Next.TryDequeue(out var next))
            {
                return next ?? throw new HttpRequestException("The connection was closed.");
            }

            var answer = request.Headers.Authorization?.Parameter is not { } token || (token != Token && token != OtherToken) || !TokenWorks
                ? Error(HttpStatusCode.Forbidden, 9109, "Invalid access token")
                : Forbidden.Any(part => path.Contains(part, StringComparison.Ordinal))
                    ? Error(HttpStatusCode.Forbidden, 10000, "Authentication error")
                    : Answer(request, path, System.Web.HttpUtility.ParseQueryString(request.RequestUri.Query), body);
            answer.Headers.Date = time.GetUtcNow() + ClockAhead;
            return answer;
        }
    }

    public static HttpResponseMessage Error(HttpStatusCode status, int code, string message) => new(status)
    {
        Content = new StringContent(
            new JsonObject { ["success"] = false, ["errors"] = new JsonArray(new JsonObject { ["code"] = code, ["message"] = message }), ["result"] = null }.ToJsonString(),
            Encoding.UTF8, "application/json"),
    };

    private string NewId() => string.Create(CultureInfo.InvariantCulture, $"{Interlocked.Increment(ref _ids):x32}");

    private static HttpResponseMessage Ok(JsonNode? result, JsonObject? info = null)
    {
        var envelope = new JsonObject { ["success"] = true, ["errors"] = new JsonArray(), ["messages"] = new JsonArray(), ["result"] = result };
        if (info is not null)
        {
            envelope["result_info"] = info;
        }

        return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(envelope.ToJsonString(), Encoding.UTF8, "application/json") };
    }

    private static HttpResponseMessage Page(IEnumerable<JsonNode> all, System.Collections.Specialized.NameValueCollection query)
    {
        var items = all.Select(item => item.DeepClone()).ToArray();
        var size = int.Parse(query["per_page"] ?? "20", CultureInfo.InvariantCulture);
        var page = int.Parse(query["page"] ?? "1", CultureInfo.InvariantCulture);
        return Ok(new JsonArray([.. items.Skip((page - 1) * size).Take(size)]), new JsonObject
        {
            ["page"] = page,
            ["per_page"] = size,
            ["count"] = Math.Max(0, Math.Min(size, items.Length - ((page - 1) * size))),
            ["total_count"] = items.Length,
            ["total_pages"] = (items.Length + size - 1) / size,
        });
    }

    private HttpResponseMessage Answer(HttpRequestMessage request, string path, System.Collections.Specialized.NameValueCollection query, string body)
    {
        var parts = path.Split('/').Select(Uri.UnescapeDataString).ToArray();
        return parts switch
        {
            ["zones"] => Page(
                Zones.Where(z => query["name"] is not { } name || z.Name == name).Select(ZoneJson), query),
            ["zones", var id, .. var rest] => Zones.SingleOrDefault(z => z.Id == id) is { } zone
                ? AnswerZone(request.Method, zone, rest, query, body)
                : NotFound(),
            ["accounts", var account, "cfd_tunnel", .. var rest] => AnswerTunnel(request.Method, account, rest, query, body),
            ["accounts", var account, "workers", "scripts", .. var rest] => AnswerWorker(request, account, rest),
            _ => NotFound(),
        };
    }

    private static HttpResponseMessage NotFound() => Error(HttpStatusCode.NotFound, 7003, "Could not route to the path.");

    private JsonObject ZoneJson(Zone zone) => new()
    {
        ["id"] = zone.Id,
        ["name"] = zone.Name,
        ["status"] = zone.Status,
        ["name_servers"] = new JsonArray("ada.ns.cloudflare.com", "bob.ns.cloudflare.com"),
        ["account"] = new JsonObject { ["id"] = zone.AccountId, ["name"] = "Test account" },
    };

    private HttpResponseMessage AnswerZone(
        HttpMethod method, Zone zone, string[] rest, System.Collections.Specialized.NameValueCollection query, string body)
    {
        switch (method.Method, rest)
        {
            case ("GET", ["dns_records"]):
                return Page(
                    zone.Records.Where(r => (query["type"] is not { } type || (string)r["type"]! == type)
                        && (query["name"] is not { } name || string.Equals((string)r["name"]!, name, StringComparison.OrdinalIgnoreCase))),
                    query);
            case ("POST", ["dns_records"]):
                var made = JsonNode.Parse(body)!.AsObject();
                made["id"] = NewId();
                if ((string)made["type"]! == "CNAME" && zone.Records.Any(r => (string)r["name"]! == (string)made["name"]! && (string)r["type"]! is "A" or "AAAA" or "CNAME"))
                {
                    return Error(HttpStatusCode.BadRequest, 81053, "An A, AAAA, or CNAME record with that host already exists.");
                }

                zone.Records.Add(made);
                return Ok(made.DeepClone());
            case ("PATCH", ["dns_records", var id]) when zone.Records.SingleOrDefault(r => (string)r["id"]! == id) is { } record:
                if (record["locked"] is not null)
                {
                    return Error(HttpStatusCode.BadRequest, 89001, "The record is managed by Email Routing.");
                }

                foreach (var (name, value) in JsonNode.Parse(body)!.AsObject())
                {
                    record[name] = value?.DeepClone();
                }

                return Ok(record.DeepClone());
            case ("DELETE", ["dns_records", var id]) when zone.Records.SingleOrDefault(r => (string)r["id"]! == id) is { } record:
                if (record["locked"] is not null)
                {
                    return Error(HttpStatusCode.BadRequest, 89001, "The record is managed by Email Routing.");
                }

                zone.Records.Remove(record);
                return Ok(new JsonObject { ["id"] = id });
            case ("GET", ["email", "routing"]):
                return Ok(RoutingJson(zone));
            case ("GET", ["email", "routing", "dns"]):
                return Ok(new JsonArray([.. Needed(zone).Select(r => (JsonNode)r)]));
            case ("POST", ["email", "routing", "dns"]):
                if (zone.Records.Any(r => (string)r["type"]! == "MX" && (string)r["name"]! == zone.Name && !IsOurs(r)))
                {
                    return Error(HttpStatusCode.Conflict, 2021, "Your zone has MX records that conflict with Email Routing.");
                }

                foreach (var needed in Needed(zone).Where(n => !zone.Records.Any(r => Same(r, n))))
                {
                    needed["id"] = NewId();
                    needed["locked"] = true;
                    zone.Records.Add(needed);
                }

                zone.RoutingOn = true;
                return Ok(RoutingJson(zone));
            case ("PATCH", ["email", "routing", "dns"]):
                zone.Records.ForEach(r => r.Remove("locked"));
                return Ok(RoutingJson(zone));
            case ("DELETE", ["email", "routing", "dns"]):
                zone.Records.RemoveAll(IsOurs);
                zone.RoutingOn = false;
                return Ok(RoutingJson(zone));
            case ("GET", ["email", "routing", "rules"]):
                return Page(zone.Rules.Append(zone.CatchAll), query);
            case ("GET", ["email", "routing", "rules", "catch_all"]):
                return Ok(zone.CatchAll.DeepClone());
            case ("PUT", ["email", "routing", "rules", "catch_all"]):
                var wanted = JsonNode.Parse(body)!.AsObject();
                if (wanted["actions"]![0]!["type"]!.GetValue<string>() == "worker"
                    && !Workers.ContainsKey((zone.AccountId, wanted["actions"]![0]!["value"]![0]!.GetValue<string>())))
                {
                    return Error(HttpStatusCode.BadRequest, 2016, "The Worker does not exist.");
                }

                zone.CatchAll = wanted;
                zone.CatchAll["id"] = "ca";
                return Ok(zone.CatchAll.DeepClone());
            case ("PUT", ["email", "routing", "rules", var id]) when zone.Rules.FindIndex(r => (string)r["id"]! == id) is >= 0 and var at:
                zone.Rules[at] = JsonNode.Parse(body)!.AsObject();
                zone.Rules[at]["id"] = id;
                return Ok(zone.Rules[at].DeepClone());
            default:
                return NotFound();
        }
    }

    private static bool IsOurs(JsonObject record) =>
        record["content"]!.GetValue<string>().Contains(".mx.cloudflare.net", StringComparison.Ordinal)
        && (string)record["type"]! == "MX";

    private static bool Same(JsonObject one, JsonObject other) =>
        (string)one["type"]! == (string)other["type"]! && (string)one["name"]! == (string)other["name"]! && (string)one["content"]! == (string)other["content"]!;

    private static IEnumerable<JsonObject> Needed(Zone zone)
    {
        foreach (var (host, priority) in new[] { ("route1", 12), ("route2", 53), ("route3", 91) })
        {
            yield return new JsonObject { ["type"] = "MX", ["name"] = zone.Name, ["content"] = $"{host}.mx.cloudflare.net", ["priority"] = priority, ["ttl"] = 1 };
        }

        yield return new JsonObject { ["type"] = "TXT", ["name"] = zone.Name, ["content"] = "v=spf1 include:_spf.mx.cloudflare.net ~all", ["ttl"] = 1 };
    }

    private static JsonObject RoutingJson(Zone zone)
    {
        var right = zone.Records.Count(IsOurs) == 3 && zone.Records.Count(r => (string)r["type"]! == "MX" && (string)r["name"]! == zone.Name) == 3;
        return new()
        {
            ["id"] = "er" + zone.Id[2..],
            ["name"] = zone.Name,
            ["enabled"] = zone.RoutingOn,
            ["status"] = !zone.RoutingOn ? "unconfigured" : right ? zone.RoutingStatus : "misconfigured",
        };
    }

    private HttpResponseMessage AnswerTunnel(
        HttpMethod method, string account, string[] rest, System.Collections.Specialized.NameValueCollection query, string body)
    {
        JsonObject Json(Tunnel tunnel) => new()
        {
            ["id"] = tunnel.Id,
            ["name"] = tunnel.Name,
            ["status"] = tunnel.Connections > 0 ? "healthy" : "inactive",
            ["deleted_at"] = null,
        };
        var tunnel = rest.Length > 0 ? Tunnels.SingleOrDefault(t => t.AccountId == account && t.Id == rest[0]) : null;
        switch (method.Method, rest)
        {
            case ("GET", []):
                return Page(Tunnels.Where(t => t.AccountId == account && (query["name"] is not { } name || t.Name == name)).Select(Json), query);
            case ("POST", []):
                var wanted = JsonNode.Parse(body)!;
                if (Tunnels.Any(t => t.AccountId == account && t.Name == (string)wanted["name"]!))
                {
                    return Error(HttpStatusCode.Conflict, 1013, "You already have a tunnel with this name.");
                }

                tunnel = new Tunnel(Guid.NewGuid().ToString(), (string)wanted["name"]!, account);
                Tunnels.Add(tunnel);
                return Ok(Json(tunnel));
            case ("GET", [_]) when tunnel is not null:
                return Ok(Json(tunnel));
            case ("GET", [_, "token"]) when tunnel is not null:
                return Ok(JsonValue.Create(TokenOf(tunnel)));
            case ("GET", [_, "configurations"]) when tunnel is not null:
                return Ok(new JsonObject { ["config"] = new JsonObject { ["ingress"] = tunnel.Ingress?.DeepClone() } });
            case ("PUT", [_, "configurations"]) when tunnel is not null:
                tunnel.Ingress = JsonNode.Parse(body)!["config"]!["ingress"]!.DeepClone();
                return Ok(new JsonObject());
            case ("DELETE", [_]) when tunnel is not null:
                if (tunnel.Connections > 0)
                {
                    return Error(HttpStatusCode.BadRequest, 1022, "Cannot delete tunnel because it has active connections.");
                }

                Tunnels.Remove(tunnel);
                return Ok(Json(tunnel));
            case ("DELETE", [_, "connections"]) when tunnel is not null:
                tunnel.Connections = 0;
                return Ok(null);
            default:
                return Error(HttpStatusCode.NotFound, 1003, "Tunnel not found");
        }
    }

    public static string TokenOf(Tunnel tunnel) => Convert.ToBase64String(Encoding.UTF8.GetBytes(
        JsonSerializer.Serialize(new { a = tunnel.AccountId, t = tunnel.Id, s = "c2VjcmV0LW9mLXRoZS10dW5uZWw=" })));

    private HttpResponseMessage AnswerWorker(HttpRequestMessage request, string account, string[] rest)
    {
        switch (request.Method.Method, rest)
        {
            case ("GET", []):
                return Ok(new JsonArray([.. Workers.Keys.Where(k => k.Account == account).Select(k => (JsonNode)new JsonObject { ["id"] = k.Name })]));
            case ("PUT", [var name]):
                var form = (MultipartFormDataContent)request.Content!;
                string Part(string part) => form.Single(c => c.Headers.ContentDisposition!.Name!.Trim('"') == part).ReadAsStringAsync().GetAwaiter().GetResult();
                var metadata = JsonNode.Parse(Part("metadata"))!.AsObject();
                Workers[(account, name)] = new Worker(Part((string)metadata["main_module"]!), metadata);
                return Ok(new JsonObject { ["id"] = name });
            case ("GET", [var name, "settings"]) when Workers.TryGetValue((account, name), out var worker):
                var bindings = worker.Metadata["bindings"]!.DeepClone().AsArray();
                foreach (var binding in bindings.Where(b => (string)b!["type"]! == "secret_text"))
                {
                    binding!.AsObject().Remove("text");
                }

                return Ok(new JsonObject { ["bindings"] = bindings });
            case ("DELETE", [var name]) when Workers.ContainsKey((account, name)):
                if (Zones.Any(z => z.AccountId == account && (string?)z.CatchAll["actions"]![0]!["value"]?[0] == name) && request.RequestUri!.Query.Length == 0)
                {
                    return Error(HttpStatusCode.BadRequest, 10054, "The Worker is used by Email Routing.");
                }

                Workers.Remove((account, name));
                return Ok(null);
            default:
                return Error(HttpStatusCode.NotFound, 10007, "This Worker does not exist on your account.");
        }
    }
}
