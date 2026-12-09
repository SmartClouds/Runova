using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.DevHost.Fakes;
using Runova.ServerCore.Security;
using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>A core on a fake clock with the pretend server's files, and shortcuts for the Server changes tests.</summary>
internal sealed class ServerChangesKit : IAsyncDisposable
{
    private ServerChangesKit(AuthHarness harness) => Harness = harness;

    public static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public AuthHarness Harness { get; }

    public IServiceProvider Services => Harness.Services;

    public FakeServerFiles Files => Services.GetRequiredService<FakeServerFiles>();

    public ServerChangesService Changes => Services.GetRequiredService<ServerChangesService>();

    public ExpectedServerChanges Expected => Services.GetRequiredService<ExpectedServerChanges>();

    public static async Task<ServerChangesKit> CreateAsync(string role = CoreRoles.Admin) =>
        new(await AuthHarness.CreateAsync(role, fakeClock: true));

    /// <summary>The first check: the baseline, taken quietly.</summary>
    public static async Task<ServerChangesKit> WithBaselineAsync(string role = CoreRoles.Admin)
    {
        var kit = await CreateAsync(role);
        await kit.CheckAsync();
        return kit;
    }

    public void Tick(int seconds = 1) => Harness.Clock!.Advance(TimeSpan.FromSeconds(seconds));

    public async Task<int> CheckAsync(CheckScope scope = CheckScope.Everything)
    {
        Tick();
        return await Changes.CheckAsync(scope, Cancel);
    }

    public Task<ServerChangesReport> ReportAsync(ServerChangesQuery? query = null) => Changes.ReportAsync(query, Cancel);

    public async Task<AlertInfo?> AlertAsync() =>
        (await Services.GetRequiredService<AlertCenter>().OpenAsync(AlertKind.ServerChanged, Cancel)).SingleOrDefault();

    public async Task<List<(string Action, string Result, string? Parameters)>> AuditAsync(string prefix = "serverchanges.")
    {
        await using var scope = Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<CoreDbContext>();
        return [.. (await db.AuditEvents.Where(e => e.Action.StartsWith(prefix)).OrderBy(e => e.Id).ToListAsync(Cancel)).Select(e => (e.Action, e.Result, Decoded(e.Parameters)))];
    }

    /// <summary>The audit row's parameters as plain "name: value" lines, so a quote in a reason reads as a quote.</summary>
    private static string? Decoded(string? parameters) =>
        parameters is null
            ? null
            : string.Join(Environment.NewLine, System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string?>>(parameters)!.Select(pair => $"{pair.Key}: {pair.Value}"));

    /// <summary>Plants a new key for root and returns its base64 blob.</summary>
    public string PlantRootKey(int seed = 50, string comment = "laptop")
    {
        Tick();
        var key = TestKeys.Ed25519(seed);
        Files.Append("/root/.ssh/authorized_keys", $"ssh-ed25519 {key} {comment}");
        return key;
    }

    public async Task<HubConnection> ConnectAsync(bool stepUp)
    {
        var hub = Harness.Hub((await Harness.SignInAsync()).AccessToken);
        await hub.StartAsync(Cancel);
        if (stepUp)
        {
            await hub.InvokeAsync<StepUpResponse>(nameof(ICoreHub.StepUp), new StepUpRequest(AuthHarness.Password), Cancel);
        }

        return hub;
    }

    public ValueTask DisposeAsync() => Harness.DisposeAsync();
}
