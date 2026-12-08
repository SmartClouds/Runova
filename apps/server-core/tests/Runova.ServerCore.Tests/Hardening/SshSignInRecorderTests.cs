using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Runova.ServerCore.Alerts;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;
using Runova.ServerCore.Security;
using Runova.ServerCore.Tests.Traffic;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Hardening;

/// <summary>
/// SSH sign-ins (T033) over a real database and alert center: every sign-in sshd accepted is
/// kept, each user's places are learned, and a notice goes out by the policy, never for this app's
/// own connection or a trusted address. Sign-ins and places are pruned by age.
/// </summary>
public sealed class SshSignInRecorderTests : IAsyncLifetime
{
    private const long Start = 1_800_000_000_000;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private readonly FakeTimeProvider _clock = new(DateTimeOffset.FromUnixTimeMilliseconds(Start));
    private readonly FixedAppAddresses _apps = new();
    private readonly SignInCountries _countries = new();
    private TestDatabase _database = null!;
    private AlertCenter _alerts = null!;
    private SshSignInRecorder _recorder = null!;

    private long Now => _clock.GetUtcNow().ToUnixTimeMilliseconds();

    public async ValueTask InitializeAsync()
    {
        _database = await TestDatabase.CreateAsync();
        _alerts = new AlertCenter(_database.Contexts, _clock, new Redactor(), NullLogger<AlertCenter>.Instance);
        _countries.Set("198.51.100.24", "NL");
        _countries.Set("198.51.100.99", "NL");
        _countries.Set("203.0.113.50", "BR");
        _countries.Set("192.0.2.10", "NL");
        _recorder = NewRecorder();

        // Sign-ins start being watched now; what came before is learned quietly.
        await _recorder.ObserveAsync([], Cancel);
    }

    public async ValueTask DisposeAsync()
    {
        _recorder.Dispose();
        _alerts.Dispose();
        await _database.DisposeAsync();
    }

    private SshSignInRecorder NewRecorder(SshSignInOptions? options = null)
    {
        var geo = new GeoCountry();
        geo.UseDatabase(_countries);
        return new SshSignInRecorder(
            _database.Contexts,
            _alerts,
            _apps,
            options ?? new SshSignInOptions(),
            _clock,
            NullLogger<SshSignInRecorder>.Instance,
            geo);
    }

    private static SshEvent Accepted(string address, string user, long at, string method = "publickey", string? key = "ED25519 SHA256:abc", int port = 40000) =>
        new(SshEventKind.Accepted, IPAddress.Parse(address), port, user, false, method, at, key);

    private Task ObserveAsync(params SshEvent[] events) => _recorder.ObserveAsync(events, Cancel);

    /// <summary>Lets the grace for the app's own connection pass, and the recorder look again.</summary>
    private async Task AfterGraceAsync()
    {
        _clock.Advance(SshSignInOptions.DefaultAppGrace + TimeSpan.FromSeconds(1));
        await ObserveAsync();
    }

    private async Task<AlertInfo[]> SignInAlertsAsync() => await _alerts.OpenAsync(AlertKind.SshSignIn, Cancel);

    private async Task<SshSignInInfo[]> ListAsync(string? address = null) => (await _recorder.ListAsync(new SshSignInsQuery(address), Cancel)).Items;

    private async Task SaveAsync(SshSignInNotify notify = SshSignInNotify.NewPlaces, string[]? trusted = null, int keepDays = 90)
    {
        var result = await _recorder.SaveSettingsAsync(new SaveSshSignInSettingsRequest(notify, trusted ?? [], keepDays), "maria", Cancel);
        Assert.Empty(result.Problems);
    }

    /// <summary>A sign-in from NL long enough ago that its place is known and its notice is past.</summary>
    private async Task KnownFromNetherlandsAsync(string user = "deploy")
    {
        await ObserveAsync(Accepted("198.51.100.24", user, Now));
        await AfterGraceAsync();
        foreach (var alert in await SignInAlertsAsync())
        {
            await _alerts.ResolveAsync(AlertKind.SshSignIn, alert.Resource, Cancel);
        }
    }

