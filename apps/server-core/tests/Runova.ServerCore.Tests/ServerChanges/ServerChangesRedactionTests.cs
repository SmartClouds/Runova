using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.DevHost.Fakes;
using Runova.ServerCore.Notifications;
using Runova.ServerCore.Security;
using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>
/// AC: no record the app gets, no log line, no alert or Telegram message and no audit row holds a
/// whole key or anything read from /etc/shadow, whatever changed.
/// </summary>
public sealed class ServerChangesRedactionTests
{
    private const string ShadowSecret = "$6$rounds=5000$SALTSALT$Q0FGRUJBQkVDQUZFQkFCRQ";

    // Plain text, so a key with + or / in it cannot hide behind JSON escapes.
    private static readonly JsonSerializerOptions _plain = new(CoreJson.Options) { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private static CancellationToken Cancel => ServerChangesKit.Cancel;

    [Fact]
    public async Task Nothing_the_app_logs_or_sends_holds_a_key_or_the_shadow_file()
    {
        var logs = new CapturingLogs();
        await using var harness = await AuthHarness.CreateAsync(CoreRoles.Admin, fakeClock: true, (services, _) => services.AddSingleton<ILoggerProvider>(logs));
        var files = harness.Services.GetRequiredService<FakeServerFiles>();
        var changes = harness.Services.GetRequiredService<ServerChangesService>();
        var shadowBefore = files.Text("/etc/shadow")!;
        await changes.CheckAsync(CheckScope.Everything, Cancel);
        harness.Clock!.Advance(TimeSpan.FromSeconds(1));

        var plain = TestKeys.Ed25519(70);
        var withOptions = TestKeys.Rsa(71);
        files.Append("/root/.ssh/authorized_keys", $"ssh-ed25519 {plain} \"quoted\" comment");
        files.Append("/root/.ssh/authorized_keys", $"command=\"/bin/sh\",from=\"10.0.0.1\" ssh-rsa {withOptions} ops");
        files.Append("/home/ubuntu/.ssh/authorized_keys", "ssh-ed25519 AAAATHISISNOTAKEYBUTLOOKSSECRET");
        files.Write("/home/ubuntu/.ssh/authorized_keys2", $"ssh-ed25519 {plain}\n", 0b110_000_000, 1000, 1000);
        files.Write("/etc/shadow", $"root:{ShadowSecret}:19000:0:99999:7:::\n", 0b110_100_000, 0, 42);
        await changes.CheckAsync(CheckScope.Everything, Cancel);

        var report = await changes.ReportAsync(new ServerChangesQuery(AllStatuses: true), Cancel);
        var accepted = await changes.AcceptAsync([.. report.Changes.Select(change => change.Id)], null, "maria", Cancel);
        var alerts = await harness.Services.GetRequiredService<Alerts.AlertCenter>().ListAsync(new AlertQuery(IncludeResolved: true), Cancel);
        var alert = Assert.Single(alerts, a => a.Kind == AlertKind.ServerChanged);

        var everything = string.Join(
            "\n",
            JsonSerializer.Serialize(report, _plain),
            JsonSerializer.Serialize(await changes.ReportAsync(new ServerChangesQuery(AllStatuses: true), Cancel), _plain),
            alert.Message,
            TelegramMessages.Compose(alert, "web-1", TelegramChange.Opened),
            string.Join('\n', accepted.Select(row => row.Summary + row.ItemKey + System.Text.Encoding.UTF8.GetString(row.Detail))),
            string.Join('\n', logs.Lines));

        Assert.Equal(5, report.Changes.Length);
        Assert.DoesNotContain(plain, everything, StringComparison.Ordinal);
        Assert.DoesNotContain(withOptions, everything, StringComparison.Ordinal);
        Assert.DoesNotContain(withOptions[..40], everything, StringComparison.Ordinal);
        Assert.DoesNotContain("THISISNOTAKEY", everything, StringComparison.Ordinal);
        Assert.DoesNotContain("SALTSALT", everything, StringComparison.Ordinal);
        Assert.DoesNotContain("$6$", everything, StringComparison.Ordinal);
        foreach (var field in shadowBefore.Split(':', '\n').Where(field => field.Length > 3 && field != "root" && field != "ubuntu" && field != "99999"))
        {
            Assert.DoesNotContain(field, everything, StringComparison.Ordinal);
        }

        Assert.Contains(TestKeys.Fingerprint(plain), everything, StringComparison.Ordinal);
        Assert.Contains("/etc/shadow changed", everything, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_baseline_itself_keeps_no_key_and_no_shadow_line()
    {
        await using var kit = await ServerChangesKit.CreateAsync();
        kit.Files.Write("/etc/shadow", $"root:{ShadowSecret}:19000:0:99999:7:::\n");
        await kit.CheckAsync();
        await using var scope = kit.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<Data.CoreDbContext>();

        var stored = string.Join('\n', db.ServerBaselines.AsEnumerable().Select(row => JsonSerializer.Serialize(ServerChangeCodec.ReadItems(row.Items), _plain)));

        Assert.DoesNotContain(FakeServerFiles.AppKeyBlob, stored, StringComparison.Ordinal);
        Assert.DoesNotContain("SALTSALT", stored, StringComparison.Ordinal);
        Assert.Contains(FakeServerFiles.AppKeyFingerprint, stored, StringComparison.Ordinal);
    }

    private sealed class CapturingLogs : ILoggerProvider
    {
        public ConcurrentQueue<string> Lines { get; } = new();

        public ILogger CreateLogger(string categoryName) => new Logger(Lines);

        public void Dispose()
        {
        }

        private sealed class Logger(ConcurrentQueue<string> lines) : ILogger
        {
            public IDisposable? BeginScope<TState>(TState state)
                where TState : notnull => null;

            public bool IsEnabled(LogLevel logLevel) => true;

            public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
                lines.Enqueue(formatter(state, exception) + exception);
        }
    }
}
