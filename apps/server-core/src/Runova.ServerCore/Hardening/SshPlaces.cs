using Runova.ServerCore.Contracts;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>What a known place is: a network the user signed in from, or a country.</summary>
internal enum SshPlaceKind
{
    Network,
    Country,
}

/// <summary>One place a user signed in from before: a network ("203.0.113.0/24") or a country ("DE").</summary>
internal readonly record struct SshKnownPlaceKey(SshPlaceKind Kind, string Value);

/// <summary>How a sign-in's place compares with the user's known places, and whether its country was unknown.</summary>
internal sealed record SshPlaceVerdict(SshSignInPlace Place, bool CountryUnknown);

/// <summary>Why a sign-in tells nobody whatever the policy says.</summary>
internal enum SshSignInQuiet
{
    None,

    /// <summary>This app's own connection.</summary>
    FromApp,

    /// <summary>An address in the trusted list.</summary>
    Trusted,

    /// <summary>Read from the log before sign-ins were watched (the reader's first look back), so it is learned quietly.</summary>
    BeforeStart,
}

/// <summary>
/// Known places (T033). A user's places are the networks (the /24 of an IPv4 address, the /64 of
/// an IPv6 one) and the countries they signed in from. A country never seen is the loudest kind of
/// new, then a network never seen; a sign-in whose country is unknown is judged by its network.
/// </summary>
internal static class SshPlaces
{
    public static string NetworkOf(IpKey address)
    {
        var network = address.IsV4
            ? new IpNetwork(address with { Value = address.Value & ~(UInt128)0xFF }, 24)
            : address.Visitor;
        return network.Text;
    }

    public static SshPlaceVerdict Judge(IReadOnlyCollection<SshKnownPlaceKey> known, string network, string? country)
    {
        ArgumentNullException.ThrowIfNull(known);
        var countryUnknown = string.IsNullOrEmpty(country);
        if (known.Count == 0)
        {
            return new SshPlaceVerdict(SshSignInPlace.FirstEver, countryUnknown);
        }

        if (!countryUnknown && !known.Contains(new SshKnownPlaceKey(SshPlaceKind.Country, country!)))
        {
            return new SshPlaceVerdict(SshSignInPlace.NewCountry, countryUnknown);
        }

        var place = known.Contains(new SshKnownPlaceKey(SshPlaceKind.Network, network)) ? SshSignInPlace.Known : SshSignInPlace.NewNetwork;
        return new SshPlaceVerdict(place, countryUnknown);
    }
}

/// <summary>When a sign-in tells the owner: a new place as a warning, a known place as a note under "every".</summary>
internal static class SshSignInPolicy
{
    public static AlertSeverity? Decide(SshSignInNotify notify, SshSignInPlace place, SshSignInQuiet quiet)
    {
        if (quiet != SshSignInQuiet.None || notify == SshSignInNotify.Never)
        {
            return null;
        }

        if (place != SshSignInPlace.Known)
        {
            return AlertSeverity.Warning;
        }

        return notify == SshSignInNotify.Every ? AlertSeverity.Info : null;
    }
}
