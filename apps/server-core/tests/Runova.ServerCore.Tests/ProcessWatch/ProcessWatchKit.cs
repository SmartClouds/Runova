using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.DevHost.Fakes;
using Runova.ServerCore.Docker;
using Runova.ServerCore.ProcessWatch;
using Runova.ServerCore.Security;

namespace Runova.ServerCore.Tests.ProcessWatch;

/// <summary>A core on a fake clock with the pretend server's process table, and shortcuts for the process watch tests.</summary>
internal sealed class ProcessWatchKit : IAsyncDisposable
{
    private ProcessWatchKit(AuthHarness harness) => Harness = harness;

    public static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public AuthHarness Harness { get; }

    public IServiceProvider Services => Harness.Services;

    public FakeProcesses Processes => Services.GetRequiredService<FakeProcesses>();

    public InMemoryDockerEngine Docker => Services.GetRequiredService<InMemoryDockerEngine>();

    public ProcessWatchService Watch => Services.GetRequiredService<ProcessWatchService>();

    public static async Task<ProcessWatchKit> CreateAsync(string role = CoreRoles.Admin) =>
        new(await AuthHarness.CreateAsync(role, fakeClock: true));

    public void Tick(TimeSpan? by = null) => Harness.Clock!.Advance(by ?? TimeSpan.FromMinutes(1));

    public async Task<int> CheckAsync()
    {
        Tick();
        return await Watch.CheckAsync(Cancel);
    }

    public Task<ProcessEvidenceReport> EvidenceAsync(ProcessEvidenceQuery? query = null) => Watch.EvidenceAsync(query, Cancel);

    public async Task<ProcessEvidenceInfo> OneAsync(long id) =>
        Assert.Single((await EvidenceAsync(new ProcessEvidenceQuery(Id: id))).Items);

    public async Task<AlertInfo[]> AlertsAsync() =>
        await Services.GetRequiredService<AlertCenter>().OpenAsync(AlertKind.SuspiciousProcess, Cancel);

    public async Task<List<(string Action, string Result, string? Target, string? Parameters)>> AuditAsync(string prefix = "processes.")
    {
        await using var scope = Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoreDbContext>();
        return [.. (await db.AuditEvents.Where(e => e.Action.StartsWith(prefix)).OrderBy(e => e.Id).ToListAsync(Cancel)).Select(e => (e.Action, e.Result, e.Target, e.Parameters))];
    }

    public async Task<HubConnection> ConnectAsync()
    {
        var hub = Harness.Hub((await Harness.SignInAsync()).AccessToken);
        await hub.StartAsync(Cancel);
        return hub;
    }

    public ValueTask DisposeAsync() => Harness.DisposeAsync();
}
