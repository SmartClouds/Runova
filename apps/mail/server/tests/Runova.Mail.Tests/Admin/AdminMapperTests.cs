using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Admin;
using Runova.Mail.Backups;
using Runova.Mail.Data;

namespace Runova.Mail.Tests.Admin;

public sealed class AdminMapperTests
{
    private const string Secret = "must-not-be-seen";

    [Fact]
    public void A_person_is_shown_without_anything_that_opens_the_account()
    {
        var user = new MailUser
        {
            Email = "kim@example.com",
            UserName = "kim@example.com",
            DisplayName = "Kim",
            Role = "domainAdmin",
            CreatedAt = 1,
            DisabledAt = 2,
            MustChangePassword = true,
            TwoFactorEnabled = true,
            PasswordHash = Secret,
            SecurityStamp = Secret,
            ConcurrencyStamp = Secret,
        };
        Guid[] domains = [Guid.NewGuid()];
        string[] addresses = ["kim@example.com"];

        var shown = AdminMapper.ToDto(user, domains, addresses, 3, 4, 5, canChange: true);

        Assert.Equal(new PersonDto(user.Id, "kim@example.com", "Kim", "domainAdmin", domains, addresses, 1, 3, 2, true, true, 4, 5, true), shown);
        Assert.DoesNotContain(Secret, JsonSerializer.Serialize(shown), StringComparison.Ordinal);
        Assert.Equal(new AddressPersonDto(user.Id, "kim@example.com", "Kim"), AdminMapper.ToTarget(user));
    }

    [Fact]
    public void An_address_is_shown_whole_with_who_gets_its_mail()
    {
        var address = new MailAddress { DomainId = Guid.NewGuid(), LocalPart = "kim", CreatedAt = 7 };
        AddressPersonDto[] people = [new(Guid.NewGuid(), "kim@example.com", "Kim")];

        Assert.Equal(new MailAddressDto(address.Id, "kim@example.com", address.DomainId, people, 7), AdminMapper.ToDto(address, "kim@example.com", people));
    }

    [Fact]
    public void A_line_of_the_log_is_shown_as_it_is()
    {
        var line = new MailLogLine
        {
            Id = 1,
            At = 2,
            Direction = "in",
            From = "a@example.org",
            FromDomain = "example.org",
            To = "b@example.com",
            ToDomain = "example.com",
            Size = 3,
            Result = "refused",
            Detail = "Full",
            SendId = Guid.NewGuid(),
        };

        Assert.Equal([new MailLogDto(1, 2, "in", "a@example.org", "b@example.com", 3, "refused", "Full")], new[] { line }.AsQueryable().ToDtos());
    }

    [Fact]
    public void A_place_is_shown_and_opened_as_it_was_given()
    {
        var setup = new BackupSetup { KeyShownAt = 5, LastProblem = "Full" };
        BackupMapper.Apply(new PlaceAddress(new Uri("https://s3.example.net"), "eu", "backups", "mine", "KEY"), setup);

        Assert.Equal((5, "Full"), (setup.KeyShownAt, setup.LastProblem));
        Assert.Equal(new PlaceDto("https://s3.example.net/", "eu", "backups", "mine", "KEY"), BackupMapper.ToDto(setup));
        var options = BackupMapper.ToOptions(setup, Secret);
        Assert.Equal(
            (new Uri("https://s3.example.net"), "eu", "backups", "KEY", Secret), (options.Endpoint, options.Region, options.Bucket, options.AccessKey, options.SecretKey));
        Assert.Equal(options, BackupMapper.ToOptions(new PlaceAddress(new Uri("https://s3.example.net"), "eu", "backups", "mine", "KEY"), Secret));
    }
}
