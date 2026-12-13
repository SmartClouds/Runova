using System.Net.Http.Json;
using System.Security.Cryptography;
using Runova.Mail.Backups;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Admin;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Backups;

/// <summary>A backup to a real S3 server and back out of it.</summary>
public sealed class RealPlaceTests(GarageFixture garage)
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    /// <summary>Longer than one request may carry here, so it goes up in parts.</summary>
    [Fact]
    public async Task A_very_large_object_goes_up_in_parts()
    {
        using var store = new GarageObjectStore(await garage.OptionsAsync() with { Timeout = TimeSpan.FromMinutes(5) });
        var name = $"test-{Guid.NewGuid():N}/large";
        var content = RandomNumberGenerator.GetBytes(70 * 1024 * 1024);

        await store.PutAsync(name, new MemoryStream(content), content.Length, Cancel);

        await using var opened = (await store.OpenAsync(name, Cancel))!;
        Assert.Equal(SHA256.HashData(content), await SHA256.HashDataAsync(opened, Cancel));
    }

    [Fact]
    public async Task A_server_is_backed_up_and_restored_through_it()
    {
        var options = await garage.OptionsAsync();
        object Place(string? secret = null) => new
        {
            endpoint = options.Endpoint,
            region = options.Region,
            bucket = options.Bucket,
            folder = _folder,
            accessKey = options.AccessKey,
            secretKey = secret ?? options.SecretKey,
        };
        string key;
        string name;
        await using (var old = await BackupWorld.StartAsync(new MailFactory { RealPlaces = true }))
        {
            Assert.Equal("validation-failed", await (await old.SetPlaceAsync(Place("not the secret"))).ProblemAsync());
            await BackupAsserts.OkAsync(await old.SetPlaceAsync(Place()));
            var state = await old.BackUpAsync();
            Assert.Null(state.LastProblem);
            Assert.True(state.Items[0].There);
            (name, key) = (state.Items[0].Name, await old.KeyAsync());
        }

        await using var fresh = new MailFactory { RealPlaces = true };
        var client = fresh.App();
        var found = await AdminWorld.ReadAsync<BackupDto[]>(
            await client.PostAsJsonAsync("/api/v1/setup/backups", new { code = MailFactory.SetupCode, place = Place() }, Cancel));
        Assert.Equal([name], found.Select(one => one.Name));
        await BackupAsserts.OkAsync(
            await client.PostAsJsonAsync("/api/v1/setup/restore", new { code = MailFactory.SetupCode, place = Place(), key, name, allowMissing = false }, Cancel));

        var ended = await RestoreTests.EndedAsync(client);

        Assert.Equal((null, true, 0), (ended.Problem, ended.IsReady, ended.Missing));
        Assert.NotEmpty(fresh.Store.Names);
    }

    private readonly string _folder = $"test-{Guid.NewGuid():N}";
}
