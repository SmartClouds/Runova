using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Security;
using Runova.ServerCore.Traffic;
using Runova.ServerCore.Web;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T035 through the hub: every role reads a site's traps and checks a path; Admins add, add the
/// suggested ones and remove; a path real visitors use is refused and the refusal is audited.
/// </summary>
public sealed class HubTrapsTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<HubConnection> ConnectAsync(AuthHarness harness)
    {
        var signedIn = await harness.SignInAsync();
        var hub = harness.Hub(signedIn.AccessToken);
        await hub.StartAsync(Cancel);
        return hub;
    }

    private static async Task SeedAsync(AuthHarness harness, string? visitedPath = null)
    {
        await using var scope = harness.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoreDbContext>();
        db.Sites.Add(new Site { Id = "blog", Settings = SiteMapping.Serialize(new SiteSettings("blog", ["blog.test"], new UpstreamTarget(UpstreamKind.ServicePort, Port: 8080))) });
        if (visitedPath is not null)
        {
            db.TrafficPathDays.Add(new TrafficPathDay { SiteId = "blog", Day = (int)(DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / RealPathCounter.DayMs), Path = visitedPath, Requests = 9, Visitors = 3 });
        }

        await db.SaveChangesAsync(Cancel);
    }

    private static async Task<List<string>> AuditAsync(AuthHarness harness)
    {
        await using var scope = harness.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<CoreDbContext>().AuditEvents
            .Where(e => e.Action.StartsWith("traps."))
            .OrderBy(e => e.Id)
            .Select(e => e.Action + ":" + e.Result + ":" + e.Target)
            .ToListAsync(Cancel);
    }

    [Fact]
    public async Task A_viewer_reads_traps_and_checks_a_path_but_changes_nothing()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Viewer, fakeClock: false);
        await SeedAsync(harness, visitedPath: "/members");
        await using var hub = await ConnectAsync(harness);

        var traps = await hub.InvokeAsync<TrapsInfo>(nameof(ICoreHub.ListTraps), "blog", Cancel);
        var check = await hub.InvokeAsync<TrapCheck>(nameof(ICoreHub.CheckTrap), new TrapRequest("blog", "/Members/", false), Cancel);
        var refusals = new[]
        {
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddTrap), new TrapRequest("blog", "/x", false), Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddSuggestedTraps), "blog", Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.RemoveTrap), "blog", 1L, Cancel)),
        };

        Assert.Empty(traps.Traps);
        Assert.Equal(4, traps.Suggested.Length);
        Assert.Equal(("/members", 9L, 3), (check.Path, check.Requests, check.Visitors));
        Assert.NotNull(check.Problem);
        Assert.All(refusals, refused => Assert.Contains("unauthorized", refused.Message, StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task An_admin_adds_traps_and_removes_one_and_every_change_is_audited()
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await SeedAsync(harness, visitedPath: "/members");
        await using var hub = await ConnectAsync(harness);

        var refused = await hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddTrap), new TrapRequest("blog", "/members", false), Cancel);
        var added = await hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddTrap), new TrapRequest("blog", "/secret-admin/", true), Cancel);
        var suggested = await hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddSuggestedTraps), "blog", Cancel);
        var trap = Assert.Single(added.Traps!.Traps);
        var removed = await hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.RemoveTrap), "blog", trap.Id, Cancel);

        Assert.Single(refused.Problems);
        Assert.Equal(("/secret-admin", true), (trap.Path, trap.Prefix));
        Assert.Equal(5, suggested.Traps!.Traps.Length);
        Assert.Equal(4, removed.Traps!.Traps.Length);
        Assert.Null(harness.Services.GetRequiredService<SiteTraps>().Current.Match("blog", "/secret-admin/x"));
        Assert.Equal(
            ["traps.add:denied:blog", "traps.add:success:blog", "traps.suggested:success:blog", "traps.remove:success:blog"],
            await AuditAsync(harness));
    }

    [Theory]
    [InlineData("nope")]
    [InlineData("Not An Id")]
    public async Task An_unknown_site_has_no_traps(string siteId)
    {
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: false);
        await using var hub = await ConnectAsync(harness);

        var refusals = new[]
        {
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapsInfo>(nameof(ICoreHub.ListTraps), siteId, Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapCheck>(nameof(ICoreHub.CheckTrap), new TrapRequest(siteId, "/x", false), Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddTrap), new TrapRequest(siteId, "/x", false), Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.AddSuggestedTraps), siteId, Cancel)),
            await Assert.ThrowsAsync<HubException>(() => hub.InvokeAsync<TrapSaveResult>(nameof(ICoreHub.RemoveTrap), siteId, 1L, Cancel)),
        };

        Assert.All(refusals, refused => Assert.EndsWith("There is no such website.", refused.Message, StringComparison.Ordinal));
    }
}
