using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Web;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T035: traps live only in the core's log reading. A site's nginx configuration is byte for byte
/// the same with and without them, so nothing seen from outside tells a trap path apart.
/// </summary>
public sealed class TrapsNginxTests
{
    private const string Current = "/etc/nginx/runova/current";

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>
    /// Every file nginx reads. Each apply writes its own release folder and includes from it, so
    /// that one number is written as N; every other byte is compared as it is.
    /// </summary>
    private static async Task<SortedDictionary<string, string?>> RenderedAsync(SimulatedNginxMachine nginx, int release)
    {
        var files = new SortedDictionary<string, string?>(StringComparer.Ordinal) { [SimulatedNginxMachine.NginxConf] = nginx.Text(SimulatedNginxMachine.NginxConf) };
        await AddAsync(Current);
        foreach (var path in files.Keys.ToList())
        {
            files[path] = files[path]?.Replace($"/runova/releases/{release}/", "/runova/releases/N/", StringComparison.Ordinal);
        }

        return files;

        async Task AddAsync(string folder)
        {
            foreach (var name in await nginx.ListAsync(folder, Cancel))
            {
                var path = folder + "/" + name;
                if (nginx.Text(path) is { } text)
                {
                    files[path] = text;
                }
                else
                {
                    await AddAsync(path);
                }
            }
        }
    }

    [Fact]
    public async Task Adding_traps_changes_nothing_nginx_serves()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin);
        await using var hub = await WebHubTests.ConnectAsync(harness);
        await WebHubTests.SetUpNginxAsync(harness, hub);
        var nginx = harness.Services.GetRequiredService<SimulatedNginxMachine>();
        Assert.Empty((await hub.InvokeAsync<SiteSaveResult>(nameof(ICoreHub.SaveSite), WebHubTests.Blog(), Cancel)).Problems);
        Assert.True((await hub.InvokeAsync<NginxApplyResult>(nameof(ICoreHub.ApplyNginx), Cancel)).Applied);
        var without = await RenderedAsync(nginx, release: 2);

        Assert.Empty((await hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddTrap), new TrapRequest("blog", "/secret-admin", true), Cancel)).Problems);
        Assert.Empty((await hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddSuggestedTraps), "blog", Cancel)).Problems);
        var status = await hub.InvokeAsync<NginxStatus>(nameof(ICoreHub.GetNginxStatus), Cancel);
        Assert.True((await hub.InvokeAsync<NginxApplyResult>(nameof(ICoreHub.ApplyNginx), Cancel)).Applied);
        var with = await RenderedAsync(nginx, release: 3);

        Assert.False(status.PendingChanges);
        Assert.Contains($"{Current}/sites/blog.conf", without.Keys);
        Assert.Equal(without, with);
        Assert.All(with.Values, text => Assert.DoesNotContain("secret-admin", text, StringComparison.Ordinal));
    }
}
