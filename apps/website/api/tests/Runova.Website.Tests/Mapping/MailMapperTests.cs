using Runova.Website.Api.Mail;
using Runova.Website.Data.Mail;

namespace Runova.Website.Tests.Mapping;

public class MailMapperTests
{
    private static readonly DateTimeOffset _at = new(2026, 12, 14, 8, 0, 0, TimeSpan.Zero);
    private static readonly Guid _id = Guid.Parse("7a1f0a6e-58a1-4d1b-9d0c-0d3c1f6f2a11");

    [Fact]
    public void A_server_shows_neither_its_key_nor_its_secret()
    {
        var server = new MailServer
        {
            Id = 3,
            UserId = 9,
            Name = "Home",
            PublicId = _id,
            KeyHash = [1],
            KeyExpiresAt = _at.AddDays(1),
            SecretHash = [2],
            CreatedAt = _at,
            RegisteredAt = _at.AddHours(1),
            LastEventAt = _at.AddHours(2),
        };

        var dto = MailMapper.ToDto(new MailServerRow { Server = server, Phones = 4 });

        Assert.Equal(new MailServerDto(3, _id, "Home", true, _at.AddDays(1), 4, _at, _at.AddHours(2)), dto);
        Assert.Empty(SecretProperties.In(typeof(MailServerDto)));
    }

    [Fact]
    public void A_server_that_has_not_traded_its_key_is_not_registered() =>
        Assert.False(MailMapper.ToDto(new MailServerRow { Server = new MailServer { PublicId = _id, SecretHash = null }, Phones = 0 }).Registered);

    [Fact]
    public void A_subscription_is_its_random_id_and_the_server()
    {
        var subscription = new MailSubscription { Id = 8, MailServerId = 3, SessionId = 5, PublicId = _id, AccountTag = "mailbox-1" };
        var server = Guid.NewGuid();

        Assert.Equal(new MailSubscriptionDto(_id, server), MailMapper.ToDto(subscription, server));
        Assert.Empty(SecretProperties.In(typeof(MailSubscriptionDto)));
    }
}
