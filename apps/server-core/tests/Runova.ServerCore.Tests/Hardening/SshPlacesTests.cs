using Runova.ServerCore.Contracts;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// Known places (T033): a user's networks (/24 for IPv4, /64 for IPv6) and countries, and how a new
/// sign-in compares with them. Then when a sign-in tells the owner, by the policy.
/// </summary>
public sealed class SshPlacesTests
{
    private static SshKnownPlaceKey Network(string value) => new(SshPlaceKind.Network, value);

    private static SshKnownPlaceKey Country(string value) => new(SshPlaceKind.Country, value);

    private static SshPlaceVerdict Judge(string address, string? country, params SshKnownPlaceKey[] known)
    {
        Assert.True(IpKey.TryParse(address, out var key));
        return SshPlaces.Judge(known, SshPlaces.NetworkOf(key), country);
    }

    [Theory]
    [InlineData("203.0.113.7", "203.0.113.0/24")]
    [InlineData("203.0.113.255", "203.0.113.0/24")]
    [InlineData("10.1.2.3", "10.1.2.0/24")]
    [InlineData("2001:db8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64")]
    [InlineData("2001:db8::1", "2001:db8::/64")]
    public void A_network_is_the_24_of_an_IPv4_address_and_the_64_of_an_IPv6_one(string address, string network)
    {
        Assert.True(IpKey.TryParse(address, out var key));
        Assert.Equal(network, SshPlaces.NetworkOf(key));
    }

    [Fact]
    public void The_first_ever_sign_in_of_a_user_is_its_own_kind_of_new()
    {
        Assert.Equal(new SshPlaceVerdict(SshSignInPlace.FirstEver, CountryUnknown: false), Judge("203.0.113.7", "DE"));
        Assert.Equal(new SshPlaceVerdict(SshSignInPlace.FirstEver, CountryUnknown: true), Judge("203.0.113.7", null));
    }

    [Fact]
    public void Another_address_in_the_same_24_and_country_is_known()
    {
        var verdict = Judge("203.0.113.200", "DE", Network("203.0.113.0/24"), Country("DE"));

        Assert.Equal(new SshPlaceVerdict(SshSignInPlace.Known, CountryUnknown: false), verdict);
    }

    [Fact]
    public void Another_address_in_the_same_64_is_known_and_the_next_64_is_new()
    {
        SshKnownPlaceKey[] known = [Network("2001:db8:1:2::/64"), Country("NL")];

        Assert.Equal(SshSignInPlace.Known, Judge("2001:db8:1:2:ffff::1", "NL", known).Place);
        Assert.Equal(SshSignInPlace.NewNetwork, Judge("2001:db8:1:3::1", "NL", known).Place);
    }

    [Fact]
    public void A_new_24_in_a_known_country_is_a_new_network()
    {
        var verdict = Judge("198.51.100.9", "DE", Network("203.0.113.0/24"), Country("DE"));

        Assert.Equal(new SshPlaceVerdict(SshSignInPlace.NewNetwork, CountryUnknown: false), verdict);
    }

    [Fact]
    public void A_country_the_user_never_signed_in_from_is_a_new_country_even_on_a_known_network()
    {
        SshKnownPlaceKey[] known = [Network("203.0.113.0/24"), Country("DE")];

        Assert.Equal(SshSignInPlace.NewCountry, Judge("198.51.100.9", "BR", known).Place);
        Assert.Equal(SshSignInPlace.NewCountry, Judge("203.0.113.9", "BR", known).Place);
    }

    [Fact]
    public void An_unknown_country_is_judged_by_its_network_alone_and_says_so()
    {
        SshKnownPlaceKey[] known = [Network("203.0.113.0/24"), Country("DE")];

        Assert.Equal(new SshPlaceVerdict(SshSignInPlace.Known, CountryUnknown: true), Judge("203.0.113.9", null, known));
        Assert.Equal(new SshPlaceVerdict(SshSignInPlace.NewNetwork, CountryUnknown: true), Judge("198.51.100.9", null, known));
    }

    [Theory]
    [InlineData(SshSignInNotify.NewPlaces, SshSignInPlace.Known, null)]
    [InlineData(SshSignInNotify.NewPlaces, SshSignInPlace.FirstEver, AlertSeverity.Warning)]
    [InlineData(SshSignInNotify.NewPlaces, SshSignInPlace.NewCountry, AlertSeverity.Warning)]
    [InlineData(SshSignInNotify.NewPlaces, SshSignInPlace.NewNetwork, AlertSeverity.Warning)]
    [InlineData(SshSignInNotify.Every, SshSignInPlace.Known, AlertSeverity.Info)]
    [InlineData(SshSignInNotify.Every, SshSignInPlace.FirstEver, AlertSeverity.Warning)]
    [InlineData(SshSignInNotify.Every, SshSignInPlace.NewCountry, AlertSeverity.Warning)]
    [InlineData(SshSignInNotify.Every, SshSignInPlace.NewNetwork, AlertSeverity.Warning)]
    [InlineData(SshSignInNotify.Never, SshSignInPlace.Known, null)]
    [InlineData(SshSignInNotify.Never, SshSignInPlace.FirstEver, null)]
    [InlineData(SshSignInNotify.Never, SshSignInPlace.NewCountry, null)]
    [InlineData(SshSignInNotify.Never, SshSignInPlace.NewNetwork, null)]
    public void Each_policy_tells_as_named(SshSignInNotify notify, SshSignInPlace place, AlertSeverity? expected) =>
        Assert.Equal(expected, SshSignInPolicy.Decide(notify, place, SshSignInQuiet.None));

    [Theory]
    [InlineData("FromApp")]
    [InlineData("Trusted")]
    [InlineData("BeforeStart")]
    public void The_app_s_own_connection_trusted_addresses_and_sign_ins_from_before_the_start_never_tell(string why)
    {
        var quiet = Enum.Parse<SshSignInQuiet>(why);
        foreach (var notify in Enum.GetValues<SshSignInNotify>())
        {
            foreach (var place in Enum.GetValues<SshSignInPlace>())
            {
                Assert.Null(SshSignInPolicy.Decide(notify, place, quiet));
            }
        }
    }
}