    [Fact]
    public async Task Every_sign_in_is_kept_with_its_user_method_key_address_country_and_time_and_failures_are_not()
    {
        await ObserveAsync(
            Accepted("203.0.113.50", "deploy", Now - 2000, key: "ED25519 SHA256:EXcCnv3tgo", port: 51234),
            new SshEvent(SshEventKind.FailedPassword, IPAddress.Parse("203.0.113.66"), 4000, "root", false, "password", Now - 1500),
            Accepted("2001:db8::7", "root", Now - 1000, method: "password", key: null));

        var rows = await ListAsync();

        Assert.Equal(2, rows.Length);
        Assert.Equal(("root", "password", null, "2001:db8::7", (string?)null, Now - 1000), (rows[0].User, rows[0].Method, rows[0].Key, rows[0].Address, rows[0].Country, rows[0].AtUnixMs));
        Assert.Equal(("deploy", "publickey", "ED25519 SHA256:EXcCnv3tgo", "203.0.113.50", "BR", 51234, Now - 2000), (rows[1].User, rows[1].Method, rows[1].Key, rows[1].Address, rows[1].Country, rows[1].Port, rows[1].AtUnixMs));
        Assert.All(rows, row => Assert.Equal(SshSignInPlace.FirstEver, row.Place));
    }

    [Fact]
    public async Task A_first_sign_in_raises_a_warning_once_the_grace_for_the_app_s_connection_is_over()
    {
        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        Assert.Empty(await SignInAlertsAsync());

        await AfterGraceAsync();

        var alert = Assert.Single(await SignInAlertsAsync());
        var row = Assert.Single(await ListAsync());
        Assert.Equal(AlertSeverity.Warning, alert.Severity);
        Assert.Equal($"ssh-sign-in:{row.Id}", alert.Resource);
        Assert.StartsWith("deploy signed in from 203.0.113.50 (Brazil) with a key.", alert.Message, StringComparison.Ordinal);
        Assert.True(row.Notified);
    }

    [Fact]
    public async Task A_sign_in_from_a_new_country_warns_and_one_from_the_same_24_does_not()
    {
        await KnownFromNetherlandsAsync();

        await ObserveAsync(Accepted("198.51.100.99", "deploy", Now));
        await AfterGraceAsync();
        Assert.Empty(await SignInAlertsAsync());

        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        await AfterGraceAsync();
        var alert = Assert.Single(await SignInAlertsAsync());
        Assert.Contains("deploy never signed in from Brazil before.", alert.Message, StringComparison.Ordinal);
        Assert.Equal([SshSignInPlace.NewCountry, SshSignInPlace.Known, SshSignInPlace.FirstEver], (await ListAsync()).Select(r => r.Place));
    }

    [Fact]
    public async Task Places_are_learned_per_user()
    {
        await KnownFromNetherlandsAsync("deploy");

        await ObserveAsync(Accepted("198.51.100.24", "root", Now));
        await AfterGraceAsync();

        Assert.Equal(SshSignInPlace.FirstEver, (await ListAsync())[0].Place);
        Assert.Single(await SignInAlertsAsync());
    }

    [Fact]
    public async Task The_app_s_own_address_never_tells_but_is_kept_and_teaches_the_place()
    {
        _apps.Addresses.Add(Key("203.0.113.50"));

        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        await AfterGraceAsync();

        Assert.Empty(await SignInAlertsAsync());
        var row = Assert.Single(await ListAsync());
        Assert.True(row.FromApp);
        Assert.False(row.Notified);
        Assert.Equal(1, await PlacesAsync("deploy", SshPlaceKind.Country));
    }

    [Fact]
    public async Task The_app_connecting_during_the_grace_keeps_its_sign_in_quiet()
    {
        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        _clock.Advance(TimeSpan.FromSeconds(3));
        _apps.Addresses.Add(Key("203.0.113.50"));
        await AfterGraceAsync();

        Assert.Empty(await SignInAlertsAsync());
        Assert.True(Assert.Single(await ListAsync()).FromApp);
    }

    [Fact]
    public async Task An_app_address_is_remembered_for_a_day_after_the_app_disconnects()
    {
        _apps.Addresses.Add(Key("203.0.113.50"));
        await ObserveAsync();
        _apps.Addresses.Clear();

        _clock.Advance(TimeSpan.FromHours(23));
        await ObserveAsync(Accepted("203.0.113.50", "ops", Now));
        await AfterGraceAsync();
        Assert.Empty(await SignInAlertsAsync());

        _clock.Advance(TimeSpan.FromHours(2));
        await ObserveAsync(Accepted("203.0.113.50", "ci", Now));
        await AfterGraceAsync();
        Assert.Single(await SignInAlertsAsync());
    }

