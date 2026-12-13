using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Backups;
using Runova.Mail.Cli;
using Runova.Mail.Data;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Backups;

/// <summary>What <c>runova-mail</c> can do about backups, for updates and for when nothing else works.</summary>
public sealed class BackupCommandTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<(int Code, string Output, string Errors)> RunAsync(MailFactory factory, string input, params string[] args)
    {
        var settings = new ConfigurationBuilder().AddInMemoryCollection([new("Mail:DataDirectory", factory.DataDirectory)]).Build();
        using var output = new StringWriter();
        using var errors = new StringWriter();
        var code = await BackupCommands.RunAsync(settings, args, new StringReader(input), output, errors, Cancel, services =>
        {
            services.AddSingleton<TimeProvider>(factory.Time);
            services.AddSingleton<IObjectStore>(factory.Store);
            services.AddSingleton<OpenPlace>(factory.Places.Open);
        });
        // The command is a process of its own. Here its connections would stay open.
        MailDatabase.ReleasePool(MailDatabase.PathIn(factory.DataDirectory));
        return (code, output.ToString(), errors.ToString());
    }

    /// <summary>An update that went wrong: back to before it, with the mail that came since still in the old files.</summary>
    [Fact]
    public async Task A_server_goes_back_to_a_snapshot()
    {
        var world = await BackupWorld.StartAsync();
        var factory = world.Factory;
        var (code, output, _) = await RunAsync(factory, string.Empty, "backup");
        Assert.Equal(0, code);
        var name = output.Trim();
        Assert.Equal(name, Assert.Single((await world.StateAsync()).Items).Name);

        var listed = await RunAsync(factory, string.Empty, "backups");
        Assert.Contains(name, listed.Output, StringComparison.Ordinal);
        Assert.Contains("2026-12-13 09:00", listed.Output, StringComparison.Ordinal);

        await world.Admin.Mail.DeliverAsync(MailWorld.Message("later@x", "Later"));
        factory.KeepsData = true;
        await world.DisposeAsync();
        var restored = await RunAsync(factory, "\n", "restore", name);
        Assert.Equal((0, string.Empty), (restored.Code, restored.Errors));
        Assert.Contains("Restart", restored.Output, StringComparison.Ordinal);

        await using var next = new MailFactory { DataDirectory = factory.DataDirectory, Store = factory.Store, Time = factory.Time };
        next.CreateClient();
        Assert.Equal(["First"], await next.WithDbAsync(db => db.Messages.Select(m => m.Subject).ToListAsync(Cancel)));
        Assert.True(File.Exists(Path.Combine(Assert.Single(Directory.GetDirectories(next.DataDirectory, "before-restore-*")), "mail.db")));
        await next.SignInAsync("sam@example.com");
    }

    [Fact]
    public async Task The_key_can_be_read_and_given()
    {
        await using var world = await BackupWorld.StartAsync();
        var shown = await RunAsync(world.Factory, string.Empty, "recovery-key");
        Assert.Equal((0, await world.KeyAsync()), (shown.Code, shown.Output.Trim()));
        var name = (await world.BackUpAsync()).Items[0].Name;
        var copy = Path.Combine(world.Factory.DataDirectory, "from elsewhere.rmb");
        File.Copy(world.PathOf(name), copy);

        Assert.Equal(1, (await RunAsync(world.Factory, "ABCDEF\n", "restore", copy)).Code);
        Assert.Equal(1, (await RunAsync(world.Factory, "\n", "restore", "nothing.rmb")).Code);
        Assert.Empty(Directory.GetDirectories(world.Factory.DataDirectory, "restore*"));
        Assert.Equal(0, (await RunAsync(world.Factory, shown.Output, "restore", copy)).Code);
        Assert.Single(Directory.GetDirectories(world.Factory.DataDirectory, "restore.ready"));
    }

    /// <summary>Files deleted here since then are still at the place.</summary>
    [Fact]
    public async Task Mail_files_come_back_from_the_place()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        var name = (await world.BackUpAsync()).Items[0].Name;
        var files = world.Factory.Store.Names;
        await world.Factory.Store.DeleteAsync(files, Cancel);

        Assert.Equal(0, (await RunAsync(world.Factory, "\n", "restore", name)).Code);

        Assert.Equal(files.Order(), world.Factory.Store.Names.Order());
    }

    [Fact]
    public async Task Where_there_is_no_server_it_says_so()
    {
        await using var factory = new MailFactory();

        foreach (var args in new[] { new[] { "backup" }, ["recovery-key"] })
        {
            var (code, _, errors) = await RunAsync(factory, string.Empty, args);
            Assert.Equal(1, code);
            Assert.Contains("no mail database", errors, StringComparison.Ordinal);
        }

        Assert.False(File.Exists(Path.Combine(factory.DataDirectory, "mail.db")));
    }
}
