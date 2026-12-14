using System.Runtime.CompilerServices;
using System.Text.Json;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>What runovahq.com takes and gives, read from the API snapshot its own tests keep (E167).</summary>
internal static class WebsiteContract
{
    private static readonly JsonElement _snapshot = Read();

    private static JsonElement Read([CallerFilePath] string here = "")
    {
        var path = Path.Combine(
            Path.GetDirectoryName(here)!, "../../../../../website/api/tests/Runova.Website.IntegrationTests/Snapshots/openapi-v1.verified.json");
        return JsonElement.Parse(File.ReadAllText(path));
    }

    /// <summary>Fails when the website has no such route, or would not take <paramref name="body"/>.</summary>
    public static void Takes(string method, string path, JsonElement? body)
    {
        var operation = _snapshot.GetProperty("paths").GetProperty(path).GetProperty(method.ToLowerInvariant());
        if (operation.TryGetProperty("requestBody", out var request))
        {
            Fits(request.GetProperty("content").GetProperty("application/json").GetProperty("schema"), body!.Value);
        }
        else
        {
            Assert.Null(body);
        }
    }

    /// <summary>The same for what a test answers in place of the website.</summary>
    public static void Gives(string method, string path, int status, JsonElement body) => Fits(
        _snapshot.GetProperty("paths").GetProperty(path).GetProperty(method.ToLowerInvariant()).GetProperty("responses")
            .GetProperty(status.ToString(System.Globalization.CultureInfo.InvariantCulture))
            .GetProperty("content").GetProperty("application/json").GetProperty("schema"),
        body);

    private static void Fits(JsonElement schema, JsonElement value)
    {
        if (schema.TryGetProperty("$ref", out var reference))
        {
            schema = _snapshot.GetProperty("components").GetProperty("schemas").GetProperty(reference.GetString()!.Split('/')[^1]);
        }

        if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray())
            {
                Fits(schema.GetProperty("items"), item);
            }
        }
        else if (value.ValueKind == JsonValueKind.Object)
        {
            var known = schema.GetProperty("properties");
            foreach (var field in value.EnumerateObject())
            {
                Assert.True(known.TryGetProperty(field.Name, out var inner), $"The website has no field {field.Name}.");
                Fits(inner, field.Value);
            }

            foreach (var needed in schema.GetProperty("required").EnumerateArray())
            {
                Assert.True(value.TryGetProperty(needed.GetString()!, out _), $"The website needs {needed.GetString()}.");
            }
        }
        else
        {
            var kind = value.ValueKind == JsonValueKind.String ? "string" : value.ValueKind.ToString().ToLowerInvariant();
            Assert.Contains(kind, schema.GetProperty("type").ToString(), StringComparison.Ordinal);
            if (schema.TryGetProperty("format", out var format) && format.GetString() == "uuid")
            {
                Assert.True(Guid.TryParse(value.GetString(), out _));
            }
        }
    }
}