    [Fact]
    public async Task A_trusted_range_never_tells_but_is_kept_and_teaches_the_place()
    {
        await SaveAsync(trusted: ["203.0.113.0/24", "2001:db8::/32"]);

        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now), Accepted("2001:db8::7", "deploy", Now));
        await AfterGraceAsync();

        Assert.Empty(await SignInAlertsAsync());
        Assert.All(await ListAsync(), row => Assert.True(row.Trusted));
        Assert.Equal(2, await PlacesAsync("deploy", SshPlaceKind.Network));
    }

    [Fact]
    public async Task Only_from_new_places_tells_nothing_for_a_known_place()
    {
        await KnownFromNetherlandsAsync();

        await ObserveAsync(Accepted("198.51.100.24", "deploy", Now));
        await AfterGraceAsync();

        Assert.Empty(await SignInAlertsAsync());
    }

    [Fact]
    public async Task Every_sign_in_sends_a_note_for_a_known_place_and_a_warning_for_a_new_one()
    {
        await KnownFromNetherlandsAsync();
        await SaveAsync(SshSignInNotify.Every);

        await ObserveAsync(Accepted("198.51.100.24", "deploy", Now - 10), Accepted("203.0.113.50", "deploy", Now));
        await AfterGraceAsync();

        var alerts = await SignInAlertsAsync();
        Assert.Equal([AlertSeverity.Info, AlertSeverity.Warning], alerts.OrderBy(a => a.Id).Select(a => a.Severity));
    }

    [Fact]
    public async Task Never_tells_nobody_even_from_a_new_country_and_still_keeps_the_sign_in()
    {
        await SaveAsync(SshSignInNotify.Never);

        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        await AfterGraceAsync();

        Assert.Empty(await SignInAlertsAsync());
        Assert.False(Assert.Single(await ListAsync()).Notified);
    }

    [Fact]
    public async Task Sign_ins_logged_before_watching_began_are_learned_without_telling_anyone()
    {
        await ObserveAsync(Accepted("203.0.113.50", "deploy", Start - 3_600_000));
        await AfterGraceAsync();

        Assert.Empty(await SignInAlertsAsync());
        Assert.Equal(1, await PlacesAsync("deploy", SshPlaceKind.Country));
    }

    [Fact]
    public async Task A_notice_still_waiting_when_the_core_restarts_goes_out_after_it()
    {
        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        _recorder.Dispose();
        _recorder = NewRecorder();

        await AfterGraceAsync();

        Assert.Single(await SignInAlertsAsync());
    }

    [Fact]
    public async Task Sign_ins_older_than_the_days_kept_are_pruned_and_known_places_stay()
    {
        await SaveAsync(keepDays: 7);
        await ObserveAsync(Accepted("198.51.100.24", "deploy", Now));
        _clock.Advance(TimeSpan.FromDays(6));
        await ObserveAsync(Accepted("198.51.100.99", "deploy", Now));

        _clock.Advance(TimeSpan.FromDays(1) + TimeSpan.FromHours(2));
        await ObserveAsync();

        Assert.Equal(["198.51.100.99"], (await ListAsync()).Select(r => r.Address));
        Assert.Equal(1, await PlacesAsync("deploy", SshPlaceKind.Network));
        Assert.Equal(SshSignInPlace.Known, await PlaceOfNextAsync("198.51.100.24"));
    }

    [Fact]
    public async Task Past_the_row_cap_the_oldest_sign_ins_go_first()
    {
        _recorder.Dispose();
        _recorder = NewRecorder(new SshSignInOptions(MaxRows: 3));
        await ObserveAsync([.. Enumerable.Range(0, 5).Select(i => Accepted("198.51.100.24", "deploy", Now + i, port: 40000 + i))]);

        _clock.Advance(TimeSpan.FromHours(2));
        await ObserveAsync();

        Assert.Equal([40004, 40003, 40002], (await ListAsync()).Select(r => r.Port));
    }

    [Fact]
    public async Task A_place_unused_for_a_year_is_forgotten()
    {
        await ObserveAsync(Accepted("198.51.100.24", "deploy", Now));
        _clock.Advance(TimeSpan.FromDays(366));
        await ObserveAsync();

        Assert.Equal(0, await PlacesAsync("deploy", SshPlaceKind.Network));
    }

    [Fact]
    public async Task A_sign_in_s_alert_resolves_after_a_day()
    {
        await ObserveAsync(Accepted("203.0.113.50", "deploy", Now));
        await AfterGraceAsync();
        Assert.Single(await SignInAlertsAsync());

        _clock.Advance(TimeSpan.FromDays(1) + TimeSpan.FromHours(1));
        await ObserveAsync();

        Assert.Empty(await SignInAlertsAsync());
    }

    [Fact]
    public async Task An_address_s_sign_ins_are_listed_on_their_own_newest_first()
    {
        await ObserveAsync(
            Accepted("203.0.113.50", "deploy", Now - 3000),
            Accepted("198.51.100.24", "deploy", Now - 2000),
            Accepted("203.0.113.50", "root", Now - 1000));

        var rows = await ListAsync("203.0.113.50");

        Assert.Equal(["root", "deploy"], rows.Select(r => r.User));
        Assert.Empty(await ListAsync("' OR '1'='1"));
    }

    [Fact]
    public async Task The_list_takes_at_most_the_limit_asked_for()
    {
        await ObserveAsync([.. Enumerable.Range(0, 5).Select(i => Accepted("198.51.100.24", "deploy", Now + i, port: 40000 + i))]);

        Assert.Equal(2, (await _recorder.ListAsync(new SshSignInsQuery(Limit: 2), Cancel)).Items.Length);
        Assert.Equal(5, (await _recorder.ListAsync(new SshSignInsQuery(Limit: 100_000), Cancel)).Items.Length);
    }

    [Theory]
    [InlineData(6, "Keep sign-ins for 7 to 365 days.")]
    [InlineData(366, "Keep sign-ins for 7 to 365 days.")]
    public async Task Days_kept_out_of_range_are_refused(int days, string problem)
    {
        var result = await _recorder.SaveSettingsAsync(new SaveSshSignInSettingsRequest(SshSignInNotify.NewPlaces, [], days), "maria", Cancel);

        Assert.Equal([problem], result.Problems);
        Assert.Equal(90, (await _recorder.SettingsAsync(Cancel)).KeepDays);
    }

    [Fact]
    public async Task Trusted_entries_are_checked_trimmed_and_kept_in_their_canonical_form()
    {
        var bad = await _recorder.SaveSettingsAsync(new SaveSshSignInSettingsRequest(SshSignInNotify.Every, ["203.0.113.0/24", "not an address", "10.0.0.1/8"], 90), "maria", Cancel);
        Assert.Equal(2, bad.Problems.Length);
        Assert.Contains("'not an address'", bad.Problems[0], StringComparison.Ordinal);

        var good = await _recorder.SaveSettingsAsync(new SaveSshSignInSettingsRequest(SshSignInNotify.Every, [" 203.0.113.0/24 ", "2001:DB8::/32", "", "203.0.113.0/24"], 30), "maria", Cancel);

        Assert.Empty(good.Problems);
        Assert.Equal(["203.0.113.0/24", "2001:db8::/32"], good.Settings.Trusted);
        Assert.Equal((SshSignInNotify.Every, 30, "maria", Now), (good.Settings.Notify, good.Settings.KeepDays, good.Settings.ChangedBy, good.Settings.ChangedAtUnixMs));
    }

    [Fact]
    public async Task More_than_a_hundred_trusted_entries_are_refused()
    {
        var many = Enumerable.Range(0, 101).Select(i => $"10.0.{i}.0/24").ToArray();

        var result = await _recorder.SaveSettingsAsync(new SaveSshSignInSettingsRequest(SshSignInNotify.NewPlaces, many, 90), "maria", Cancel);

        Assert.Equal(["The trusted list holds at most 100 entries."], result.Problems);
    }

    [Fact]
    public async Task An_unknown_notify_value_is_refused()
    {
        var result = await _recorder.SaveSettingsAsync(new SaveSshSignInSettingsRequest((SshSignInNotify)42, [], 90), "maria", Cancel);

        Assert.Single(result.Problems);
    }

    private static IpKey Key(string address) => IpKey.FromAddress(IPAddress.Parse(address));

    private async Task<int> PlacesAsync(string user, SshPlaceKind kind)
    {
        await using var db = await _database.Contexts.CreateDbContextAsync(Cancel);
        return await db.SshKnownPlaces.CountAsync(p => p.User == user && p.Kind == kind, Cancel);
    }

    private async Task<SshSignInPlace> PlaceOfNextAsync(string address)
    {
        await ObserveAsync(Accepted(address, "deploy", Now));
        return (await ListAsync())[0].Place;
    }
}

/// <summary>Countries for the sign-in tests, by address.</summary>
internal sealed class SignInCountries : IGeoDatabase
{
    private readonly Dictionary<string, string> _countries = new(StringComparer.Ordinal);

    public void Set(string address, string country) => _countries[address] = country;

    public string? Country(IpKey key) => _countries.GetValueOrDefault(key.ToString());
}
