using Riok.Mapperly.Abstractions;
using Runova.Website.Data.Mail;

namespace Runova.Website.Api.Mail;

/// <summary>A mail server with how many phones listen to it.</summary>
internal sealed record MailServerRow
{
    public required MailServer Server { get; init; }

    public required int Phones { get; init; }
}

/// <summary>Never copies the hashes of a key or a secret.</summary>
[Mapper]
internal static partial class MailMapper
{
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.Id)], nameof(MailServerDto.Id))]
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.PublicId)], nameof(MailServerDto.ServerId))]
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.Name)], nameof(MailServerDto.Name))]
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.RegisteredAt)], nameof(MailServerDto.Registered), Use = nameof(IsSet))]
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.KeyExpiresAt)], nameof(MailServerDto.KeyExpiresAt))]
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.CreatedAt)], nameof(MailServerDto.CreatedAt))]
    [MapProperty([nameof(MailServerRow.Server), nameof(MailServer.LastEventAt)], nameof(MailServerDto.LastEventAt))]
    public static partial MailServerDto ToDto(MailServerRow row);

    [MapProperty(nameof(MailSubscription.PublicId), nameof(MailSubscriptionDto.Id))]
    public static partial MailSubscriptionDto ToDto(MailSubscription subscription, Guid serverId);

    [UserMapping(Default = false)]
    private static bool IsSet(DateTimeOffset? time) => time is not null;
}
