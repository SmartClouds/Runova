using System.Text.Json;
using Riok.Mapperly.Abstractions;
using Runova.Monitoring.Contracts.Link;
using Runova.Monitoring.Core.Health;

namespace Runova.Monitoring.Node;

/// <summary>
/// A service of a report as the node sends it: its status, type, reading and error in plain text.
/// Every string in the report is redacted already (see <see cref="HealthParser"/>); a value the
/// endpoint left out stays the proto's empty string.
/// </summary>
[Mapper]
internal static partial class ReadingMapper
{
    // The proto's setters refuse null and Mapperly can not see that, so every optional string goes through Text.
    [MapProperty(nameof(HealthServiceResult.Status), nameof(ServiceReading.Status), Use = nameof(WireStatus))]
    [MapProperty(nameof(HealthServiceResult.ComponentType), nameof(ServiceReading.ComponentType), Use = nameof(Text))]
    [MapProperty(nameof(HealthServiceResult.ObservedValue), nameof(ServiceReading.ObservedValue), Use = nameof(ObservedText))]
    [MapProperty(nameof(HealthServiceResult.ObservedUnit), nameof(ServiceReading.ObservedUnit), Use = nameof(Text))]
    [MapProperty(nameof(HealthServiceResult.Error), nameof(ServiceReading.Message), Use = nameof(Message))]
    [MapProperty(nameof(HealthServiceResult.Error), nameof(ServiceReading.Code), Use = nameof(Code))]
    [MapProperty(nameof(HealthServiceResult.Error), nameof(ServiceReading.Hint), Use = nameof(Hint))]
    public static partial ServiceReading ToReading(HealthServiceResult service);

    [UserMapping(Default = false)]
    private static string Text(string? value) => value ?? "";

    [UserMapping(Default = false)]
    private static string Message(HealthServiceError? error) => error?.Message ?? "";

    [UserMapping(Default = false)]
    private static string Code(HealthServiceError? error) => error?.Code ?? "";

    [UserMapping(Default = false)]
    private static string Hint(HealthServiceError? error) => error?.Hint ?? "";

    [UserMapping(Default = false)]
    private static string WireStatus(HealthCheckStatus status) => HealthStates.ToWire(status);

    /// <summary>A string as it is, a number in the endpoint's own JSON text, true or false.</summary>
    [UserMapping(Default = false)]
    private static string ObservedText(JsonElement? value) => value switch
    {
        { ValueKind: JsonValueKind.String } text => text.GetString() ?? "",
        { ValueKind: JsonValueKind.Number or JsonValueKind.True or JsonValueKind.False } other => other.GetRawText(),
        _ => "",
    };
}
