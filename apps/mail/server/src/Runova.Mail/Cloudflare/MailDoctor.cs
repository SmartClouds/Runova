using System.Security.Claims;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Security;
using Runova.Mail.Sending;
using Runova.Mail.Storage;

namespace Runova.Mail.Cloudflare;

/// <summary>
/// One thing that was looked at. <c>State</c> is <c>ok</c>, <c>warning</c>, <c>failed</c>, or
/// <c>unknown</c> when something before it keeps it from being seen. <c>Detail</c> says what is wrong and
/// what to do. <c>CanRepair</c> means the repair button fixes it.
/// </summary>
internal sealed record CheckDto(string Id, string? Domain, string State, string Detail, bool CanRepair);

internal sealed record DoctorDto(IReadOnlyList<CheckDto> Checks);

/// <summary>Follows the way a message takes, and finds where it would stop.</summary>
internal sealed class MailDoctor(
    MailDbContext db,
    CloudflareAccess access,
    PublicAddress address,
    MailDomains domains,
    SendingAccounts accounts,
    TunnelRunner tunnel,
    IngestSecret secret,
    IObjectStore files,
    IHttpClientFactory clients)
{
    public const string HttpName = "doctor";

    public const string Ok = "ok";
    public const string Failed = "failed";

    private const string Warning = "warning";
    private const string Unknown = "unknown";

    private static readonly TimeSpan _clockWarning = TimeSpan.FromMinutes(1);

    public async Task<DoctorDto> LookAsync(CancellationToken cancellationToken)
    {
        var checks = new List<CheckDto> { await FilesAsync(cancellationToken) };
        var setup = await db.CloudflareSetups.AsNoTracking().SingleOrDefaultAsync(cancellationToken);
        var (client, zones, token) = await TokenAsync(cancellationToken);
        checks.Add(token);
        if (client?.ClockAhead is { } ahead)
        {
            checks.Add(Clock(ahead));
        }

        checks.AddRange(await ProvidersAsync(cancellationToken));
        if (setup is { Hostname: { } hostname })
        {
            checks.Add(Tunnel());
            checks.Add(zones is null
                ? CanNotSee("record")
                : await SeeAsync("record", null, () => RecordAsync(client!, setup, hostname, cancellationToken)));
            checks.Add(await PublicAsync(setup.Url()!, cancellationToken));
            foreach (var domain in await db.Domains.AsNoTracking().Where(d => d.ZoneId != null).OrderBy(d => d.Name).ToListAsync(cancellationToken))
            {
                checks.Add(zones is null
                    ? CanNotSee("worker", domain.Name)
                    : await SeeAsync("worker", domain.Name, () => WorkerAsync(client!, setup, domain, cancellationToken)));
                checks.Add(zones is null
                    ? CanNotSee("receiving", domain.Name)
                    : await SeeAsync("receiving", domain.Name, () => ReceivingAsync(domain, cancellationToken)));
                checks.Add(await SendingAsync(domain.Id, cancellationToken));
            }
        }

        return new DoctorDto(checks);
    }

    /// <summary>Does again what the server set up itself. What belongs to somebody else is left for a person to decide.</summary>
    public async Task RepairAsync(CancellationToken cancellationToken)
    {
        var setup = await db.CloudflareSetups.AsNoTracking().SingleOrDefaultAsync(cancellationToken);
        if (setup?.Hostname is not { } hostname)
        {
            return;
        }

        // Without a yes to anything, so each of these stops where it would have to replace something.
        await address.SetAsync(hostname, [], cancellationToken);
        // Another fingerprint than any real one, so the Worker goes up again even where it looks right.
        await db.CloudflareWorkers.ExecuteUpdateAsync(w => w.SetProperty(x => x.Fingerprint, string.Empty), cancellationToken);
        db.ChangeTracker.Clear();
        await domains.RefreshWorkersAsync(cancellationToken);
        await accounts.EnsureHooksAsync(everything: true, cancellationToken);
        foreach (var name in await db.Domains.AsNoTracking().Where(d => d.ZoneId != null).Select(d => d.Name).ToListAsync(cancellationToken))
        {
            await domains.AddAsync(name, [], cancellationToken);
        }
    }

    private static CheckDto CanNotSee(string id, string? domain = null) =>
        new(id, domain, Unknown, "This can only be seen with a Cloudflare token that works.", false);

    private static async Task<CheckDto> SeeAsync(string id, string? domain, Func<Task<CheckDto>> look)
    {
        try
        {
            return await look();
        }
        catch (CloudflareException error)
        {
            return new CheckDto(id, domain, Unknown, error.Message, false);
        }
    }

    private async Task<CheckDto> FilesAsync(CancellationToken cancellationToken)
    {
        try
        {
            await files.CheckAsync(cancellationToken);
            return new CheckDto("files", null, Ok, "Mail files can be stored and read.", false);
        }
        catch (ObjectStoreUnavailableException error)
        {
            return new CheckDto("files", null, Failed, $"Mail files can not be stored, so new mail waits at its senders. {error.Message}", false);
        }
    }

    private async Task<(CloudflareClient? Client, IReadOnlyList<CloudflareZone>? Zones, CheckDto Check)> TokenAsync(CancellationToken cancellationToken)
    {
        CloudflareClient? client = null;
        try
        {
            client = await access.OpenAsync(cancellationToken);
            var zones = await client.ZonesAsync(cancellationToken);
            return (client, zones, new CheckDto("token", null, Ok, "Cloudflare accepts the token.", false));
        }
        catch (CloudflareException error)
        {
            // Mail goes on without it. Only changes need it.
            return (client, null, new CheckDto("token", null, error.Fault is CloudflareFault.NotConnected || error.IsPassing ? Warning : Failed, error.Message, false));
        }
    }

    private static CheckDto Clock(TimeSpan ahead)
    {
        var off = ahead.Duration();
        var words = $"This server's clock is {Math.Round(off.TotalMinutes, 1)} minutes {(ahead > TimeSpan.Zero ? "behind" : "ahead")}.";
        return off >= UsedNonces.Window
            ? new CheckDto("clock", null, Failed, words + " Mail from the Worker is refused until it is right. Turn on time synchronization on the server.", false)
            : off >= _clockWarning
                ? new CheckDto("clock", null, Warning, words + " From five minutes on, no mail would come in. Turn on time synchronization on the server.", false)
                : new CheckDto("clock", null, Ok, "This server's clock is right.", false);
    }

    private CheckDto Tunnel() => tunnel.Status switch
    {
        { State: TunnelStates.Connected } => new CheckDto("tunnel", null, Ok, "The tunnel to Cloudflare is connected.", false),
        { State: TunnelStates.Starting } => new CheckDto("tunnel", null, Warning, "The tunnel to Cloudflare is connecting.", false),
        var status => new CheckDto("tunnel", null, Failed, status.Problem ?? "The tunnel to Cloudflare does not run.", true),
    };

    private static async Task<CheckDto> RecordAsync(CloudflareClient client, CloudflareSetup setup, string hostname, CancellationToken cancellationToken)
    {
        var records = await client.RecordsAsync(setup.ZoneId!, hostname, null, cancellationToken);
        var answering = records.Where(r => r.Type is "A" or "AAAA" or "CNAME").ToList();
        return answering switch
        {
            [{ Type: "CNAME", Proxied: true } only] when only.Content == PublicAddress.Target(setup.TunnelId!) =>
                new CheckDto("record", null, Ok, $"{hostname} points to the tunnel.", false),
            [] => new CheckDto("record", null, Failed, $"{hostname} has no DNS record.", true),
            _ => new CheckDto("record", null, Failed, $"{hostname} points somewhere else. Set the address again to take it back.", false),
        };
    }

    /// <summary>Asks the public address something only this server can answer.</summary>
    private async Task<CheckDto> PublicAsync(string url, CancellationToken cancellationToken)
    {
        var question = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        try
        {
            using var http = clients.CreateClient(HttpName);
            using var answer = await http.GetAsync(new Uri($"{url}{Ingest.CheckPath}?question={question}"), cancellationToken);
            if (!answer.IsSuccessStatusCode)
            {
                return new CheckDto("publicAddress", null, Failed, $"{url} answers with an error ({(int)answer.StatusCode}). When the tunnel was just set up, give it a minute.", false);
            }

            var proof = await answer.Content.ReadAsStringAsync(cancellationToken);
            return proof == Ingest.Proof(await secret.ReadOrMakeAsync(cancellationToken), question)
                ? new CheckDto("publicAddress", null, Ok, $"{url} leads to this server.", false)
                : new CheckDto("publicAddress", null, Failed, $"Another server answers on {url}.", false);
        }
        catch (Exception error) when (error is HttpRequestException || (error is TaskCanceledException && !cancellationToken.IsCancellationRequested))
        {
            return new CheckDto("publicAddress", null, Failed, $"{url} can not be reached. A new name can take a few minutes to work.", false);
        }
    }

    private static async Task<CheckDto> WorkerAsync(CloudflareClient client, CloudflareSetup setup, MailDomain domain, CancellationToken cancellationToken)
    {
        var bindings = await client.WorkerBindingsAsync(domain.AccountId!, setup.NameAtCloudflare(), cancellationToken);
        return bindings is null
            ? new CheckDto("worker", domain.Name, Failed, "The Worker that passes mail on is gone from Cloudflare.", true)
            : bindings.SingleOrDefault(b => b.Name == "MAIL_URL")?.Text != setup.Url() || !bindings.Any(b => b.Name == "MAIL_SECRET")
                ? new CheckDto("worker", domain.Name, Failed, "The Worker that passes mail on has other settings than this server gave it.", true)
                : new CheckDto("worker", domain.Name, Ok, "The Worker passes mail on to this server.", false);
    }

    private async Task<List<CheckDto>> ProvidersAsync(CancellationToken cancellationToken)
    {
        var connected = await db.Providers.AsNoTracking().OrderBy(p => p.CreatedAt).ToListAsync(cancellationToken);
        if (connected.Count == 0)
        {
            return [new CheckDto("provider", null, Warning, "No sending service is connected, so people can only write to each other here.", false)];
        }

        var checks = new List<CheckDto>();
        foreach (var account in connected)
        {
            var id = "provider." + account.Kind;
            if (await accounts.OpenAsync(account, cancellationToken) is not { } provider)
            {
                checks.Add(new CheckDto(id, null, Failed, "Its key is gone. Connect it again.", false));
                continue;
            }

            try
            {
                await provider.CheckAsync(cancellationToken);
                await accounts.NoteAsync(account.Id, null, cancellationToken);
                checks.Add(account.HookProblem is { } problem
                    ? new CheckDto(id, null, Warning, $"It sends, and the server does not hear whether mail arrives. {problem}", true)
                    : new CheckDto(id, null, Ok, $"{provider.Name} accepts the key.", false));
            }
            catch (ProviderException error)
            {
                await accounts.NoteAsync(account.Id, error, cancellationToken);
                checks.Add(new CheckDto(id, null, error.IsPassing ? Warning : Failed, error.Message, false));
            }
        }

        return checks;
    }

    /// <summary>Looked at after receiving, which brings what is known about the domain up to date.</summary>
    private async Task<CheckDto> SendingAsync(Guid id, CancellationToken cancellationToken)
    {
        var domain = await db.Domains.AsNoTracking().SingleAsync(d => d.Id == id, cancellationToken);
        return domain.Sending switch
        {
            DomainSendingStates.Ready => new CheckDto("sending", domain.Name, Ok, "It can send mail.", false),
            DomainSendingStates.Broken => new CheckDto("sending", domain.Name, Failed, domain.SendingProblem ?? "It can not send mail.", true),
            DomainSendingStates.NotSetUp => new CheckDto("sending", domain.Name, Warning, "It can not send mail to other servers, because no sending service is set up for it.", false),
            _ => new CheckDto("sending", domain.Name, Warning, domain.SendingProblem ?? "It is being set up.", false),
        };
    }

    private async Task<CheckDto> ReceivingAsync(MailDomain domain, CancellationToken cancellationToken)
    {
        await domains.CheckAsync(domain.Id, cancellationToken);
        var now = await db.Domains.AsNoTracking().SingleAsync(d => d.Id == domain.Id, cancellationToken);
        return now.Receiving switch
        {
            ReceivingStates.Ready => new CheckDto("receiving", domain.Name, Ok, "Its mail comes here.", false),
            ReceivingStates.Broken => new CheckDto(
                "receiving", domain.Name, Failed, now.ReceivingProblem ?? "Its mail does not come here.", await domains.IsFreeAsync(domain.Name, cancellationToken)),
            _ => new CheckDto("receiving", domain.Name, Warning, now.ReceivingProblem ?? "It is being set up.", false),
        };
    }
}

