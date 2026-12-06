using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.Api.Email;

namespace Runova.Website.IntegrationTests.Infrastructure;

/// <summary>Stands in for api.brevo.com. It answers 201, and refuses with Brevo's <c>code</c> and <c>message</c>.</summary>
internal sealed class FakeBrevo() : FakeEmailApi(HttpStatusCode.Created)
{
    public override void Register(IServiceCollection services) =>
        services.AddHttpClient<BrevoEmailTransport>().ConfigurePrimaryHttpMessageHandler(Handler);

    protected override object ErrorBody(string message) => new { code = "invalid_parameter", message };
}
