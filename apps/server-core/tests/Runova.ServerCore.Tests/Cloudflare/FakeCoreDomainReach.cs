using Runova.ServerCore.Cloudflare;

namespace Runova.ServerCore.Tests.Cloudflare;

/// <summary>The core domain as seen from outside: it answers unless a test gives it a problem.</summary>
internal sealed class FakeCoreDomainReach : ICoreDomainReach
{
    public string? Problem { get; set; }

    /// <summary>The domain last asked for; null while nobody asked.</summary>
    public string? Asked { get; private set; }

    public Task<string?> ProblemAsync(string domain, CancellationToken cancellationToken)
    {
        Asked = domain;
        return Task.FromResult(Problem);
    }
}
