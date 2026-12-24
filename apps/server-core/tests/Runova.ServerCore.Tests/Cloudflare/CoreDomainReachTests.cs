using System.Net;
using Runova.ServerCore.Cloudflare;
using Runova.ServerCore.CoreDomain;

namespace Runova.ServerCore.Tests.Cloudflare;

/// <summary>
/// The core asking its own domain from outside. The core's refusal proves the whole way in works;
/// what Cloudflare answers for its own reasons (a login, a challenge, a rule that blocks this
/// server) proves nothing against it; everything else means nobody gets in.
/// </summary>
public sealed class CoreDomainReachTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private sealed class Answers(Func<HttpRequestMessage, HttpResponseMessage> answer) : HttpMessageHandler
    {
        public HttpRequestMessage? Asked { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Asked = request;
            return Task.FromResult(answer(request));
        }
    }

    private static HttpResponseMessage Response(int status, params (string Name, string Value)[] headers)
    {
        var response = new HttpResponseMessage((HttpStatusCode)status);
        foreach (var (name, value) in headers)
        {
            response.Headers.TryAddWithoutValidation(name, value);
        }

        return response;
    }

    private static async Task<string?> AskAsync(Func<HttpRequestMessage, HttpResponseMessage> answer)
    {
        using var reach = new HttpCoreDomainReach(new Answers(answer));
        return await reach.ProblemAsync("core.example.com", Cancel);
    }

    [Fact]
    public async Task The_cores_own_refusal_proves_the_way_in()
    {
        var handler = new Answers(_ => Response(403, (CoreDomainSettings.RefusalHeader, "deviceProofInvalid")));
        using var reach = new HttpCoreDomainReach(handler);

        Assert.Null(await reach.ProblemAsync("core.example.com", Cancel));
        Assert.Equal("https://core.example.com/api/v1/health", handler.Asked!.RequestUri!.ToString());
        Assert.False(handler.Asked.Headers.Contains(CoreDomainSettings.ProofHeader));
    }

    [Fact]
    public async Task What_cloudflare_answers_for_itself_proves_nothing_against_the_domain()
    {
        Assert.Null(await AskAsync(_ => Response(302, ("Location", "https://team.cloudflareaccess.com/cdn-cgi/access/login/core.example.com"))));
        Assert.Null(await AskAsync(_ => Response(503, ("cf-mitigated", "challenge"))));
        Assert.Null(await AskAsync(_ => Response(403, ("cf-ray", "8a1-FRA"))));
        Assert.Null(await AskAsync(_ => Response(429, ("cf-ray", "8a1-FRA"))));
    }

    [Theory]
    [InlineData(200)]
    [InlineData(404)]
    [InlineData(502)]
    [InlineData(522)]
    [InlineData(530)]
    public async Task Any_other_answer_means_the_core_is_not_behind_the_name(int status)
    {
        var problem = await AskAsync(_ => Response(status, ("cf-ray", "8a1-FRA")));

        Assert.Contains($"{status}", problem, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_redirect_elsewhere_is_not_the_access_login()
    {
        Assert.NotNull(await AskAsync(_ => Response(302, ("Location", "https://cloudflareaccess.com.evil.example/login"))));
        Assert.NotNull(await AskAsync(_ => Response(301, ("Location", "/elsewhere"))));
    }

    [Fact]
    public async Task A_name_that_does_not_resolve_and_a_silent_edge_are_problems_in_words()
    {
        var missing = await AskAsync(_ => throw new HttpRequestException(HttpRequestError.NameResolutionError, "No such host"));
        var silent = await AskAsync(_ => throw new TaskCanceledException());

        Assert.Contains("DNS record", missing, StringComparison.Ordinal);
        Assert.Contains("no answer", silent, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_stopped_host_cancels_instead_of_reporting_a_problem()
    {
        using var stopped = new CancellationTokenSource();
        await stopped.CancelAsync();
        using var reach = new HttpCoreDomainReach(new Answers(_ => throw new TaskCanceledException()));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => reach.ProblemAsync("core.example.com", stopped.Token));
    }
}
