using System.Globalization;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Runova.ServerCore.Nginx;

namespace Runova.ServerCore.Waf;

/// <summary>One rule the firewall matched on a request, in the Core Rule Set's own words.</summary>
/// <param name="Data">What it matched, as ModSecurity wrote it: text the visitor sent, cut short.</param>
/// <param name="Paranoia">The paranoia level the rule belongs to, from its tags, when it says.</param>
internal sealed record FirewallRuleHit(int RuleId, string Message, string? Data, int? Paranoia);

/// <summary>
/// One entry of the firewall's audit log (T041): a request that tripped at least one rule.
/// Every text field is the visitor's, already capped and cleaned of control characters.
/// </summary>
/// <param name="EngineBlocks">The site was in Block mode when the request came.</param>
/// <param name="WouldBlock">The request scored over the blocking threshold, whatever the mode.</param>
/// <param name="Blocked">The firewall refused the request (403).</param>
/// <param name="AnomalyScore">The inbound anomaly score, when it went over the threshold.</param>
internal sealed record FirewallFinding(
    string SiteId,
    string RequestId,
    string Address,
    string Method,
    string Uri,
    string Path,
    string? Host,
    string? UserAgent,
    int Status,
    bool EngineBlocks,
    bool WouldBlock,
    bool Blocked,
    int? AnomalyScore,
    IReadOnlyList<FirewallRuleHit> Rules);

/// <summary>
/// Reads ModSecurity's JSON audit log, one line at a time. The log is written from what visitors
/// sent, so nothing in it is trusted: a line is read as bytes (broken UTF-8 becomes U+FFFD), parsed
/// with a depth limit, and only an entry named by one of our server blocks
/// (<c>modsecurity_transaction_id "&lt;site&gt;-$request_id"</c>) with a real client address is
/// taken. Fields are capped, control characters replaced, and rule ids read only from the
/// structured <c>details.ruleId</c>, never from text.
/// </summary>
internal static partial class FirewallAuditParser
{
    public const int MaxLineBytes = 64 * 1024;
    public const int MaxRules = 20;
    public const int MaxUriLength = 2048;
    public const int MaxHeaderLength = 512;
    public const int MaxMessageLength = 256;
    public const int MaxDataLength = 512;

    /// <summary>The Core Rule Set's inbound and outbound anomaly evaluation: over the threshold means blocked in Block mode.</summary>
    public const int InboundEvaluationRule = 949110;

    private const int OutboundEvaluationRule = 959100;

    private static readonly JsonDocumentOptions _options = new() { MaxDepth = 16, AllowTrailingCommas = false, CommentHandling = JsonCommentHandling.Disallow };

