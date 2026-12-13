using System.Text.Json;
using System.Text.Json.Serialization;

namespace Runova.Mail.Cloudflare;

// Cloudflare's own fields, as far as they are used. They are read and written in its snake_case.

internal sealed record CloudflareAccount(string Id, string? Name);

internal sealed record CloudflareZone(string Id, string Name, string Status, CloudflareAccount Account, IReadOnlyList<string>? NameServers)
{
    /// <summary>Its nameservers are Cloudflare's, so what is set up there counts.</summary>
    [JsonIgnore]
    public bool IsActive => Status == "active";
}

internal sealed record CloudflareRecord
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)]
    public string Id { get; init; } = null!;

    public required string Type { get; init; }

    public required string Name { get; init; }

    public required string Content { get; init; }

    /// <summary>1 lets Cloudflare choose.</summary>
    public int Ttl { get; init; } = 1;

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Priority { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public bool? Proxied { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Comment { get; init; }
}

/// <summary>Email Routing of a zone. <c>Status</c> is <c>ready</c> when its DNS records are right too.</summary>
internal sealed record CloudflareRouting(bool Enabled, string? Status);

/// <summary>
/// A rule of Email Routing. Its matchers and actions stay as Cloudflare sent them, so a rule can be
/// put back exactly as it was, with fields this server never heard of.
/// </summary>
internal sealed record RoutingRule
{
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Id { get; init; }

    public bool Enabled { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Name { get; init; }

    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Priority { get; init; }

    public JsonElement Matchers { get; init; }

    public JsonElement Actions { get; init; }

    public static RoutingRule ToWorker(string worker) => new()
    {
        Enabled = true,
        Name = "Runova Mail",
        Matchers = JsonSerializer.SerializeToElement(new[] { new { type = "all" } }),
        Actions = JsonSerializer.SerializeToElement(new[] { new { type = "worker", value = new[] { worker } } }),
    };

    /// <summary>The Worker it hands mail to, if it is on and does.</summary>
    [JsonIgnore]
    public string? Worker => Enabled ? ValuesOf(Actions, "worker").FirstOrDefault() : null;

    /// <summary>The addresses it is about.</summary>
    [JsonIgnore]
    public IReadOnlyList<string> Addresses => [.. ValuesOf(Matchers, "literal")];

    [JsonIgnore]
    public bool IsCatchAll => Items(Matchers).Any(matcher => TypeOf(matcher) == "all");

    /// <summary>It is on and does more than drop mail, so taking its place changes something for somebody.</summary>
    [JsonIgnore]
    public bool DoesSomething => Enabled && Items(Actions).Any(action => TypeOf(action) is "forward" or "worker");

    /// <summary>"forward to me@example.com" or "worker other-worker", to show somebody what is there now.</summary>
    [JsonIgnore]
    public string Summary => string.Join(", ", Items(Actions).Select(action =>
    {
        var type = TypeOf(action);
        var values = string.Join(", ", ValuesOf(Actions, type));
        return type == "forward" ? $"forward to {values}" : $"{type} {values}".Trim();
    }));

    private static JsonElement.ArrayEnumerator Items(JsonElement list) => list.ValueKind is JsonValueKind.Array ? list.EnumerateArray() : default;

    private static string TypeOf(JsonElement item) =>
        item.TryGetProperty("type", out var type) && type.ValueKind is JsonValueKind.String ? type.GetString()! : string.Empty;

    /// <summary>A value is a text in a matcher and a list of texts in an action.</summary>
    private static IEnumerable<string> ValuesOf(JsonElement list, string type) => Items(list)
        .Where(item => TypeOf(item) == type && item.TryGetProperty("value", out _))
        .Select(item => item.GetProperty("value"))
        .SelectMany(value => value.ValueKind switch
        {
            JsonValueKind.String => [value.GetString()!],
            JsonValueKind.Array => value.EnumerateArray().Where(v => v.ValueKind is JsonValueKind.String).Select(v => v.GetString()!),
            _ => (IEnumerable<string>)[],
        });
}

internal sealed record CloudflareTunnel(string Id, string Name, string? Status, DateTimeOffset? DeletedAt);

/// <summary>One of the Worker's settings. A secret's text never comes back.</summary>
internal sealed record WorkerBinding(string Type, string Name, [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Text);
