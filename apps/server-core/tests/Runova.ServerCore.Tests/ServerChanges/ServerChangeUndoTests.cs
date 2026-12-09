using System.Text;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.DevHost.Fakes;
using Runova.ServerCore.ServerChanges;
using Runova.ServerCore.Tests.MalwareScan;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>
/// Undo for an added SSH key: exactly its line goes, every other byte stays, the file keeps its
/// owner and mode, and the app's own key, a removed key or a line that is there twice are refused
/// with nothing changed.
/// </summary>
public sealed class ServerChangeUndoTests
{
    private static CancellationToken Cancel => ServerChangesKit.Cancel;

    private static async Task<ServerChangeInfo> PlantedAsync(ServerChangesKit kit, int seed = 50)
    {
        kit.PlantRootKey(seed);
        await kit.CheckAsync(CheckScope.Quick);
        return (await kit.ReportAsync()).Changes.First(change => change.Kind == ServerChangeKind.SshKey);
    }

    [Fact]
    public async Task Undo_removes_exactly_the_added_line_and_keeps_owner_and_mode()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var before = kit.Files.Text("/root/.ssh/authorized_keys")!;
        var statBefore = kit.Files.Stat("/root/.ssh/authorized_keys")!;
        var change = await PlantedAsync(kit);

        var row = await kit.Changes.UndoAsync(change.Id, [], "maria", Cancel);
        var statAfter = kit.Files.Stat("/root/.ssh/authorized_keys")!;

