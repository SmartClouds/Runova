using System.Threading.Channels;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Api.Notifications;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;

namespace Runova.Website.Api.Mail;

/// <summary>Wakes the dispatcher when an event came in, so a push does not wait for its next look.</summary>
internal sealed class MailPushSignal
{
    private readonly Channel<bool> _channel = Channel.CreateBounded<bool>(new BoundedChannelOptions(1) { FullMode = BoundedChannelFullMode.DropWrite });

    public void Set() => _channel.Writer.TryWrite(true);

    public async Task WaitAsync(CancellationToken cancellationToken) => await _channel.Reader.ReadAsync(cancellationToken);
}

/// <summary>
/// Sends the pushes that wait in the database (E159). A push service that does not answer is asked
/// again for an hour, and a restart of the API loses none.
/// </summary>
internal sealed partial class MailPushDispatcher(
    MailPushSignal signal, IEnumerable<IPushSender> senders, IServiceScopeFactory scopes, TimeProvider time, ILogger<MailPushDispatcher> logger) : BackgroundService
{
    public const string Category = "mail";
    public const string Line = "New mail";
    public static readonly TimeSpan Every = TimeSpan.FromSeconds(5);
    public static readonly TimeSpan GiveUpAfter = TimeSpan.FromHours(1);

    private const int Batch = 100;
    private const int AtOnce = 8;

    private readonly Dictionary<string, IPushSender> _senders = senders.ToDictionary(s => s.Platform, StringComparer.Ordinal);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                while (await SendDueAsync(stoppingToken) == Batch)
                {
                    // There were more than fit in one go.
                }
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                // The database was away. What was in it still is.
                LogFailed(logger, e);
            }

            using var turn = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
            await Task.WhenAny(signal.WaitAsync(turn.Token), Task.Delay(Every, time, turn.Token));
            await turn.CancelAsync();
        }
    }

    /// <summary>How many were due, at most <see cref="Batch"/>.</summary>
    private async Task<int> SendDueAsync(CancellationToken cancellationToken)
    {
        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var now = time.GetUtcNow();
        var due = await db.MailPushes.AsNoTracking()
            .Where(p => p.DueAt <= now)
            .OrderBy(p => p.DueAt).ThenBy(p => p.SubscriptionId)
            .Take(Batch)
            .Join(db.MailSubscriptions, p => p.SubscriptionId, s => s.Id, (p, s) => new { Push = p, s.SessionId, s.AccountTag })
            .ToListAsync(cancellationToken);
        if (due.Count == 0)
        {
            return 0;
        }

        // A push without a phone goes away unsent: the sign-in ended, or never gave a token.
        var sessions = due.Select(d => d.SessionId).ToList();
        var phones = await db.PushDevices.AsNoTracking()
            .Where(d => sessions.Contains(d.SessionId) && db.Users.Any(u => u.Id == d.UserId && u.DisabledAt == null))
            .Where(d => db.AccountSessions.Any(s =>
                s.Id == d.SessionId && s.Kind == AccountSessionKinds.Mail && s.RevokedAt == null && (s.RefreshExpiresAt == null || s.RefreshExpiresAt > now)))
            .ToDictionaryAsync(d => d.SessionId, cancellationToken);

        var results = new PushSendResult[due.Count];
        var options = new ParallelOptions { MaxDegreeOfParallelism = AtOnce, CancellationToken = cancellationToken };
        await Parallel.ForAsync(0, due.Count, options, async (i, token) =>
        {
            var item = due[i];
            results[i] = phones.GetValueOrDefault(item.SessionId) is { } phone
                ? await SendAsync(
                    new PushDelivery(
                        phone.Id, phone.Platform, phone.PushToken, Line, Category, NotificationId: 0, item.Push.MessageId, AccountTag: item.AccountTag, App: PushApps.Mail),
                    token)
                : PushSendResult.Disabled;
        });
        for (var i = 0; i < due.Count; i++)
        {
            if (results[i] == PushSendResult.Unregistered)
            {
                var token = phones[due[i].SessionId].PushToken;
                await db.PushDevices.Where(d => d.PushToken == token).ExecuteDeleteAsync(cancellationToken);
            }

            await SettleAsync(db, due[i].Push, results[i], cancellationToken);
        }

        return due.Count;
    }

    private async Task<PushSendResult> SendAsync(PushDelivery delivery, CancellationToken cancellationToken)
    {
        if (!_senders.TryGetValue(delivery.Platform, out var sender))
        {
            return PushSendResult.Disabled;
        }

        try
        {
            return await sender.SendAsync(delivery, cancellationToken);
        }
        catch (Exception e) when (e is not OperationCanceledException)
        {
            LogFailed(logger, e);
            return PushSendResult.Failed;
        }
    }

    private async Task SettleAsync(AppDbContext db, Data.Mail.MailPush push, PushSendResult result, CancellationToken cancellationToken)
    {
        var now = time.GetUtcNow();
        var row = db.MailPushes.Where(p => p.SubscriptionId == push.SubscriptionId);
        if (result == PushSendResult.Failed && now - push.CreatedAt < GiveUpAfter)
        {
            var next = now + TimeSpan.FromSeconds(15 * Math.Pow(2, Math.Min(push.Tries, 6)));
            await row.ExecuteUpdateAsync(p => p.SetProperty(x => x.Tries, x => x.Tries + 1).SetProperty(x => x.DueAt, next), cancellationToken);
            return;
        }

        if (result == PushSendResult.Sent)
        {
            await db.MailSubscriptions.Where(s => s.Id == push.SubscriptionId).ExecuteUpdateAsync(s => s.SetProperty(x => x.PushedAt, now), cancellationToken);
        }

        // Mail that came while this one was on its way gets a push of its own a little later.
        if (await row.Where(p => p.Events == push.Events).ExecuteDeleteAsync(cancellationToken) == 0)
        {
            var next = now + MailEndpoints.Spacing;
            await row.ExecuteUpdateAsync(
                p => p.SetProperty(x => x.Tries, 0).SetProperty(x => x.CreatedAt, now).SetProperty(x => x.DueAt, next), cancellationToken);
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Mail pushes could not be sent")]
    private static partial void LogFailed(ILogger logger, Exception exception);
}

internal static class MailSetup
{
    public static IServiceCollection AddWebsiteMail(this IServiceCollection services)
    {
        services.AddSingleton<MailPushSignal>();
        services.AddHostedService<MailPushDispatcher>();
        services.AddAuthentication().AddScheme<AuthenticationSchemeOptions, MailServerAuthenticationHandler>(MailServerAuthenticationHandler.SchemeName, null);
        return services;
    }
}
