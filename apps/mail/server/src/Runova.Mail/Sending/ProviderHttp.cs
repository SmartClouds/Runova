using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace Runova.Mail.Sending;

/// <summary>What a provider answered. <c>Body</c> is undefined when it was not JSON.</summary>
internal sealed record ProviderAnswer(HttpStatusCode Status, JsonElement Body, HttpResponseHeaders Headers)
{
    public bool IsOk => (int)Status is >= 200 and < 300;

    /// <summary>A text in the body, such as "data.id", or null.</summary>
    public string? Text(string path) => Body.Text(path);
}

/// <summary>Reading JSON somebody else wrote, where anything may be missing or of another kind.</summary>
internal static class LooseJson
{
    public static JsonElement? At(this JsonElement element, string path)
    {
        foreach (var name in path.Split('.'))
        {
            if (element.ValueKind is not JsonValueKind.Object || !element.TryGetProperty(name, out element))
            {
                return null;
            }
        }

        return element;
    }

    public static string? Text(this JsonElement element, string path) => element.At(path) switch
    {
        { ValueKind: JsonValueKind.String } text => text.GetString(),
        { ValueKind: JsonValueKind.Number } number => number.GetRawText(),
        _ => null,
    };

    public static bool IsTrue(this JsonElement element, string path) => element.At(path) is { ValueKind: JsonValueKind.True };

    public static IEnumerable<JsonElement> Items(this JsonElement element, string? path = null) =>
        (path is null ? element : element.At(path)) is { ValueKind: JsonValueKind.Array } list ? list.EnumerateArray() : [];
}

/// <summary>Calls to a provider's API, with what went wrong told apart: refused, not done, or nobody knows.</summary>
internal sealed class ProviderHttp(HttpClient http, string name, Uri api, string key, Action<HttpRequestMessage> sign)
{
    private const int MaxWords = 300;

    private static readonly TimeSpan _longestPause = TimeSpan.FromHours(4);

    private static readonly JsonSerializerOptions _json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    /// <summary>Printable and without spaces, so it can not break out of its header.</summary>
    public static bool LooksLikeKey(string? key) => key is { Length: >= 16 and <= 512 } && key.All(c => c is > ' ' and <= '~');

    /// <summary>The answer, whatever it is, unless the provider could not or would not look at the request.</summary>
    public async Task<ProviderAnswer> CallAsync(
        HttpMethod method, string path, object? body, CancellationToken cancellationToken, Action<HttpRequestMessage>? change = null)
    {
        using var request = new HttpRequestMessage(method, new Uri(api, path));
        if (body is not null)
        {
            request.Content = new StringContent(JsonSerializer.Serialize(body, _json), Encoding.UTF8, "application/json");
        }

        sign(request);
        change?.Invoke(request);
        try
        {
            using var response = await http.SendAsync(request, cancellationToken);
            var answer = new ProviderAnswer(response.StatusCode, await JsonAsync(response, cancellationToken), response.Headers);
            return answer.Status switch
            {
                HttpStatusCode.TooManyRequests => throw Busy(answer),
                HttpStatusCode.ServiceUnavailable => throw new ProviderException(ProviderFault.Passing, $"{name} is not available right now."),
                >= HttpStatusCode.InternalServerError => throw new ProviderException(
                    ProviderFault.Unclear, $"{name} has trouble of its own right now (status {((int)answer.Status).ToString(CultureInfo.InvariantCulture)})."),
                _ => answer,
            };
        }
        catch (HttpRequestException error) when (error.HttpRequestError is HttpRequestError.ConnectionError or HttpRequestError.NameResolutionError or HttpRequestError.SecureConnectionError)
        {
            // It never got the request.
            throw new ProviderException(ProviderFault.Passing, $"{name} can not be reached from this server right now.");
        }
        catch (Exception error) when (error is HttpRequestException or IOException
            || (error is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            throw new ProviderException(ProviderFault.Unclear, $"{name} did not answer.");
        }
    }

    /// <summary>What the provider said no with, for a person to read.</summary>
    public ProviderException Refusal(ProviderAnswer answer, string? words) => answer.Status switch
    {
        HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => new(ProviderFault.BadKey, $"{name} does not accept the key for this. {Said(words)}".Trim()),
        HttpStatusCode.NotFound => new(ProviderFault.NotFound, $"{name} does not have it. {Said(words)}".Trim()),
        _ => Refused(words),
    };

    public ProviderException Refused(string? words) => new(ProviderFault.Refused, $"{name} said no. {Said(words)}".Trim());

    public ProviderException NotUnderstood() => new(ProviderFault.Unclear, $"{name} answered with something this server does not understand.");

    private string Said(string? words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return string.Empty;
        }

        var clean = new string([.. words.Replace(key, "(the key)", StringComparison.Ordinal).Select(c => char.IsControl(c) ? ' ' : c)]).Trim();
        return "It says: " + (clean.Length <= MaxWords ? clean : clean[..MaxWords] + "...");
    }

    private ProviderException Busy(ProviderAnswer answer)
    {
        var seconds = answer.Headers.RetryAfter?.Delta?.TotalSeconds
            ?? (answer.Headers.TryGetValues("x-sib-ratelimit-reset", out var values)
                && double.TryParse(values.FirstOrDefault(), CultureInfo.InvariantCulture, out var reset) ? reset : 0);
        var wait = TimeSpan.FromSeconds(Math.Clamp(seconds, 0, _longestPause.TotalSeconds));
        return new ProviderException(
            ProviderFault.Passing, $"{name} has had enough mail for now. {Said(answer.Text("message"))}".Trim(), wait > TimeSpan.Zero ? wait : null);
    }

    private static async Task<JsonElement> JsonAsync(HttpResponseMessage response, CancellationToken cancellationToken)
    {
        var bytes = await response.Content.ReadAsByteArrayAsync(cancellationToken);
        try
        {
            return bytes.Length == 0 ? default : JsonSerializer.Deserialize<JsonElement>(bytes);
        }
        catch (JsonException)
        {
            return default;
        }
    }
}