    public static FirewallFinding? Parse(ReadOnlySpan<byte> line)
    {
        if (line.Length > MaxLineBytes)
        {
            return null;
        }

        var text = Encoding.UTF8.GetString(line).Trim();
        if (text.Length == 0 || text[0] != '{')
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(text, _options);
            return Read(document.RootElement);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static FirewallFinding? Read(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object
            || !root.TryGetProperty("transaction", out var transaction)
            || transaction.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        if (Name(String(transaction, "unique_id")) is not var (siteId, requestId)
            || Address(String(transaction, "client_ip")) is not { } address)
        {
            return null;
        }

        var request = Object(transaction, "request");
        var uri = Clean(String(request, "uri") ?? string.Empty, MaxUriLength);
        var headers = Object(request, "headers");

        var rules = new List<FirewallRuleHit>();
        var wouldBlock = false;
        int? score = null;
        if (transaction.TryGetProperty("messages", out var messages) && messages.ValueKind == JsonValueKind.Array)
        {
            foreach (var message in messages.EnumerateArray())
            {
                if (message.ValueKind != JsonValueKind.Object
                    || Object(message, "details") is not { } details
                    || !int.TryParse(String(details, "ruleId"), NumberStyles.None, CultureInfo.InvariantCulture, out var ruleId)
                    || ruleId is < 1 or > 999_999)
                {
                    continue;
                }

                var said = Clean(String(message, "message") ?? string.Empty, MaxMessageLength);
                if (ruleId is InboundEvaluationRule or OutboundEvaluationRule)
                {
                    wouldBlock = true;
                    score ??= Score(said);
                    continue;
                }

                if (ruleId / 1000 is 949 or 959 or 980 || rules.Count >= MaxRules)
                {
                    continue;
                }

                var data = String(details, "data");
                rules.Add(new FirewallRuleHit(ruleId, said, string.IsNullOrEmpty(data) ? null : Clean(data, MaxDataLength), Paranoia(details)));
            }
        }

        if (rules.Count == 0 && !wouldBlock)
        {
            return null;
        }

        var engineBlocks = String(Object(transaction, "producer"), "secrules_engine") == "Enabled";
        var interrupted = transaction.TryGetProperty("is_interrupted", out var flag) && flag.ValueKind == JsonValueKind.True;
        return new FirewallFinding(
            siteId,
            requestId,
            address,
            Method(String(request, "method")),
            uri,
            PathOf(uri),
            Header(headers, "Host"),
            Header(headers, "User-Agent"),
            Status(Object(transaction, "response")),
            engineBlocks,
            wouldBlock,
            interrupted || (engineBlocks && wouldBlock),
            score,
            rules);
    }

    /// <summary>"&lt;site id&gt;-&lt;32 hex&gt;", as the renderer names every transaction of a firewall site.</summary>
    private static (string SiteId, string RequestId)? Name(string? uniqueId)
    {
        if (uniqueId is null)
        {
            return null;
        }

        var dash = uniqueId.LastIndexOf('-');
        if (dash <= 0)
        {
            return null;
        }

        var site = uniqueId[..dash];
        var request = uniqueId[(dash + 1)..];
        return NginxValidator.IsId(site) && RequestIdPattern().IsMatch(request) ? (site, request) : null;
    }

    /// <summary>A literal IPv4 (four decimal parts) or IPv6 address, written the usual way.</summary>
    private static string? Address(string? text)
    {
        if (string.IsNullOrEmpty(text) || text.Length > 64 || !IPAddress.TryParse(text, out var address))
        {
            return null;
        }

        var literal = text.Contains(':', StringComparison.Ordinal)
            || (text.Split('.') is { Length: 4 } parts && parts.All(part => part.Length is > 0 and <= 3 && part.All(char.IsAsciiDigit)));
        return literal ? address.ToString() : null;
    }

    private static string Method(string? method) =>
        method is { Length: > 0 and <= 16 } && method.All(char.IsAsciiLetterUpper) ? method : "OTHER";

    private static int Status(JsonElement? response) =>
        response is { } value && value.TryGetProperty("http_code", out var code) && code.ValueKind == JsonValueKind.Number
            && code.TryGetInt32(out var status) && status is >= 100 and <= 599
            ? status
            : 0;

    private static string PathOf(string uri)
    {
        var end = uri.IndexOfAny(['?', '#']);
        return end < 0 ? uri : uri[..end];
    }

    private static int? Score(string message) =>
        ScorePattern().Match(message) is { Success: true } match && int.TryParse(match.Groups[1].Value, NumberStyles.None, CultureInfo.InvariantCulture, out var score)
            ? score
            : null;

    private static int? Paranoia(JsonElement details)
    {
        if (!details.TryGetProperty("tags", out var tags) || tags.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        foreach (var tag in tags.EnumerateArray())
        {
            if (tag.ValueKind == JsonValueKind.String && tag.GetString() is { } text
                && text.StartsWith("paranoia-level/", StringComparison.Ordinal)
                && int.TryParse(text["paranoia-level/".Length..], NumberStyles.None, CultureInfo.InvariantCulture, out var level) && level is >= 1 and <= 4)
            {
                return level;
            }
        }

        return null;
    }

    /// <summary>A header by name, any case; a list of values (as some engines write them) joined.</summary>
    private static string? Header(JsonElement? headers, string name)
    {
        if (headers is not { } value)
        {
            return null;
        }

        foreach (var property in value.EnumerateObject())
        {
            if (!property.Name.Equals(name, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var text = property.Value.ValueKind switch
            {
                JsonValueKind.String => property.Value.GetString(),
                JsonValueKind.Array => string.Join(", ", property.Value.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.String).Take(8).Select(item => item.GetString())),
                _ => null,
            };
            return text is null ? null : Clean(text, MaxHeaderLength);
        }

        return null;
    }

    private static string? String(JsonElement? element, string name) =>
        element is { ValueKind: JsonValueKind.Object } value && value.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String
            ? property.GetString()
            : null;

    private static JsonElement? Object(JsonElement? element, string name) =>
        element is { ValueKind: JsonValueKind.Object } value && value.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.Object
            ? property
            : null;

    /// <summary>
    /// Control characters (C0, DEL, C1) and the bidirectional overrides that could disguise text
    /// become U+FFFD, and the text is cut to <paramref name="max"/> characters with an ellipsis.
    /// </summary>
    public static string Clean(string text, int max)
    {
        ArgumentNullException.ThrowIfNull(text);
        var builder = new StringBuilder(Math.Min(text.Length, max));
        foreach (var c in text)
        {
            builder.Append(c is < ' ' or (>= '\u007f' and <= '\u009f') or (>= '‪' and <= '‮') or (>= '⁦' and <= '⁩') ? '�' : c);
            if (builder.Length > max)
            {
                break;
            }
        }

        if (builder.Length <= max)
        {
            return builder.ToString();
        }

        var keep = max - 1;
        if (keep > 0 && char.IsHighSurrogate(builder[keep - 1]))
        {
            keep--;
        }

        return builder.ToString(0, keep) + "…";
    }

    [GeneratedRegex("^[0-9a-f]{32}$", RegexOptions.CultureInvariant)]
    private static partial Regex RequestIdPattern();

    [GeneratedRegex(@"\(Total Score: (\d{1,6})\)", RegexOptions.CultureInvariant)]
    private static partial Regex ScorePattern();
}
