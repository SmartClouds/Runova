using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Backups;
using Runova.Mail.Security;
using Runova.Mail.Tests.Admin;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Backups;

/// <summary>A server with mail on it, its owner, and a place for backups.</summary>
internal sealed class BackupWorld : IAsyncDisposable
{
    private BackupWorld(AdminWorld admin) => Admin = admin;

    public AdminWorld Admin { get; }

    public MailFactory Factory => Admin.Factory;

    public HttpClient Owner => Admin.Owner;

    public HttpClient Sam { get; private set; } = null!;

    public FakePlaces Places => Factory.Places;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public static async Task<BackupWorld> StartAsync(MailFactory? factory = null)
    {
        var world = new BackupWorld(await AdminWorld.StartAsync(factory));
        (_, world.Sam) = await world.Admin.JoinsAsync("sam@example.com");
        await world.Admin.Mail.DeliverAsync(MailWorld.Message("first@x", "First", text: "About the garden"));
        return world;
    }

    public Task<HttpResponseMessage> SetPlaceAsync(object? request = null) =>
        Owner.PutAsJsonAsync("/api/v1/admin/backups/place", request ?? FakePlaces.Request(), Cancel);

    public async Task<BackupsDto> StateAsync() => (await Owner.GetFromJsonAsync<BackupsDto>("/api/v1/admin/backups", Cancel))!;

    /// <summary>Presses the button and waits until it is done.</summary>
    public async Task<BackupsDto> BackUpAsync()
    {
        var started = await Owner.PostAsync("/api/v1/admin/backups", null, Cancel);
        Assert.Equal(HttpStatusCode.Accepted, started.StatusCode);
        return await DoneAsync();
    }

    public async Task<BackupsDto> DoneAsync()
    {
        for (var i = 0; i < 600; i++)
        {
            if (await StateAsync() is { Running: null } state)
            {
                return state;
            }

            await Task.Delay(50, Cancel);
        }

        throw new TimeoutException("The backup did not end.");
    }

    public async Task<string> KeyAsync() =>
        (await AdminWorld.ReadAsync<RecoveryKeyDto>(await Owner.PostAsync("/api/v1/admin/backups/key", null, Cancel))).Key;

    public Task RunIfDueAsync() => Factory.Services.GetRequiredService<BackupRunner>().RunIfDueAsync(Cancel);

    public string PathOf(string name) => Path.Combine(Factory.DataDirectory, "backups", name);

    public ValueTask DisposeAsync() => Admin.DisposeAsync();
}
