using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Security;

namespace Runova.Mail.Tests.Admin;

public sealed class AdminRoutesTests
{
    /// <summary>What a domain admin may ask for. Each of these looks at whose the thing is as well.</summary>
    private static readonly string[] _forDomainAdmins =
    [
        "DELETE addresses/{id:guid}",
        "DELETE people/{id:guid}",
        "DELETE people/{id:guid}/sessions",
        "DELETE people/{id:guid}/two-factor",
        "GET addresses",
        "GET domains",
        "GET log",
        "GET people",
        "GET people/{id:guid}",
        "POST addresses",
        "POST people",
        "POST people/{id:guid}/password",
        "PUT addresses/{id:guid}",
        "PUT domains/{id:guid}/catch-all",
        "PUT people/{id:guid}",
    ];

    /// <summary>AC1. A new route is in the list above, or closed to them.</summary>
    [Fact]
    public async Task Every_admin_route_is_closed_to_those_below()
    {
        const string prefix = "/api/v1/admin/";
        await using var world = await AdminWorld.StartAsync();
        var (_, user) = await world.JoinsAsync("user@example.com");
        var (_, domainAdmin) = await world.JoinsAsync("da@example.com", MailRoles.DomainAdmin, world.Example.Id);
        var routes = world.Factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(r => r.RoutePattern.RawText!.StartsWith(prefix, StringComparison.Ordinal) || r.RoutePattern.RawText == "/api/v1/audit").ToList();
        Assert.InRange(routes.Count, 25, 200);

        var open = new List<string>();
        foreach (var route in routes)
        {
            var template = route.RoutePattern.RawText!;
            var method = route.Metadata.GetMetadata<HttpMethodMetadata>()!.HttpMethods.Single();
            Assert.NotEmpty(route.Metadata.GetOrderedMetadata<IAuthorizeData>());
            var path = route.RoutePattern.Parameters.Aggregate(template, (text, parameter) => text
                .Replace($"{{{parameter.Name}:guid}}", Guid.NewGuid().ToString(), StringComparison.Ordinal)
                .Replace($"{{{parameter.Name}}}", "x", StringComparison.Ordinal));
            async Task<HttpStatusCode> AsAsync(HttpClient client) =>
                (await client.SendAsync(
                    new HttpRequestMessage(new HttpMethod(method), path) { Content = method is "GET" or "DELETE" ? null : JsonContent.Create(new { }) },
                    TestContext.Current.CancellationToken)).StatusCode;

            var answer = await AsAsync(user);
            Assert.True(answer == HttpStatusCode.Forbidden, $"{method} {template} answered {answer} to somebody without rights");
            Assert.Equal(HttpStatusCode.Unauthorized, await AsAsync(world.Factory.App()));
            if (await AsAsync(domainAdmin) != HttpStatusCode.Forbidden)
            {
                open.Add($"{method} {template.Replace(prefix, string.Empty, StringComparison.Ordinal).TrimEnd('/')}");
            }
        }

        Assert.Equal(_forDomainAdmins, open.Order(StringComparer.Ordinal));
    }
}
