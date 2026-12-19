using Riok.Mapperly.Abstractions;
using Runova.Monitoring.Contracts;
using Runova.Monitoring.Contracts.Link;

namespace Runova.Monitoring.Gateway;

/// <summary>
/// A service reading as the gateway passes it to the API. A node is not trusted to keep its
/// strings short, so each is clipped here; an empty one (the proto's "not given") becomes null.
/// </summary>
[Mapper]
internal static partial class ReadingMapper
{
    public const int MaxKey = 200;
    public const int MaxStatus = 8;
    public const int MaxLabel = 64;
    public const int MaxValue = 200;
    public const int MaxText = 2_000;

    [MapProperty(nameof(ServiceReading.Key), nameof(ServiceReadingRecord.Key), Use = nameof(Key))]
    [MapProperty(nameof(ServiceReading.Status), nameof(ServiceReadingRecord.Status), Use = nameof(Status))]
    [MapProperty(nameof(ServiceReading.ComponentType), nameof(ServiceReadingRecord.ComponentType), Use = nameof(Label))]
    [MapProperty(nameof(ServiceReading.ObservedValue), nameof(ServiceReadingRecord.ObservedValue), Use = nameof(Value))]
    [MapProperty(nameof(ServiceReading.ObservedUnit), nameof(ServiceReadingRecord.ObservedUnit), Use = nameof(Label))]
    [MapProperty(nameof(ServiceReading.Message), nameof(ServiceReadingRecord.Message), Use = nameof(Text))]
    [MapProperty(nameof(ServiceReading.Code), nameof(ServiceReadingRecord.Code), Use = nameof(Label))]
    [MapProperty(nameof(ServiceReading.Hint), nameof(ServiceReadingRecord.Hint), Use = nameof(Text))]
    public static partial ServiceReadingRecord ToRecord(ServiceReading reading);

    [UserMapping(Default = false)]
    private static string Key(string value) => Clip(value, MaxKey);

    [UserMapping(Default = false)]
    private static string Status(string value) => Clip(value, MaxStatus);

    [UserMapping(Default = false)]
    private static string? Label(string value) => Optional(value, MaxLabel);

    [UserMapping(Default = false)]
    private static string? Value(string value) => Optional(value, MaxValue);

    [UserMapping(Default = false)]
    private static string? Text(string value) => Optional(value, MaxText);

    private static string? Optional(string value, int max) => string.IsNullOrEmpty(value) ? null : Clip(value, max);

    private static string Clip(string value, int max) => value.Length <= max ? value : value[..max];
}
