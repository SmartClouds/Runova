using System.Net;
using System.Net.Http.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Runova.Mail.Admin;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Tests.Infrastructure;
using Runova.Mail.Tests.Sending;

namespace Runova.Mail.Tests.Admin;

public sealed class StatusTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static async Task<StatusDto> StatusAsync(HttpClient client) => (await client.GetFromJsonAsync<StatusDto>("/api/v1/admin/status", Cancel))!;

    private static void Say(ILogger logger, LogLevel level, string words, Exception? error = null) =>
        logger.Log(level, default, words, error, (text, _) => text);

    [Fact]
    public async Task It_shows_how_the_server_is_doing()
    {
        await using var world = await SendingWorld.StartAsync();
        var started = world.Factory.Time.GetUtcNow();
        await world.Cloudflare.IngestAsync(MailWorld.Message("a@x"), "sam@example.com");
        await world.Cloudflare.IngestAsync(MailWorld.Message("b@x"), "nobody@example.com");
        await world.LaterAsync(TimeSpan.FromDays(1));
        await world.Sam.Client.PostAsJsonAsync("/api/v1/mail/senders", new { sender = "kim@example.org", allow = false }, Cancel);
        await world.Cloudflare.IngestAsync(MailWorld.Message("c@x"), "sam@example.com");
        var draft = await world.SendsAsync(await world.WritesAsync());
        await world.HappenedAsync(ProviderKinds.Resend, (await world.OutgoingAsync(draft.Id)).SendId, "bounced", "kim@example.org", "Gone");
        world.Senders.Instead.Add(("POST /emails", () => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable)));
        await world.SendsAsync(await world.WritesAsync());

        var status = await StatusAsync(world.Owner);

        Assert.Equal((MailApplication.Version, started.ToUnixTimeMilliseconds()), (status.Version, status.StartedAt));
        Assert.Equal((2, 1, 1, 1), (status.People, status.Domains, status.Addresses, status.Waiting));
        Assert.True(status is { DatabaseBytes: > 10_000, MailBytes: > 100, FreeBytes: > 0 });
        Assert.Equal(30, status.Days.Count);
        Assert.Equal(new DayDto("2026-12-13", 1, 0, 1, 0, 0), status.Days[^2]);
        Assert.Equal(new DayDto("2026-12-14", 0, 1, 0, 1, 1), status.Days[^1]);
        Assert.All(status.Days.Take(28), day => Assert.Equal((0, 0, 0, 0, 0), (day.Received, day.Spam, day.Refused, day.Sent, day.Bounced)));
    }

    [Fact]
    public async Task An_owner_sees_the_newest_warnings_and_nobody_else_does()
    {
        await using var world = await AdminWorld.StartAsync();
        var (_, admin) = await world.JoinsAsync("admin@example.com", MailRoles.Admin);
        var logger = world.Factory.Services.GetRequiredService<ILoggerFactory>().CreateLogger("Runova.Mail.Trying");
        Say(logger, LogLevel.Information, "Nobody needs to know");
        // Past the console, where 500 lines help nobody.
        var direct = world.Factory.Services.GetRequiredService<WarningLog>().CreateLogger("Runova.Mail.Trying");
        for (var i = 0; i < WarningLog.Kept + 5; i++)
        {
            Say(direct, LogLevel.Warning, $"Number {i}");
        }

        Say(logger, LogLevel.Error, "It failed", new InvalidOperationException("It is broken"));

        var warnings = (await world.Owner.GetFromJsonAsync<WarningDto[]>("/api/v1/admin/warnings", Cancel))!;

        Assert.Equal(WarningLog.Kept, warnings.Length);
        Assert.Equal(
            new WarningDto(world.Factory.Time.GetUtcNow().ToUnixTimeMilliseconds(), "error", "Trying", "It failed", "InvalidOperationException: It is broken"), warnings[0]);
        Assert.Equal(("warning", "Number 504", null), (warnings[1].Level, warnings[1].Message, warnings[1].Error));
        Assert.Equal(HttpStatusCode.Forbidden, (await admin.GetAsync("/api/v1/admin/warnings", Cancel)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await admin.GetAsync("/api/v1/admin/status", Cancel)).StatusCode);
    }

    /// <summary>It is in the server's own log because it has to be. It belongs nowhere else.</summary>
    [Fact]
    public async Task The_setup_code_is_not_among_the_warnings()
    {
        await using var factory = new MailFactory();
        factory.CreateClient();
        var log = factory.Services.GetRequiredService<WarningLog>();
        Say(log.CreateLogger("Runova.Mail.Setup.SetupCode"), LogLevel.Warning, "Setup code: ABCD");

        Assert.DoesNotContain(log.Newest(), warning => warning.Message.Contains("ABCD", StringComparison.Ordinal));
    }
}