        Assert.Equal(ServerChangeStatus.Undone, row.Status);
        Assert.Equal(before, kit.Files.Text("/root/.ssh/authorized_keys"));
        Assert.Equal((statBefore.Uid, statBefore.Gid, statBefore.Permissions), (statAfter.Uid, statAfter.Gid, statAfter.Permissions));
        Assert.Equal(["/root/.ssh/authorized_keys"], kit.Files.Replaced);
        Assert.Null(await kit.AlertAsync());
        Assert.Equal(0, await kit.CheckAsync());
        Assert.Empty(await kit.AuditAsync());
    }

    [Fact]
    public async Task Undo_keeps_a_line_added_after_the_check_and_lists_it()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var change = await PlantedAsync(kit, 51);
        var later = kit.PlantRootKey(52, "later");

        await kit.Changes.UndoAsync(change.Id, [], "maria", Cancel);

        Assert.Contains(later, kit.Files.Text("/root/.ssh/authorized_keys"), StringComparison.Ordinal);
        var waiting = Assert.Single((await kit.ReportAsync()).Changes);
        Assert.Contains("comment 'later'", waiting.Summary, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_apps_own_key_is_refused_and_nothing_changes()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var change = await PlantedAsync(kit);
        var text = kit.Files.Text("/root/.ssh/authorized_keys");

        var refused = await Assert.ThrowsAsync<ServerChangeRefusedException>(() => kit.Changes.UndoAsync(change.Id, [change.Key!.Fingerprint], "maria", Cancel));

        Assert.Contains("the app signs in", refused.Message, StringComparison.Ordinal);
        Assert.Equal(text, kit.Files.Text("/root/.ssh/authorized_keys"));
        Assert.Empty(kit.Files.Replaced);
    }

    [Fact]
    public async Task A_key_that_is_there_twice_is_refused()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var key = kit.PlantRootKey(53);
        kit.Files.Write("/home/ubuntu/.ssh/authorized_keys", kit.Files.Text("/home/ubuntu/.ssh/authorized_keys") + $"ssh-ed25519 {key} laptop\n", 0b110_000_000, 1000, 1000);
        kit.Files.Append("/root/.ssh/authorized_keys", $"ssh-ed25519 {key} laptop");
        await kit.CheckAsync(CheckScope.Quick);
        var change = (await kit.ReportAsync()).Changes.First(c => c.Key?.User == "root");

        var refused = await Assert.ThrowsAsync<ServerChangeRefusedException>(() => kit.Changes.UndoAsync(change.Id, [], "maria", Cancel));

        Assert.Contains("more than once", refused.Message, StringComparison.Ordinal);
        Assert.Empty(kit.Files.Replaced);
    }

    [Fact]
    public async Task A_key_already_removed_is_refused()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        var original = kit.Files.Text("/root/.ssh/authorized_keys")!;
        var change = await PlantedAsync(kit);
        kit.Tick();
        kit.Files.Write("/root/.ssh/authorized_keys", original, 0b110_000_000);

        var refused = await Assert.ThrowsAsync<ServerChangeRefusedException>(() => kit.Changes.UndoAsync(change.Id, [], "maria", Cancel));

        Assert.Contains("still waiting", refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Anything_but_an_added_key_is_refused()
    {
        await using var kit = await ServerChangesKit.WithBaselineAsync();
        kit.Files.Append("/etc/passwd", "eve:x:1003:1003::/home/eve:/bin/bash");
        await kit.CheckAsync();
        var user = Assert.Single((await kit.ReportAsync()).Changes);

        Assert.False(user.CanUndo);
        await Assert.ThrowsAsync<ServerChangeRefusedException>(() => kit.Changes.UndoAsync(user.Id, [], "maria", Cancel));
    }

    [Fact]
    public void The_real_file_writer_removes_one_line_keeps_every_other_byte_and_gives_the_owner_back()
    {
        var root = Directory.CreateTempSubdirectory("server-files-");
        try
        {
            var owners = new FakeFileOwners();
            var files = new LinuxServerFiles(owners, root.FullName);
            var folder = Path.Combine(root.FullName, "root", ".ssh");
            Directory.CreateDirectory(folder);
            var path = Path.Combine(folder, "authorized_keys");
            var keep = $"ssh-ed25519 {TestKeys.Ed25519(1)} keep\r\n# comment ü\n";
            var drop = $"ssh-ed25519 {TestKeys.Ed25519(2)} drop\n";
            File.WriteAllBytes(path, Encoding.UTF8.GetBytes(keep + drop + "tail without newline"));
            if (!OperatingSystem.IsWindows())
            {
                File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            }

            var stat = files.Stat("/root/.ssh/authorized_keys")!;
            var bytes = files.Read("/root/.ssh/authorized_keys", 4096, out _)!;
            files.Replace("/root/.ssh/authorized_keys", AuthorizedKeys.WithoutLine(bytes, 3), stat);

            Assert.Equal(keep + "tail without newline", File.ReadAllText(path));
            var (_, uid, gid) = Assert.Single(owners.Changes);
            Assert.Equal((stat.Uid, stat.Gid), (uid, gid));
            Assert.Single(Directory.GetFiles(folder));
            if (!OperatingSystem.IsWindows())
            {
                Assert.Equal(UnixFileMode.UserRead | UnixFileMode.UserWrite, File.GetUnixFileMode(path));
            }
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    [Fact]
    public void The_real_file_writer_refuses_a_file_that_changed_since_it_was_read()
    {
        var root = Directory.CreateTempSubdirectory("server-files-");
        try
        {
            var files = new LinuxServerFiles(new FakeFileOwners(), root.FullName);
            var path = Path.Combine(root.FullName, "keys");
            File.WriteAllText(path, "one\n");
            var stat = files.Stat("/keys")!;
            File.WriteAllText(path, "one\ntwo, longer\n");

            Assert.Throws<IOException>(() => files.Replace("/keys", [], stat));
            Assert.Equal("one\ntwo, longer\n", File.ReadAllText(path));
        }
        finally
        {
            root.Delete(recursive: true);
        }
    }

    [Fact]
    public void The_fake_keeps_owner_and_mode_too()
    {
        var files = new FakeServerFiles(TimeProvider.System);
        var stat = files.Stat("/home/ubuntu/.ssh/authorized_keys")!;

        files.Replace("/home/ubuntu/.ssh/authorized_keys", [], stat);

        var after = files.Stat("/home/ubuntu/.ssh/authorized_keys")!;
        Assert.Equal((1000, 1000, 0b110_000_000), (after.Uid, after.Gid, after.Permissions));
    }
}
