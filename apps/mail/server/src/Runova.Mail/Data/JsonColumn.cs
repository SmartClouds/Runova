using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Runova.Mail.Data;

/// <summary>
/// A value that is written once and only ever read whole, kept as JSON in one column.
/// </summary>
internal static class JsonColumn
{
    private static readonly JsonSerializerOptions _options = new(JsonSerializerDefaults.Web)
    {
        // The database is not a web page, and names in other scripts would be six times as long escaped.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public static PropertyBuilder<T> AsJson<T>(this PropertyBuilder<T> property) => property.HasConversion(
        value => JsonSerializer.Serialize(value, _options),
        stored => JsonSerializer.Deserialize<T>(stored, _options)!,
        // Replaced as a whole or not at all, so being the same object is being the same value.
        new ValueComparer<T>(
            (one, other) => ReferenceEquals(one, other),
            value => value == null ? 0 : value.GetHashCode(),
            value => value));
}
