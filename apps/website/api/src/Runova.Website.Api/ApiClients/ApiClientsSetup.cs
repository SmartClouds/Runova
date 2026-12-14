using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Identity;
using Runova.Website.Api.Accounts;
using Runova.Website.Api.Mail;
using Runova.Website.Api.Remote;
using Runova.Website.Data;

namespace Runova.Website.Api.ApiClients;

internal static class ApiClientsSetup
{
    /// <summary>Picks the signature scheme for a signed request, the device scheme for a desktop bearer token, the demo scheme for the phone's demo token, and the session cookie for any other.</summary>
    public const string Scheme = "RunovaSessionOrSignature";

    /// <summary>
    /// Signed requests beside the session cookie, the Data Protection key ring that seals the
    /// signing keys, and the per-client rate limit. Call it after <c>AddWebsiteIdentity</c>, so
    /// the defaults set here win over Identity's.
    /// </summary>
    public static IServiceCollection AddWebsiteApiClients(this IServiceCollection services)
    {
        services.AddDataProtection().PersistKeysToDbContext<AppDbContext>();
        services.AddSingleton<SigningKeys>();

        services.AddAuthentication(options =>
            {
                options.DefaultScheme = Scheme;
                options.DefaultAuthenticateScheme = Scheme;
                options.DefaultChallengeScheme = Scheme;
                options.DefaultForbidScheme = Scheme;
            })
            .AddPolicyScheme(Scheme, null, options => options.ForwardDefaultSelector = http =>
                SignatureAuthentication.IsSigned(http) ? SignatureAuthenticationHandler.SchemeName
                : DeviceTokenAuthenticationHandler.HasToken(http) ? DeviceTokenAuthenticationHandler.SchemeName
                : DemoTokenAuthenticationHandler.HasToken(http) ? DemoTokenAuthenticationHandler.SchemeName
                : RemoteAgentAuthenticationHandler.HasToken(http) ? RemoteAgentAuthenticationHandler.SchemeName
                : MailServerAuthenticationHandler.HasToken(http) ? MailServerAuthenticationHandler.SchemeName
                : IdentityConstants.ApplicationScheme)
            .AddScheme<AuthenticationSchemeOptions, SignatureAuthenticationHandler>(SignatureAuthenticationHandler.SchemeName, null);

        services.AddApiClientRateLimits();
        return services;
    }
}
