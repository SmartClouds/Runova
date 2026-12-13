using System.Net;
using System.Net.Http.Json;
using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Backups;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Backups;

public sealed class BackupTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static string[] MailIn(IEnumerable<string> names) => [.. names.Where(n => n.StartsWith("mail/", StringComparison.Ordinal)).Order(StringComparer.Ordinal)];

    [Fact]
    public async Task A_snapshot_is_made_shown_and_handed_out_sealed()
    {
        await using var world = await BackupWorld.StartAsync();

        var state = await world.BackUpAsync();

        var made = Assert.Single(state.Items);
        Assert.Equal(("runova-mail-20261213-090000.rmb", true, false), (made.Name, made.Here, made.There));
        Assert.Equal(world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), made.At);
        Assert.Equal((null, null, made.At, null), (state.Place, state.LastProblem, state.LastRunAt, state.LastCompleteAt));

        var file = await world.Owner.GetAsync($"/api/v1/admin/backups/{made.Name}", Cancel);
        Assert.Equal(made.Name, file.Content.Headers.ContentDisposition?.FileName);
        var content = await file.Content.ReadAsByteArrayAsync(Cancel);
        Assert.Equal(made.Size, content.Length);
        // Nothing in it can be read: no address, no database, not even that it is an archive.
        foreach (var readable in new[] { "sam@example.com"u8.ToArray(), "SQLite format 3"u8.ToArray(), [0x1f, 0x8b, 0x08] })
        {
            Assert.True(content.AsSpan(0, 4).IndexOf(readable.AsSpan(0, Math.Min(4, readable.Length))) < 0);
        }

        Assert.True(content.AsSpan().IndexOf("sam@example.com"u8) < 0);
        // Nothing unsealed stays behind.
        Assert.Equal([world.PathOf(made.Name)], Directory.GetFiles(Path.Combine(world.Factory.DataDirectory, "backups"), "*", SearchOption.AllDirectories));
        Assert.Equal("not-found", await (await world.Owner.GetAsync("/api/v1/admin/backups/runova-mail-20200101-000000.rmb", Cancel)).ProblemAsync());
        Assert.Equal("not-found", await (await world.Owner.GetAsync("/api/v1/admin/backups/..%2Fmail.db", Cancel)).ProblemAsync());
    }

    [Fact]
    public async Task With_a_place_every_mail_file_goes_there_and_only_once()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());

        var state = await world.BackUpAsync();

        Assert.Null(state.LastProblem);
        Assert.Equal(state.LastRunAt, state.LastCompleteAt);
        Assert.True(Assert.Single(state.Items) is { Here: true, There: true });
        Assert.Equal(MailIn(world.Factory.Store.Names), MailIn(world.Places.Bucket.Names));
        Assert.All(MailIn(world.Factory.Store.Names), name => Assert.Equal(world.Factory.Store[name], world.Places.Bucket[name]));
        // A snapshot that names a file which is not there yet would be a promise nobody can keep.
        Assert.StartsWith("backups/", world.Places.Written.Last(), StringComparison.Ordinal);

        await world.Admin.Mail.DeliverAsync(MailWorld.Message("second@x"));
        world.Places.Written.Clear();
        world.Factory.Time.Advance(TimeSpan.FromSeconds(5));
        Assert.Null((await world.BackUpAsync()).LastProblem);
        Assert.Equal(2, MailIn(world.Places.Written).Length);
        Assert.Equal(MailIn(world.Factory.Store.Names), MailIn(world.Places.Bucket.Names));
    }

    /// <summary>The files of a draft are only named in the draft.</summary>
    [Fact]
    public async Task Files_of_drafts_go_too()
    {
        await using var world = await BackupWorld.StartAsync();
        var draft = $"/api/v1/mail/drafts/{Guid.CreateVersion7()}";
        await BackupAsserts.OkAsync(await world.Sam.PutAsJsonAsync(draft, new { version = 0, subject = "Draft", html = "x" }, Cancel));
        await BackupAsserts.OkAsync(await world.Sam.PostAsync(draft + "/files?name=a.txt", new ByteArrayContent([1, 2]), Cancel));
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());

        await world.BackUpAsync();

        Assert.Equal(MailIn(world.Factory.Store.Names), MailIn(world.Places.Bucket.Names));
        Assert.True(MailIn(world.Places.Bucket.Names).Length >= 4);
    }

    [Fact]
    public async Task A_place_that_does_not_work_is_refused_with_the_reason()
    {
        await using var world = await BackupWorld.StartAsync();
        async Task<string> WordsAsync(object request)
        {
            var response = await world.SetPlaceAsync(request);
            var words = await response.Content.ReadAsStringAsync(Cancel);
            Assert.Equal("validation-failed", await response.ProblemAsync());
            return words;
        }

        Assert.Contains("secret key", await WordsAsync(FakePlaces.Request(secretKey: "wrong")), StringComparison.Ordinal);
        Assert.Contains("no bucket", await WordsAsync(FakePlaces.Request(bucket: "other")), StringComparison.Ordinal);
        Assert.Contains("https", await WordsAsync(FakePlaces.Request(endpoint: "http://s3.example.net")), StringComparison.Ordinal);
        Assert.Contains("\"endpoint\"", await WordsAsync(FakePlaces.Request(endpoint: "nonsense")), StringComparison.Ordinal);
        Assert.Contains("\"bucket\"", await WordsAsync(FakePlaces.Request(bucket: "")), StringComparison.Ordinal);
        Assert.Contains("\"folder\"", await WordsAsync(FakePlaces.Request(folder: "../other")), StringComparison.Ordinal);
        Assert.Contains("\"secretKey\"", await WordsAsync(FakePlaces.Request(secretKey: null)), StringComparison.Ordinal);
        Assert.Null((await world.StateAsync()).Place);

        // A server in the same house needs no certificate.
        await BackupAsserts.OkAsync(await world.SetPlaceAsync(FakePlaces.Request(endpoint: "http://192.168.1.20:9000")));
        // The secret stays when nothing else about the account changes.
        await BackupAsserts.OkAsync(await world.SetPlaceAsync(FakePlaces.Request(endpoint: "http://192.168.1.20:9000", folder: "mail", secretKey: null)));
        Assert.Contains("\"secretKey\"", await WordsAsync(FakePlaces.Request(endpoint: "https://evil.example", secretKey: null)), StringComparison.Ordinal);
    }

    /// <summary>Two servers in one folder would delete each other's files.</summary>
    [Fact]
    public async Task A_place_another_server_uses_is_refused()
    {
        var places = new FakePlaces();
        await using (var one = new MailFactory { Places = places })
        {
            var (owner, _) = await one.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner);
            await BackupAsserts.OkAsync(await owner.PutAsJsonAsync("/api/v1/admin/backups/place", FakePlaces.Request(folder: "a"), Cancel));
            await BackupAsserts.OkAsync(await owner.PutAsJsonAsync("/api/v1/admin/backups/place", FakePlaces.Request(folder: "a"), Cancel));
        }

        await using var two = new MailFactory { Places = places };
        var (other, _) = await two.SignedInAsync(MailFactory.OwnerEmail, MailRoles.Owner);

        Assert.Equal("conflict", await (await other.PutAsJsonAsync("/api/v1/admin/backups/place", FakePlaces.Request(folder: "a"), Cancel)).ProblemAsync());
        await BackupAsserts.OkAsync(await other.PutAsJsonAsync("/api/v1/admin/backups/place", FakePlaces.Request(folder: "b"), Cancel));
    }

    /// <summary>AC7.</summary>
    [Fact]
    public async Task The_recovery_key_is_shown_to_an_owner_who_just_gave_their_password_and_nowhere_else()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        Assert.Null((await world.StateAsync()).KeyShownAt);

        var key = await world.KeyAsync();

        Assert.Equal(key, await world.KeyAsync());
        Assert.NotNull(RecoveryKey.Parse(key));
        Assert.NotNull((await world.StateAsync()).KeyShownAt);
        await world.BackUpAsync();
        var said = await world.Owner.GetStringAsync("/api/v1/admin/backups", Cancel)
            + await world.Owner.GetStringAsync("/api/v1/audit", Cancel) + await world.Owner.GetStringAsync("/api/v1/admin/warnings", Cancel);
        Assert.DoesNotContain(key, said, StringComparison.Ordinal);
        Assert.DoesNotContain(FakePlaces.Secret, said, StringComparison.Ordinal);
        Assert.Contains("backup.showKey", said, StringComparison.Ordinal);

        world.Factory.Time.Advance(TimeSpan.FromMinutes(11));
        foreach (var (method, path) in new[] { ("POST", "/key"), ("PUT", "/place"), ("DELETE", "/place"), ("GET", "/runova-mail-20261213-090000.rmb") })
        {
            using var request = new HttpRequestMessage(new HttpMethod(method), "/api/v1/admin/backups" + path) { Content = JsonContent.Create(FakePlaces.Request()) };
            Assert.Equal("step-up-required", await (await world.Owner.SendAsync(request, Cancel)).ProblemAsync());
        }
    }

    [Fact]
    public async Task An_admin_who_is_not_an_owner_has_no_say_in_backups()
    {
        await using var world = await BackupWorld.StartAsync();
        var (_, admin) = await world.Admin.JoinsAsync("admin@example.com", MailRoles.Admin);

        Assert.Equal(HttpStatusCode.Forbidden, (await admin.GetAsync("/api/v1/admin/backups", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PostAsync("/api/v1/admin/backups", null, Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.PostAsync("/api/v1/admin/backups/key", null, Cancel)).StatusCode);
    }

    [Fact]
    public async Task Only_one_runs_at_a_time()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        var hold = new TaskCompletionSource();
        world.Places.Bucket.Hold = hold.Task;

        Assert.Equal(HttpStatusCode.Accepted, (await world.Owner.PostAsync("/api/v1/admin/backups", null, Cancel)).StatusCode);
        while (world.Places.Bucket.Waiting == 0)
        {
            await Task.Delay(20, Cancel);
        }

        Assert.Equal("conflict", await (await world.Owner.PostAsync("/api/v1/admin/backups", null, Cancel)).ProblemAsync());
        Assert.Equal(("files", 2), ((await world.StateAsync()).Running!.Step, (await world.StateAsync()).Running!.Total));
        hold.SetResult();
        Assert.Null((await world.DoneAsync()).LastProblem);
    }

    /// <summary>The copy here is made whatever happens to the other one.</summary>
    [Fact]
    public async Task When_the_place_is_away_it_says_so_and_goes_on_next_time()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        world.Places.Bucket.Down = true;

        var state = await world.BackUpAsync();

        Assert.NotNull(state.LastProblem);
        Assert.NotNull(state.PlaceProblem);
        Assert.Null(state.LastCompleteAt);
        Assert.True(Assert.Single(state.Items) is { Here: true, There: false });

        world.Places.Bucket.Down = false;
        world.Factory.Time.Advance(TimeSpan.FromMinutes(1));
        state = await world.BackUpAsync();
        Assert.Equal((null, null), (state.LastProblem, state.PlaceProblem));
        Assert.Equal(state.LastRunAt, state.LastCompleteAt);
    }

    /// <summary>It can not be helped any more, but an owner has to know, and the rest is still worth keeping.</summary>
    [Fact]
    public async Task A_mail_file_that_is_lost_is_said_and_holds_nothing_up()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        await world.Factory.Store.DeleteAsync([MailIn(world.Factory.Store.Names)[0]], Cancel);

        var state = await world.BackUpAsync();

        Assert.Contains("1 mail file", state.LastProblem, StringComparison.Ordinal);
        Assert.NotNull(state.LastCompleteAt);
        Assert.Single(MailIn(world.Places.Bucket.Names));
    }

    /// <summary>Makes the rows older and not the clock, which would stop at every minute of half a year.</summary>
    private static async Task BackUpLaterAsync(BackupWorld world, int days)
    {
        var age = (long)TimeSpan.FromDays(days).TotalMilliseconds;
        await world.Factory.WithDbAsync(db => db.BackupLeftovers.ExecuteUpdateAsync(set => set.SetProperty(l => l.Since, l => l.Since - age), Cancel));
        world.Factory.Time.Advance(TimeSpan.FromSeconds(5));
        Assert.Null((await world.BackUpAsync()).LastProblem);
    }

    /// <summary>Backups of half a year ago can still be restored, so what they name has to be there.</summary>
    [Fact]
    public async Task Files_nobody_has_any_more_go_from_the_place_once_no_backup_names_them()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        await world.BackUpAsync();
        var old = MailIn(world.Places.Bucket.Names);
        await world.Factory.WithDbAsync(db => db.Messages.ExecuteDeleteAsync(Cancel));

        await BackUpLaterAsync(world, 0);
        await BackUpLaterAsync(world, 189);
        Assert.Equal(old, MailIn(world.Places.Bucket.Names));
        await BackUpLaterAsync(world, 2);
        Assert.Empty(MailIn(world.Places.Bucket.Names));
        Assert.Equal(0, await world.Factory.WithDbAsync(db => db.BackupLeftovers.CountAsync(Cancel)));
    }

    /// <summary>Such as after an older backup was restored, which has the message again.</summary>
    [Fact]
    public async Task A_file_that_is_used_again_stays()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        await world.BackUpAsync();
        var row = await world.Factory.WithDbAsync(db => db.Messages.AsNoTracking().SingleAsync(Cancel));
        await world.Factory.WithDbAsync(db => db.Messages.ExecuteDeleteAsync(Cancel));
        await BackUpLaterAsync(world, 0);
        Assert.Equal(2, await world.Factory.WithDbAsync(db => db.BackupLeftovers.CountAsync(Cancel)));
        await world.Factory.WithDbAsync(async db =>
        {
            db.Messages.Add(row);
            return await db.SaveChangesAsync(Cancel);
        });

        await BackUpLaterAsync(world, 200);

        Assert.Equal(2, MailIn(world.Places.Bucket.Names).Length);
        Assert.Equal(0, await world.Factory.WithDbAsync(db => db.BackupLeftovers.CountAsync(Cancel)));
    }

    [Fact]
    public async Task One_is_made_every_night()
    {
        await using var world = await BackupWorld.StartAsync();
        async Task<int> CountAsync(TimeSpan later)
        {
            await world.Admin.LaterAsync(later);
            await world.RunIfDueAsync();
            return (await world.StateAsync()).Items.Count;
        }

        // It is nine in the morning, and the first one does not wait for the night.
        Assert.Equal(1, await CountAsync(TimeSpan.Zero));
        Assert.Equal(1, await CountAsync(TimeSpan.FromHours(16)));
        Assert.Equal(2, await CountAsync(TimeSpan.FromHours(1.1)));
        Assert.Equal(2, await CountAsync(TimeSpan.FromHours(1)));
        Assert.Equal(3, await CountAsync(TimeSpan.FromHours(24)));
    }

    [Fact]
    public async Task One_that_failed_is_tried_again_after_an_hour()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        world.Places.Bucket.Down = true;
        await world.RunIfDueAsync();
        world.Places.Bucket.Down = false;

        await world.Admin.LaterAsync(TimeSpan.FromMinutes(50));
        await world.RunIfDueAsync();
        Assert.NotNull((await world.StateAsync()).LastProblem);

        await world.Admin.LaterAsync(TimeSpan.FromMinutes(11));
        await world.RunIfDueAsync();
        var state = await world.StateAsync();
        Assert.Null(state.LastProblem);
        Assert.True(state.Items[0].There);
    }

    /// <summary>A server nobody has set up has nothing to lose.</summary>
    [Fact]
    public async Task An_empty_server_makes_none()
    {
        await using var factory = new MailFactory();
        factory.CreateClient();

        await factory.Services.GetRequiredService<BackupRunner>().RunIfDueAsync(Cancel);

        Assert.False(Directory.Exists(Path.Combine(factory.DataDirectory, "backups")));
    }

    [Fact]
    public async Task Old_ones_go()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        for (var day = 0; day < 20; day++)
        {
            await world.RunIfDueAsync();
            await world.Admin.LaterAsync(TimeSpan.FromDays(1));
        }

        var state = await world.StateAsync();

        Assert.Equal(7, state.Items.Count(i => i.Here));
        Assert.InRange(state.Items.Count(i => i.There), 8, 10);
        Assert.Equal(state.Items.Select(i => i.At).OrderDescending(), state.Items.Select(i => i.At));
    }

    /// <summary>The old place keeps what it has. Only this server forgets it.</summary>
    [Fact]
    public async Task The_place_can_be_let_go()
    {
        await using var world = await BackupWorld.StartAsync();
        await BackupAsserts.OkAsync(await world.SetPlaceAsync());
        await world.BackUpAsync();
        var there = world.Places.Bucket.Names.Count;

        Assert.Equal(HttpStatusCode.NoContent, (await world.Owner.DeleteAsync("/api/v1/admin/backups/place", Cancel)).StatusCode);

        var state = await world.StateAsync();
        Assert.Null(state.Place);
        Assert.False(Assert.Single(state.Items).There);
        Assert.Equal(there, world.Places.Bucket.Names.Count);
        Assert.Null(await world.Factory.Services.GetRequiredService<ServerSecrets>().ReadAsync("backup.secretKey", Cancel));
    }

    /// <summary>The real button is the same code. This is the timer that presses it.</summary>
    [Fact]
    public async Task The_server_does_it_by_itself()
    {
        await using var world = await BackupWorld.StartAsync();
        await using var runner = new HostedRun(new NightlyBackups(
            world.Factory.Services.GetRequiredService<BackupRunner>(), world.Factory.Services.GetRequiredService<Snapshots>(), world.Factory.Time, isOn: true));
        await runner.Nightly.StartAsync(Cancel);

        for (var i = 0; i < 400 && (await world.StateAsync()).Items.Count == 0; i++)
        {
            world.Factory.Time.Advance(TimeSpan.FromSeconds(1));
            await Task.Delay(25, Cancel);
        }

        Assert.Single((await world.StateAsync()).Items);
    }

    private sealed class HostedRun(NightlyBackups nightly) : IAsyncDisposable
    {
        public NightlyBackups Nightly { get; } = nightly;

        public async ValueTask DisposeAsync()
        {
            await Nightly.StopAsync(CancellationToken.None);
            Nightly.Dispose();
        }
    }
}

internal static class BackupAsserts
{
    public static async Task OkAsync(HttpResponseMessage response) =>
        Assert.True(response.IsSuccessStatusCode, await response.Content.ReadAsStringAsync(TestContext.Current.CancellationToken));
}
