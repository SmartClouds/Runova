using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Runova.Website.Api.Http;
using Runova.Website.Core.Boards;

namespace Runova.Website.Api.Boards;

/// <summary>
/// A merge patch read one field at a time. A field that is missing stays as it is and one that is
/// null is cleared, which a bound record can not tell apart. Unknown fields are an error.
/// </summary>
internal sealed class PatchFields
{
    private const string NotValid = "This is not a valid value for the field.";

    private readonly JsonObject _body;

    private PatchFields(JsonObject body, Dictionary<string, string[]> errors)
    {
        _body = body;
        Errors = errors;
    }

    public Dictionary<string, string[]> Errors { get; }

    public static async Task<PatchFields> ReadAsync(HttpContext http, params string[] allowed)
    {
        var errors = new Dictionary<string, string[]>();
        var body = await RequestBodies.ReadObjectAsync(http.Request, errors) ?? [];
        foreach (var name in body.Select(p => p.Key).Except(allowed))
        {
            errors[name] = ["This field can not be changed here."];
        }

        return new PatchFields(body, errors);
    }

    public bool Has(string name) => _body.ContainsKey(name);

    /// <summary>Whether the patch holds nothing but these fields.</summary>
    public bool Only(params string[] names) => _body.All(p => names.Contains(p.Key));

    /// <summary>A name or title, which may not be cleared.</summary>
    public string? Name(string name, int max) => Has(name) ? BoardChecks.Name(Errors, name, Value<string>(name), max) : null;

    /// <summary>A name that may be empty.</summary>
    public string Caption(string name, int max) => BoardChecks.Caption(Errors, name, Value<string>(name), max);

    /// <summary>Text of several lines, or null when it is cleared.</summary>
    public string? Block(string name, int max) => BoardChecks.Block(Errors, name, Value<string>(name), max);

    /// <summary>A value that has to pass <paramref name="known"/>, or null when it is cleared.</summary>
    public string? OneOf(string name, Func<string?, bool> known, string message)
    {
        var value = Value<string>(name);
        if (Has(name) && value is not null && !known(value))
        {
            Errors[name] = [message];
        }

        return value;
    }

    /// <summary>As <see cref="OneOf"/>, for a field that can not be cleared.</summary>
    public string? Required(string name, Func<string?, bool> known, string message)
    {
        var value = OneOf(name, known, message);
        if (Has(name) && value is null)
        {
            Errors.TryAdd(name, [message]);
        }

        return value;
    }

    public bool Flag(string name)
    {
        var value = Value<bool?>(name);
        if (Has(name) && value is null)
        {
            Errors.TryAdd(name, ["This is true or false."]);
        }

        return value ?? false;
    }

    public int? Number(string name, int min, int max)
    {
        var value = Value<int?>(name);
        if (value < min || value > max)
        {
            Errors[name] = [string.Create(CultureInfo.InvariantCulture, $"This is from {min} to {max}.")];
        }

        return value;
    }

    /// <summary>A row's id, or null when it is cleared.</summary>
    public long? Id(string name) => Value<long?>(name);

    /// <summary>Text as it was sent, for a caller with checks of its own.</summary>
    public string? Raw(string name) => Value<string>(name);

    /// <summary>An object or a list, or null when it is cleared or does not have the right shape, which is an error.</summary>
    public T? Read<T>(string name)
        where T : class
    {
        try
        {
            return _body[name]?.Deserialize<T>(JsonSerializerOptions.Web);
        }
        catch (JsonException)
        {
            Errors[name] = [NotValid];
            return null;
        }
    }

    /// <summary>A time in UTC, or null when it is cleared.</summary>
    public DateTimeOffset? Time(string name) => Value<DateTimeOffset?>(name)?.ToUniversalTime();

    private T? Value<T>(string name)
    {
        if (_body[name] is not { } node)
        {
            return default;
        }

        if (node is JsonValue value && value.TryGetValue<T>(out var read))
        {
            return read;
        }

        Errors[name] = [NotValid];
        return default;
    }
}

/// <summary>The checks a create and a patch share. Each cleans the value, or names the field at fault.</summary>
internal static class BoardChecks
{
    public static string Name(Dictionary<string, string[]> errors, string field, string? value, int max)
    {
        var name = BoardText.OneLine(value ?? "");
        if (name.Length == 0 || name.Length > max)
        {
            errors[field] = [string.Create(CultureInfo.InvariantCulture, $"Give it a name, up to {max} characters.")];
        }

        return name;
    }

    /// <summary>A name that may be empty.</summary>
    public static string Caption(Dictionary<string, string[]> errors, string field, string? value, int max)
    {
        var name = BoardText.OneLine(value ?? "");
        if (name.Length > max)
        {
            errors[field] = [string.Create(CultureInfo.InvariantCulture, $"This is up to {max} characters.")];
        }

        return name;
    }

    public static string? Block(Dictionary<string, string[]> errors, string field, string? value, int max)
    {
        var text = BoardText.Block(value);
        if (text?.Length > max)
        {
            errors[field] = [string.Create(CultureInfo.InvariantCulture, $"This is up to {max} characters.")];
        }

        return text;
    }

    public static void LabelColor(Dictionary<string, string[]> errors, string field, string? value, bool required)
    {
        if (value is null ? required : !BoardColors.IsLabel(value))
        {
            errors[field] = [LabelColorMessage];
        }
    }

    public const string VisibilityMessage = "The visibility is team or private.";

    public static string Visibility(Dictionary<string, string[]> errors, string visibility)
    {
        if (!BoardVisibilities.All.Contains(visibility))
        {
            errors["visibility"] = [VisibilityMessage];
        }

        return visibility;
    }

    public static string LabelColorMessage => $"The color is one of {string.Join(", ", BoardColors.Labels)}.";

    /// <summary>Where a row should go: <c>afterId</c>, or <c>place</c>, or the bottom.</summary>
    public static Place PlaceOf(Dictionary<string, string[]> errors, string? place, long? afterId)
    {
        if (place is not (null or "top" or "bottom"))
        {
            errors["place"] = ["place is top or bottom."];
        }

        return afterId is { } id ? Core.Boards.Place.After(id) : place == "top" ? Core.Boards.Place.Top : Core.Boards.Place.Bottom;
    }
}
