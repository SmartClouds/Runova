using System.Net;
using Microsoft.Extensions.DependencyInjection;
using Runova.Website.Api.Email;

namespace Runova.Website.IntegrationTests.Infrastructure;

/// <summary>Stands in for api.sendgrid.com. It answers 202, and refuses with SendGrid's <c>errors</c> list.</summary>
internal sealed class FakeSendGrid() : FakeEmailApi(HttpStatusCode.Accepted)
{
    public override void Register(IServiceCollection services) =>
        services.AddHttpClient<SendGridEmailTransport>().ConfigurePrimaryHttpMessageHandler(Handler);

    protected override object ErrorBody(string message) =>
        new { errors = new[] { new { message, field = (string?)null, help = (string?)null } } };
}
