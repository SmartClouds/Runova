using System.Text.Json.Serialization;

namespace Runova.Website.Api.Mail;

public sealed record MailServerWrite(string? Name);

/// <summary>
/// <c>Registered</c> once the server has traded its key. <c>KeyExpiresAt</c> is of a key that still
/// waits for that. <c>Phones</c> is how many subscriptions it has.
/// </summary>
public sealed record MailServerDto(
    long Id, Guid ServerId, string Name, bool Registered, DateTimeOffset? KeyExpiresAt, int Phones, DateTimeOffset CreatedAt, DateTimeOffset? LastEventAt);

public sealed record MailServerListDto(IReadOnlyList<MailServerDto> Items, int Limit);

/// <summary>The install key, shown this once.</summary>
public sealed record MailServerKeyDto(MailServerDto Server, string Key);

public sealed record MailServerRegistrationRequest(string? Key);

/// <summary>The secret the server sends its events with, given out this once.</summary>
public sealed record MailServerRegistrationDto(Guid ServerId, string Secret);

public sealed record MailSubscriptionRequest(Guid? ServerId, string? AccountTag);

public sealed record MailSubscriptionDto(Guid Id, Guid ServerId);

/// <summary>Something new for one subscription. Any other field is refused, so nothing about a message can come along.</summary>
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MailEvent(Guid? Subscription, string? Message);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record MailEventsRequest(IReadOnlyList<MailEvent?>? Events);

/// <summary><c>Gone</c> are the subscriptions that ended, for the server to forget.</summary>
public sealed record MailEventsDto(IReadOnlyList<Guid> Gone);
