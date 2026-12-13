using System.Formats.Tar;
using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Runova.Mail.Api;
using Runova.Mail.Backups;
using Runova.Mail.Data;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Admin;
using Runova.Mail.Tests.Infrastructure;
using Runova.Mail.Tests.Sending;

namespace Runova.Mail.Tests.Backups;

/// <summary>A new server takes the place of one that is gone.</summary>
public sealed class RestoreTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static Task<HttpResponseMessage> StartAsync(
        HttpClient client, string key, string name, string code = MailFactory.SetupCode, bool allowMissing = false, object? place = null) =>
        client.PostAsJsonAsync("/api/v1/setup/restore", new { code, place = place ?? FakePlaces.Request(), key, name, allowMissing }, Cancel);

    internal static async Task<RestoreStateDto> EndedAsync(HttpClient client)
    {
        for (var i = 0; i < 1200; i++)
        {
            var state = (await client.GetFromJsonAsync<RestoreStateDto>("/api/v1/setup/restore", Cancel))!;
            if (state.Problem is not null || state.IsReady)
            {
                return state;
            }

            await Task.Delay(25, Cancel);
        }

        throw new TimeoutException("The restore did not end.");
    }

    /// <summary>Stops a server and starts another on the same data, as the container does.</summary>
    private static async Task<MailFactory> RestartAsync(MailFactory old)
    {
        old.KeepsData = true;
        await old.DisposeAsync();
        var next = new MailFactory { DataDirectory = old.DataDirectory, Store = old.Store, Places = old.Places, Time = old.Time };
        next.CreateClient();
        return next;
    }

    /// <summary>Every row of every table but those that say what this very server did.</summary>
    private static async Task<Dictionary<string, string[]>> EverythingAsync(MailFactory factory)
    {
        string[] own = ["Sessions", "BackupSetups", "AuditEvents", "AuditAnchors"];
        string[] changed = ["Revision", "ForgottenBefore"];
        await using var db = await factory.Services.GetRequiredService<IDbContextFactory<MailDbContext>>().CreateDbContextAsync(Cancel);
        await db.Database.OpenConnectionAsync(Cancel);
        var tables = new Dictionary<string, string[]>();
        foreach (var table in db.Model.GetEntityTypes().Select(t => t.GetTableName()!).Distinct().Except(own))
        {
            await using var command = db.Database.GetDbConnection().CreateCommand();
            // The names come from the model.
            command.CommandText = $"SELECT * FROM \"{table}\"";
            await using var reader = await command.ExecuteReaderAsync(Cancel);
            var rows = new List<string>();
            while (await reader.ReadAsync(Cancel))
            {
                rows.Add(string.Join('|', Enumerable.Range(0, reader.FieldCount)
                    .Where(i => table != "Mailboxes" || !changed.Contains(reader.GetName(i)))
                    .Select(i => reader.GetValue(i) is byte[] bytes ? Convert.ToHexString(bytes) : Convert.ToString(reader.GetValue(i), System.Globalization.CultureInfo.InvariantCulture))));
            }

            tables[table] = [.. rows.Order(StringComparer.Ordinal)];
        }

        return tables;
    }

    /// <summary>AC5.</summary>
    [Fact]
    public async Task A_new_server_has_everything_of_the_old_one()
    {
        var places = new FakePlaces();
        Dictionary<string, string[]> before;
        string key;
        string name;
        string since;
        Guid withFile;
        await using (var old = await SendingWorld.StartAsync())
        {
            await AdminWorld.ReadAsync<PlaceDto>(await old.Owner.PutAsJsonAsync("/api/v1/admin/backups/place", FakePlaces.Request(folder: "mine"), Cancel));
            var attached = await old.Sam.GetsAsync("a@x", "With a file", headers: ["X-Nothing: 1"]);
            await old.Cloudflare.IngestAsync(
                Encoding.UTF8.GetBytes("From: kim@example.org\r\nSubject: Report\r\nMessage-ID: <r@x>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nAbout tomatoes\r\n--b\r\nContent-Type: text/csv; name=r.csv\r\nContent-Disposition: attachment; filename=r.csv\r\n\r\n1;2;3\r\n--b--\r\n"),
                "sam@example.com");
            withFile = (await old.Mail.MessagesAsync(old.Sam.Mailbox.Id)).Single(m => m.HasFiles).Id;
            await AdminWorld.ReadAsync<LabelDto>(await old.Sam.Client.PostAsJsonAsync("/api/v1/mail/labels", new { name = "Garden", color = "green" }, Cancel));
            await old.SendsAsync(await old.WritesAsync("Sent before"));
            var draft = await old.WritesAsync("Not sent yet");
            await BackupAsserts.OkAsync(await old.Sam.Client.PostAsync($"/api/v1/mail/drafts/{draft.Id}/files?name=a.txt", new ByteArrayContent([7, 8, 9]), Cancel));
            since = (await old.Sam.GetAsync<ChangesDto>("/changes")).Next;
            await old.LaterAsync(TimeSpan.Zero);
            Assert.True(attached.Size > 0);

            before = await EverythingAsync(old.Factory);
            Assert.Equal(HttpStatusCode.Accepted, (await old.Owner.PostAsync("/api/v1/admin/backups", null, Cancel)).StatusCode);
            BackupsDto state;
            do
            {
                await Task.Delay(50, Cancel);
                state = (await old.Owner.GetFromJsonAsync<BackupsDto>("/api/v1/admin/backups", Cancel))!;
            }
            while (state.Running is not null);

            Assert.Null(state.LastProblem);
            name = Assert.Single(state.Items).Name;
            key = (await AdminWorld.ReadAsync<RecoveryKeyDto>(await old.Owner.PostAsync("/api/v1/admin/backups/key", null, Cancel))).Key;
            places.Buckets["backups"] = old.Factory.Places.Bucket;
        }

        // Another machine, with an empty store and keys of its own.
        var fresh = new MailFactory { Places = places };
        var client = fresh.App();
        var place = FakePlaces.Request(folder: "mine");
        var found = await AdminWorld.ReadAsync<BackupDto[]>(await client.PostAsJsonAsync("/api/v1/setup/backups", new { code = MailFactory.SetupCode, place }, Cancel));
        Assert.Equal([name], found.Select(f => f.Name));
        Assert.Equal(HttpStatusCode.Accepted, (await StartAsync(client, key, name, place: place)).StatusCode);
        var ended = await EndedAsync(client);
        Assert.Equal((null, true), (ended.Problem, ended.IsReady));
        Assert.True(ended.Done == ended.Total && ended.Total > 5);

        // It stops by itself, after whoever waits has seen that it is done.
        var stopping = fresh.Services.GetRequiredService<IHostApplicationLifetime>().ApplicationStopping;
        Assert.False(stopping.IsCancellationRequested);
        for (var i = 0; i < 200 && !stopping.IsCancellationRequested; i++)
        {
            fresh.Time.Advance(TimeSpan.FromSeconds(1));
            await Task.Delay(20, Cancel);
        }

        Assert.True(stopping.IsCancellationRequested);

        await using var restored = await RestartAsync(fresh);
        var after = await EverythingAsync(restored);
        Assert.Equal(before.Keys, after.Keys);
        // Made by the first backup itself, and in it: what was written down goes on opening the next ones.
        after["Secrets"] = [.. after["Secrets"].Where(row => !row.StartsWith("backup.recoveryKey|", StringComparison.Ordinal))];
        Assert.All(before, table => Assert.Equal(table.Value, after[table.Key]));
        Assert.Equal(key, RecoveryKey.Format(await restored.Services.GetRequiredService<Snapshots>().KeyAsync(Cancel)));

        var sam = restored.App((await restored.SignInAsync("sam@example.com")).AccessToken);
        Assert.Equal("1;2;3", await sam.GetStringAsync($"/api/v1/mail/messages/{withFile}/attachments/0", Cancel));
        Assert.Equal("Report", Assert.Single((await sam.GetFromJsonAsync<ThreadPageDto>("/api/v1/mail/threads?q=tomatoes", Cancel))!.Items).Subject);
        // A phone that knows the old server starts over, because numbers would be given out twice otherwise.
        Assert.Equal("resync-required", await (await sam.GetAsync($"/api/v1/mail/changes?since={Uri.EscapeDataString(since)}", Cancel)).ProblemAsync());

        // Backups go on at the same place, and what the server sends with still opens.
        var owner = restored.App((await restored.SignInAsync(MailFactory.OwnerEmail)).AccessToken);
        var now = (await owner.GetFromJsonAsync<BackupsDto>("/api/v1/admin/backups", Cancel))!;
        Assert.Equal(("mine", null), (now.Place!.Folder, now.PlaceProblem));
        var secrets = restored.Services.GetRequiredService<ServerSecrets>();
        foreach (var secret in await restored.WithDbAsync(db => db.Secrets.Where(s => s.Name != MailFiles.KeyName).Select(s => s.Name).ToListAsync(Cancel)))
        {
            Assert.NotEmpty((await secrets.ReadAsync(secret, Cancel))!);
        }
    }

    /// <summary>Between the backup and the end of the old server it may have gone out. Nobody knows, so the person decides.</summary>
    [Fact]
    public async Task Mail_that_was_waiting_does_not_go_out_a_second_time()
    {
        await using var old = await SendingWorld.StartAsync();
        old.Senders.Instead.Add(("POST /emails", () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
        var waits = await old.SendsAsync(await old.WritesAsync("Waits"));
        var later = await old.WritesAsync("Next week");
        await BackupAsserts.OkAsync(await old.PressSendAsync(later, at: old.Factory.Time.GetUtcNow().AddDays(7).ToUnixTimeMilliseconds()));
        var soon = await old.WritesAsync("In an hour");
        await BackupAsserts.OkAsync(await old.PressSendAsync(soon, at: old.Factory.Time.GetUtcNow().AddHours(1).ToUnixTimeMilliseconds()));
        using var copy = await old.Factory.Services.GetRequiredService<Snapshots>().CopyAsync(Cancel);

        // Restored at once, only the one that was tried is unsure. Its next try is still to come.
        using (var atOnce = await old.Factory.Services.GetRequiredService<Snapshots>().CopyAsync(Cancel))
        {
            await using var first = atOnce.Open();
            Assert.True(await first.Outgoing.AnyAsync(o => o.Id == waits.Id && o.DueAt > old.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), Cancel));
            await Restores.FitInAsync(first, old.Factory.Time.GetUtcNow(), Cancel);
            Assert.Equal(new[] { later.Id, soon.Id }.Order(), (await first.Outgoing.Where(o => o.DueAt != null).Select(o => o.Id).ToListAsync(Cancel)).Order());
        }

        old.Factory.Time.Advance(TimeSpan.FromHours(2));
        await using var db = copy.Open();
        await Restores.FitInAsync(db, old.Factory.Time.GetUtcNow(), Cancel);

        var rows = await db.Messages.AsNoTracking().Where(m => m.SendState != null).ToDictionaryAsync(m => m.Id, Cancel);
        Assert.Equal((SendStates.Failed, SendStates.Failed, SendStates.Scheduled), (rows[waits.Id].SendState, rows[soon.Id].SendState, rows[later.Id].SendState));
        Assert.Contains("may have gone out", rows[soon.Id].SendProblem, StringComparison.Ordinal);
        Assert.Null(rows[soon.Id].SendAt);
        Assert.Equal([later.Id], await db.Outgoing.Where(o => o.DueAt != null).Select(o => o.Id).ToListAsync(Cancel));
        Assert.Equal(0, await db.Sessions.CountAsync(Cancel));
    }

    /// <summary>AC6. Each of these is refused in words, and the server is as it was.</summary>
    [Fact]
    public async Task A_backup_that_is_not_whole_changes_nothing()
    {
        var places = new FakePlaces();
        await using var old = new MailFactory { Places = places };
        var world = await old.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner);
        using (var copy = await old.Services.GetRequiredService<Snapshots>().CopyAsync(Cancel))
        {
            await old.Services.GetRequiredService<Snapshots>().SealAsync(copy, Cancel);
        }

        var snapshots = old.Services.GetRequiredService<Snapshots>();
        var key = RecoveryKey.Format(await snapshots.KeyAsync(Cancel));
        var name = Assert.Single(snapshots.List()).Name;
        var good = await File.ReadAllBytesAsync(snapshots.Find(name)!, Cancel);
        var files = await SnapshotFileEditor.OpenAsync(good, key);
        Assert.NotNull(world.Client);

        async Task<byte[]> WithAsync(string entry, byte[]? content, params TarEntry[] more)
        {
            var changed = new Dictionary<string, byte[]>(files);
            if (content is null)
            {
                changed.Remove(entry);
            }
            else
            {
                changed[entry] = content;
            }

            return await SnapshotFileEditor.CloseAsync(changed, key, more);
        }

        var flipped = good.ToArray();
        flipped[flipped.Length / 2] ^= 1;
        var lastByte = good.ToArray();
        lastByte[^1] ^= 1;
        var database = files["mail.db"];
        var keyFile = files.Keys.First(f => f.StartsWith("keys/", StringComparison.Ordinal));
        var torn = database.ToArray();
        RandomNumberGenerator.Fill(torn.AsSpan(8192, 60_000));
        var big = await WithAsync("mail.db", await SnapshotFileEditor.ChangedAsync(database, "INSERT INTO Secrets VALUES ('big', hex(randomblob(200000)))"));
        var longer = await SnapshotFileEditor.LongerAsync(good, key);
        var whole = ObjectCipher.ChunkSize + ObjectCipher.TagSize;
        var bad = new Dictionary<string, (byte[] Content, string Words)>
        {
            ["one bit in the middle"] = (flipped, "damaged"),
            ["one bit at the end"] = (lastByte, "damaged"),
            ["the end is missing"] = (good[..^1000], "damaged"),
            ["cut between two pieces"] = (big[..(ObjectCipher.HeaderSize + ObjectCipher.ChunkSize + ObjectCipher.TagSize)], "damaged"),
            ["cut after all that is read"] = (longer[..(ObjectCipher.HeaderSize + ((longer.Length - ObjectCipher.HeaderSize - 1) / whole * whole))], "damaged"),
            ["a secret of nobody"] = (big, "keys"),
            ["something else"] = (RandomNumberGenerator.GetBytes(5000), "damaged"),
            ["nothing"] = ([], "damaged"),
            ["no manifest"] = (await WithAsync("manifest.json", null), "not a backup"),
            ["a newer kind"] = (await WithAsync("manifest.json", "{\"Format\":2,\"Version\":\"9.0.0\",\"MadeAt\":1}"u8.ToArray()), "newer version"),
            ["no database"] = (await WithAsync("mail.db", null), "not a backup"),
            ["no keys"] = (await SnapshotFileEditor.CloseAsync(files.Where(f => !f.Key.StartsWith("keys/", StringComparison.Ordinal)), key), "not a backup"),
            ["keys of another server"] = (await WithAsync(keyFile, "<key/>"u8.ToArray()), "keys"),
            ["a file where none belongs"] = (await WithAsync("../evil.txt", [1]), "not a backup"),
            ["a key above its folder"] = (await WithAsync("keys/../../evil.xml", [1]), "not a backup"),
            ["a link"] = (await WithAsync("manifest.json", files["manifest.json"], new PaxTarEntry(TarEntryType.SymbolicLink, "keys/key-1.xml") { LinkName = "/etc/passwd" }), "not a backup"),
            ["a database that is none"] = (await WithAsync("mail.db", RandomNumberGenerator.GetBytes(9000)), "damaged"),
            ["a torn database"] = (await WithAsync("mail.db", torn), "damaged"),
            ["an index on the pages of another"] = (
                await WithAsync("mail.db", await SnapshotFileEditor.ChangedAsync(database, """
                    PRAGMA writable_schema = ON;
                    UPDATE sqlite_master SET rootpage = (SELECT rootpage FROM sqlite_master WHERE name = 'Labels') WHERE name = 'Rules';
                    """)), "damaged"),
            ["a database of a newer version"] = (
                await WithAsync("mail.db", await SnapshotFileEditor.ChangedAsync(database, "INSERT INTO __EFMigrationsHistory VALUES ('29990101000000_Later', '99')")), "newer version"),
            ["nobody in charge"] = (await WithAsync("mail.db", await SnapshotFileEditor.ChangedAsync(database, "DELETE FROM Users")), "owner"),
        };

        await using var fresh = new MailFactory { Places = places };
        var client = fresh.App();
        foreach (var (what, (content, words)) in bad)
        {
            places.Bucket["backups/" + name] = content;
            Assert.Equal(HttpStatusCode.Accepted, (await StartAsync(client, key, name)).StatusCode);
            var state = await EndedAsync(client);
            Assert.False(state.IsReady, what);
            Assert.True(state.Problem?.Contains(words, StringComparison.OrdinalIgnoreCase), $"{what}: {state.Problem}");
            Assert.Empty(Directory.EnumerateDirectories(fresh.DataDirectory, "restore*"));
            Assert.False(File.Exists(Path.Combine(fresh.DataDirectory, "evil.txt")) || File.Exists(Path.Combine(fresh.DataDirectory, "..", "evil.txt")), what);
        }

        places.Bucket["backups/" + name] = good;
        var otherKey = RecoveryKey.Format(RandomNumberGenerator.GetBytes(RecoveryKey.Size));
        Assert.Equal(HttpStatusCode.Accepted, (await StartAsync(client, otherKey, name)).StatusCode);
        Assert.Contains("recovery key", (await EndedAsync(client)).Problem, StringComparison.OrdinalIgnoreCase);

        // And the good one still works after all of that.
        Assert.Equal(HttpStatusCode.Accepted, (await StartAsync(client, key, name)).StatusCode);
        Assert.Null((await EndedAsync(client)).Problem);
    }

    [Fact]
    public async Task Missing_or_damaged_mail_is_counted_and_only_left_out_when_somebody_says_so()
    {
        var places = new FakePlaces();
        string key;
        string name;
        await using (var old = await BackupWorld.StartAsync())
        {
            places.Buckets["backups"] = old.Places.Bucket;
            await BackupAsserts.OkAsync(await old.SetPlaceAsync());
            await old.Admin.Mail.DeliverAsync(MailWorld.Message("second@x"));
            name = (await old.BackUpAsync()).Items[0].Name;
            key = await old.KeyAsync();
        }

        var mail = places.Bucket.Names.Where(n => n.StartsWith("mail/", StringComparison.Ordinal)).ToList();
        await places.Bucket.DeleteAsync([mail[0]], Cancel);
        places.Bucket[mail[1]][^1] ^= 1;
        await using var fresh = new MailFactory { Places = places };
        var client = fresh.App();

        await BackupAsserts.OkAsync(await StartAsync(client, key, name));
        var refused = await EndedAsync(client);
        Assert.Equal((2, false), (refused.Missing, refused.IsReady));
        Assert.Contains("2 mail files", refused.Problem, StringComparison.Ordinal);

        await BackupAsserts.OkAsync(await StartAsync(client, key, name, allowMissing: true));
        var ended = await EndedAsync(client);
        Assert.Equal((null, 2, true), (ended.Problem, ended.Missing, ended.IsReady));
        Assert.Equal(2, fresh.Store.Names.Count);
    }

    [Fact]
    public async Task Only_whoever_has_the_setup_code_of_an_empty_server_can_restore()
    {
        await using var fresh = new MailFactory();
        _ = fresh.Places.Bucket;
        var client = fresh.App();
        var key = RecoveryKey.Format(RandomNumberGenerator.GetBytes(RecoveryKey.Size));
        const string name = "runova-mail-20261213-090000.rmb";

        Assert.Equal("validation-failed", await (await StartAsync(client, key, name, code: "WRONG-CODE-1234")).ProblemAsync());
        Assert.Equal("validation-failed", await (await client.PostAsJsonAsync("/api/v1/setup/backups", new { code = "WRONG-CODE-1234", place = FakePlaces.Request() }, Cancel)).ProblemAsync());
        Assert.Equal("validation-failed", await (await StartAsync(client, "ABC", name)).ProblemAsync());
        Assert.Equal("validation-failed", await (await StartAsync(client, key, "../mail.db")).ProblemAsync());
        Assert.Equal("validation-failed", await (await StartAsync(client, key, name, place: FakePlaces.Request(secretKey: null))).ProblemAsync());
        Assert.Equal("validation-failed", await (await client.PostAsJsonAsync("/api/v1/setup/backups", new { code = MailFactory.SetupCode, place = FakePlaces.Request(secretKey: "wrong") }, Cancel)).ProblemAsync());
        Assert.Empty((await AdminWorld.ReadAsync<BackupDto[]>(await client.PostAsJsonAsync("/api/v1/setup/backups", new { code = MailFactory.SetupCode, place = FakePlaces.Request() }, Cancel))));

        await BackupAsserts.OkAsync(await StartAsync(client, key, name));
        Assert.Contains("no backup", (await EndedAsync(client)).Problem, StringComparison.Ordinal);

        await fresh.AddUserAsync(MailFactory.OwnerEmail, MailRoles.Owner);
        Assert.Equal("conflict", await (await StartAsync(client, key, name)).ProblemAsync());
        Assert.Equal("conflict", await (await client.PostAsJsonAsync("/api/v1/setup/backups", new { code = MailFactory.SetupCode, place = FakePlaces.Request() }, Cancel)).ProblemAsync());
        Assert.Equal("not-found", await (await client.GetAsync("/api/v1/setup/restore", Cancel)).ProblemAsync());
    }

    /// <summary>Wherever the power goes off, the next start finishes it, and no old file ends up beside a new one.</summary>
    [Fact]
    public void Taking_over_can_stop_anywhere_and_goes_on()
    {
        var stops = 0;
        for (var isWhole = false; !isWhole;)
        {
            var data = Path.Combine(Path.GetTempPath(), "runova-mail-tests", Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path.Combine(data, "keys"));
            Directory.CreateDirectory(Path.Combine(data, "restore.ready", "keys"));
            foreach (var file in new[] { "mail.db", "mail.db-wal", "mail.db-shm", "keys/key-old.xml" })
            {
                File.WriteAllText(Path.Combine(data, file), "old");
            }

            foreach (var file in new[] { "mail.db", "keys/key-new.xml" })
            {
                File.WriteAllText(Path.Combine(data, "restore.ready", file), "new");
            }

            File.WriteAllText(Path.Combine(data, "restore.ready", "before"), "before-restore-1");
            var (stopAt, steps) = (stops + 1, 0);
            try
            {
                Restores.TakeOver(data, () =>
                {
                    if (++steps == stopAt)
                    {
                        throw new IOException("The power went off.");
                    }
                });
                isWhole = true;
            }
            catch (IOException)
            {
                stops++;
                Assert.True(Restores.TakeOver(data));
            }

            Assert.Equal("new", File.ReadAllText(Path.Combine(data, "mail.db")));
            Assert.False(File.Exists(Path.Combine(data, "mail.db-wal")) || File.Exists(Path.Combine(data, "mail.db-shm")));
            Assert.Equal(["key-new.xml"], Directory.GetFiles(Path.Combine(data, "keys")).Select(Path.GetFileName));
            foreach (var file in new[] { "mail.db", "mail.db-wal", "mail.db-shm", "keys/key-old.xml" })
            {
                Assert.Equal("old", File.ReadAllText(Path.Combine(data, "before-restore-1", file)));
            }

            Assert.False(Directory.Exists(Path.Combine(data, "restore.ready")));
            Assert.False(Restores.TakeOver(data));
            Directory.Delete(data, recursive: true);
        }

        Assert.Equal(8, stops);
    }
}
