using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Sending;

namespace Runova.Mail.Tests.Cloudflare;

public sealed class CloudflareMapperTests
{
    [Fact]
    public void A_domain_says_how_both_ways_stand()
    {
        var person = Guid.NewGuid();
        var domain = new MailDomain
        {
            Name = "example.com",
            CreatedAt = 1,
            Receiving = ReceivingStates.Broken,
            ReceivingProblem = "No MX",
            ReceivingCheckedAt = 2,
            Sending = DomainSendingStates.Checking,
            SendingProblem = "Wait",
            SendingCheckedAt = 3,
            ProviderId = Guid.NewGuid(),
            ProviderDomainId = "theirs",
        };

        Assert.Equal(
            new DomainDto(domain.Id, "example.com", "broken", "No MX", 2, "checking", "Wait", 3, domain.ProviderId, person, 1),
            CloudflareMapper.ToDto(domain, person));
    }

    [Fact]
    public void A_zone_says_whether_it_can_be_used_yet()
    {
        var zone = new CloudflareZone("z", "example.com", "pending", new CloudflareAccount("a", "Account"), null);

        Assert.Equal(new AvailableDomainDto("example.com", false), CloudflareMapper.ToAvailable(zone));
        Assert.True(CloudflareMapper.ToAvailable(zone with { Status = "active" }).Active);
    }

    [Fact]
    public void A_right_says_what_it_is_for() =>
        Assert.Equal(new CloudflareRightDto("dns", "Zone > DNS > Edit", "change DNS records", "DNS Write"), CloudflareMapper.ToDto(CloudflareRights.Dns));
}
