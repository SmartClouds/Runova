using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Cloudflare;

public sealed class ServerSecretsTests : IAsyncDisposable
{
    private readonly MailFactory _factory = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private ServerSecrets Secrets => _factory.Services.GetRequiredService<ServerSecrets>();

    public ValueTask DisposeAsync() => _factory.DisposeAsync();

    [Fact]
    public async Task A_secret_comes_back_and_can_be_changed_and_forgotten()
    {
        Assert.Null(await Secrets.ReadAsync("token", Cancel));

        await Secrets.WriteAsync("token", "one", Cancel);
        Assert.Equal("one", await Secrets.ReadAsync("token", Cancel));
        await Secrets.WriteAsync("token", "two", Cancel);
        Assert.Equal("two", await Secrets.ReadAsync("token", Cancel));

        await Secrets.ForgetAsync("token", Cancel);
        await Secrets.ForgetAsync("token", Cancel);
        Assert.Null(await Secrets.ReadAsync("token", Cancel));
        Assert.Empty(await _factory.WithDbAsync(db => db.Secrets.ToListAsync(Cancel)));
    }

    [Fact]
    public async Task What_is_stored_says_nothing()
    {
        await Secrets.WriteAsync("token", "cf-very-secret", Cancel);

        var stored = Assert.Single(await _factory.WithDbAsync(db => db.Secrets.ToListAsync(Cancel)));
        Assert.DoesNotContain("cf-very-secret", stored.Value, StringComparison.Ordinal);
    }

    /// <summary>Somebody who can write to the database can not pass one secret off as another.</summary>
    [Fact]
    public async Task A_secret_works_only_under_its_own_name()
    {
        await Secrets.WriteAsync("one", "first", Cancel);
        await Secrets.WriteAsync("two", "second", Cancel);
        await _factory.WithDbAsync(async db =>
        {
            var one = await db.Secrets.SingleAsync(s => s.Name == "one", Cancel);
            return await db.Secrets.Where(s => s.Name == "two").ExecuteUpdateAsync(set => set.SetProperty(s => s.Value, one.Value), Cancel);
        });

        await Assert.ThrowsAsync<System.Security.Cryptography.CryptographicException>(() => Secrets.ReadAsync("two", Cancel));
    }

    [Fact]
    public async Task Made_by_many_at_once_it_is_one()
    {
        var secrets = Secrets;
        var made = await Task.WhenAll(Enumerable.Range(0, 8).Select(_ => Task.Run(() => secrets.ReadOrMakeAsync("shared", Cancel), Cancel)));

        Assert.Single(made.Distinct());
        Assert.Equal(made[0], await Secrets.ReadAsync("shared", Cancel));
    }
}