internal static class DoctorEndpoints
{
    public static void MapDoctor(this RouteGroupBuilder api)
    {
        var doctor = api.MapGroup("/admin/doctor").WithTags("Domains");
        doctor.MapGet(string.Empty, LookAsync).RequireAuthorization(MailPolicies.Admin);
        doctor.MapPost("/repair", RepairAsync).RequireAuthorization(MailPolicies.Owner);
        doctor.MapPost("/round-trip/{domainId:guid}", RoundTripAsync).RequireAuthorization(MailPolicies.Admin);
    }

    private static async Task<Ok<DoctorDto>> LookAsync(MailDoctor doctor, CancellationToken cancellationToken) =>
        TypedResults.Ok(await doctor.LookAsync(cancellationToken));

    /// <summary>Sends a test message out and waits until it is back, for a bit more than a minute at most.</summary>
    private static async Task<Results<Ok<CheckDto>, ProblemHttpResult>> RoundTripAsync(Guid domainId, RoundTrip trip, CancellationToken cancellationToken) =>
        await trip.RunAsync(domainId, cancellationToken) is { } check
            ? TypedResults.Ok(check)
            : Http.Problems.Of(Http.Problems.NotFound, "The server does not have this domain.");

    /// <summary>Repairs what can be, and looks again.</summary>
    private static async Task<Ok<DoctorDto>> RepairAsync(ClaimsPrincipal user, MailDoctor doctor, AuditLog audit, CancellationToken cancellationToken)
    {
        await doctor.RepairAsync(cancellationToken);
        await audit.AppendAsync(new AuditEntry("doctor.repair", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.Ok(await doctor.LookAsync(cancellationToken));
    }
}
