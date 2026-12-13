using System.Text.Json;

namespace Runova.Mail.Sending;

/// <summary>What the providers' events and DNS records have in common.</summary>
internal static class ProviderEvents
{
    private const int MaxWords = 300;

    /// <summary>The JSON, or nothing when it is not JSON.</summary>
    public static JsonElement Parse(byte[] body)
    {
        try
        {
            return JsonSerializer.Deserialize<JsonElement>(body);
        }
        catch (JsonException)
        {
            return default;
        }
    }

    public static Guid? Id(string? text) => Guid.TryParse(text, out var id) ? id : null;

    /// <summary>The words of another mail server, short and on one line.</summary>
    public static string? Short(string? words)
    {
        if (string.IsNullOrWhiteSpace(words))
        {
            return null;
        }

        var clean = new string([.. words.Select(c => char.IsControl(c) ? ' ' : c)]).Trim();
        return clean.Length <= MaxWords ? clean : clean[..MaxWords] + "...";
    }

    /// <summary>The address in "Kim &lt;kim@example.org&gt;", or the text itself.</summary>
    public static string BareAddress(string text) =>
        text.LastIndexOf('<') is >= 0 and var start && text.EndsWith('>') ? text[(start + 1)..^1] : text;

    /// <summary>A record's name in full. Providers write it in full, without the domain, or as @.</summary>
    public static string FullName(string? name, string domain)
    {
        var bare = (name ?? string.Empty).Trim().TrimEnd('.').ToLowerInvariant();
        return bare is "" or "@" || bare == domain ? domain
            : bare.EndsWith("." + domain, StringComparison.Ordinal) ? bare
            : $"{bare}.{domain}";
    }
}
