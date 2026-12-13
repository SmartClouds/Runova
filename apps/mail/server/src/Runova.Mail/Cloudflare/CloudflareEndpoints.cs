using System.Security.Claims;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Riok.Mapperly.Abstractions;
using Runova.Mail.Admin;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Security;

namespace Runova.Mail.Cloudflare;

/// <summary><c>Purpose</c> finishes "this lets the server ...".</summary>
internal sealed record CloudflareRightDto(string Id, string Label, string Purpose, string Group);

/// <summary><c>State</c> is one of <c>off</c>, <c>starting</c>, <c>connected</c> and <c>failed</c>.</summary>
internal sealed record AddressDto(string Hostname, string Url, string State, string? Problem);

internal sealed record CloudflareStatusDto(bool Connected, string TokenPage, IReadOnlyList<CloudflareRightDto> Rights, AddressDto? Address);

/// <summary>
/// <c>Receiving</c> is <c>notSetUp</c>, <c>waitingForNameservers</c>, <c>settingUp</c>, <c>ready</c> or <c>broken</c>.
/// <c>Sending</c> is <c>notSetUp</c>, <c>settingUp</c>, <c>checking</c>, <c>ready</c> or <c>broken</c>, through the account <c>ProviderId</c>.
/// <c>CatchAllPersonId</c> gets mail for addresses nobody has, or it is null and such mail is refused.
/// </summary>
internal sealed record DomainDto(
    Guid Id, string Name, string Receiving, string? Problem, long? CheckedAt, string Sending, string? SendingProblem, long? SendingCheckedAt, Guid? ProviderId, Guid? CatchAllPersonId, long CreatedAt);

/// <summary>A domain of the Cloudflare account that is not added. One that is not active still waits for its nameservers.</summary>
internal sealed record AvailableDomainDto(string Name, bool Active);

/// <summary><c>Problem</c> says why <c>Available</c> could not be read. The domains that are here are listed anyway.</summary>
internal sealed record DomainListDto(IReadOnlyList<DomainDto> Domains, IReadOnlyList<AvailableDomainDto> Available, string? Problem);

internal sealed record CloudflareTokenRequest(string? Token);

/// <summary><c>Replace</c> names the conflicts a person said yes to, from the answer before.</summary>
internal sealed record AddressRequest(string? Hostname, IReadOnlyList<string>? Replace);

internal sealed record DomainRequest(string? Name, IReadOnlyList<string>? Replace);

[Mapper]
internal static partial class CloudflareMapper
{
    [MapProperty(nameof(CloudflareRight.Can), nameof(CloudflareRightDto.Purpose))]
    public static partial CloudflareRightDto ToDto(CloudflareRight right);

    [MapProperty(nameof(MailDomain.ReceivingProblem), nameof(DomainDto.Problem))]
    [MapProperty(nameof(MailDomain.ReceivingCheckedAt), nameof(DomainDto.CheckedAt))]
    [MapperIgnoreSource(nameof(MailDomain.CatchAllMailboxId))]
    [MapperIgnoreSource(nameof(MailDomain.ZoneId))]
    [MapperIgnoreSource(nameof(MailDomain.AccountId))]
    [MapperIgnoreSource(nameof(MailDomain.Before))]
    [MapperIgnoreSource(nameof(MailDomain.ProviderDomainId))]
    [MapperIgnoreSource(nameof(MailDomain.ProviderDomainIsOurs))]
    [MapperIgnoreSource(nameof(MailDomain.SendingRecords))]
    public static partial DomainDto ToDto(MailDomain domain, Guid? catchAllPersonId);

    [MapProperty(nameof(CloudflareZone.IsActive), nameof(AvailableDomainDto.Active))]
    [MapperIgnoreSource(nameof(CloudflareZone.Id))]
    [MapperIgnoreSource(nameof(CloudflareZone.Status))]
    [MapperIgnoreSource(nameof(CloudflareZone.Account))]
    [MapperIgnoreSource(nameof(CloudflareZone.NameServers))]
    public static partial AvailableDomainDto ToAvailable(CloudflareZone zone);
}

internal static class CloudflareEndpoints
{
    public static IServiceCollection AddCloudflare(this IServiceCollection services)
    {
        services.AddHttpClient(CloudflareAccess.HttpName, client => client.Timeout = TimeSpan.FromSeconds(30))
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false, PooledConnectionLifetime = TimeSpan.FromMinutes(5) });
        services.AddSingleton<CloudflareGate>();
        services.AddSingleton<CloudflareAccess>();
        services.AddSingleton<Cloudflared>();
        services.AddSingleton<TunnelRunner>();
        services.AddHostedService<TemporaryAddress>();
        services.AddHostedService(provider => provider.GetRequiredService<TunnelRunner>());
        services.AddSingleton<DomainWatch>();
        services.AddHostedService(provider => provider.GetRequiredService<DomainWatch>());
        services.AddScoped<MailWorker>();
        services.AddScoped<PublicAddress>();
        services.AddScoped<MailDomains>();
        services.AddScoped<MailDoctor>();
        services.AddHttpClient(MailDoctor.HttpName, client => client.Timeout = TimeSpan.FromSeconds(10))
            .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
        return services;
    }

    public static void MapCloudflare(this RouteGroupBuilder api)
    {
        api.MapDoctor();
        var admin = api.MapGroup("/admin").WithTags("Domains");
        admin.MapGet("/cloudflare", StatusAsync).RequireAuthorization(MailPolicies.Admin);
        admin.MapPut("/cloudflare/token", ConnectAsync).RequireAuthorization(MailPolicies.Owner, MailPolicies.StepUp);
        admin.MapDelete("/cloudflare/token", DisconnectAsync).RequireAuthorization(MailPolicies.Owner, MailPolicies.StepUp);
        admin.MapPut("/address", SetAddressAsync).RequireAuthorization(MailPolicies.Owner);
        admin.MapDelete("/address", RemoveAddressAsync).RequireAuthorization(MailPolicies.Owner, MailPolicies.StepUp);
        admin.MapGet("/domains", ListAsync).RequireAuthorization(MailPolicies.DomainAdmin);
        admin.MapPost("/domains", AddAsync).RequireAuthorization(MailPolicies.Admin);
        admin.MapDelete("/domains/{id:guid}", RemoveAsync).RequireAuthorization(MailPolicies.Admin);
    }

    private static async Task<CloudflareStatusDto> StatusOfAsync(MailDbContext db, CloudflareAccess access, TunnelRunner tunnel, CancellationToken cancellationToken)
    {
        var setup = await db.CloudflareSetups.AsNoTracking().SingleOrDefaultAsync(cancellationToken);
        var address = setup is { Hostname: { } hostname } ? new AddressDto(hostname, setup.Url()!, tunnel.Status.State, tunnel.Status.Problem) : null;
        return new CloudflareStatusDto(
            await access.IsConnectedAsync(cancellationToken), CloudflareAccess.TokenPage, [.. CloudflareRights.All.Select(CloudflareMapper.ToDto)], address);
    }

    private static async Task<Ok<CloudflareStatusDto>> StatusAsync(MailDbContext db, CloudflareAccess access, TunnelRunner tunnel, CancellationToken cancellationToken) =>
        TypedResults.Ok(await StatusOfAsync(db, access, tunnel, cancellationToken));

    private static async Task<Results<Ok<CloudflareStatusDto>, ProblemHttpResult>> ConnectAsync(
        CloudflareTokenRequest request, ClaimsPrincipal user, MailDbContext db, CloudflareAccess access, TunnelRunner tunnel, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await access.ConnectAsync(request.Token, cancellationToken) is { } refused)
        {
            return refused;
        }

        await audit.AppendAsync(new AuditEntry("cloudflare.connect", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.Ok(await StatusOfAsync(db, access, tunnel, cancellationToken));
    }

    private static async Task<NoContent> DisconnectAsync(ClaimsPrincipal user, CloudflareAccess access, AuditLog audit, CancellationToken cancellationToken)
    {
        await access.ForgetAsync(cancellationToken);
        await audit.AppendAsync(new AuditEntry("cloudflare.disconnect", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<CloudflareStatusDto>, ProblemHttpResult>> SetAddressAsync(
        AddressRequest request, ClaimsPrincipal user, MailDbContext db, PublicAddress address, CloudflareAccess access, TunnelRunner tunnel, AuditLog audit, CancellationToken cancellationToken)
    {
        var set = await address.SetAsync(request.Hostname, request.Replace ?? [], cancellationToken);
        if (set.IsRefused)
        {
            return set.Problem;
        }

        await audit.AppendAsync(new AuditEntry("address.set", AuditResults.Success, user.UserId(), set.Value.Hostname), cancellationToken);
        return TypedResults.Ok(await StatusOfAsync(db, access, tunnel, cancellationToken));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveAddressAsync(
        ClaimsPrincipal user, PublicAddress address, AuditLog audit, CancellationToken cancellationToken)
    {
        var removed = await address.RemoveAsync(cancellationToken);
        if (removed.IsRefused)
        {
            return removed.Problem;
        }

        await audit.AppendAsync(new AuditEntry("address.remove", AuditResults.Success, user.UserId()), cancellationToken);
        return TypedResults.NoContent();
    }

    /// <summary>A domain as the API shows it, with whose mailbox its catch-all is.</summary>
    internal static async Task<DomainDto> DescribeAsync(this MailDbContext db, MailDomain domain, CancellationToken cancellationToken) =>
        CloudflareMapper.ToDto(domain, (await CatchAllsAsync(db, [domain], cancellationToken)).GetValueOrDefault(domain.Id));

    private static async Task<Dictionary<Guid, Guid?>> CatchAllsAsync(MailDbContext db, IReadOnlyCollection<MailDomain> domains, CancellationToken cancellationToken)
    {
        var mailboxes = domains.Select(d => d.CatchAllMailboxId).OfType<Guid>().ToList();
        var people = await db.Mailboxes.AsNoTracking().Where(m => mailboxes.Contains(m.Id)).ToDictionaryAsync(m => m.Id, m => m.UserId, cancellationToken);
        return domains.ToDictionary(d => d.Id, d => d.CatchAllMailboxId is { } id && people.TryGetValue(id, out var person) ? person : (Guid?)null);
    }

    /// <summary>All of them with what else is at Cloudflare, or a domain admin's own.</summary>
    private static async Task<Ok<DomainListDto>> ListAsync(Caller caller, MailDbContext db, CloudflareAccess access, CancellationToken cancellationToken)
    {
        var domains = (await db.Domains.AsNoTracking().OrderBy(d => d.Name).ToListAsync(cancellationToken)).Where(d => caller.Runs(d.Id)).ToList();
        var catchAlls = await CatchAllsAsync(db, domains, cancellationToken);
        if (!caller.HasAll)
        {
            return TypedResults.Ok(new DomainListDto([.. domains.Select(d => CloudflareMapper.ToDto(d, catchAlls[d.Id]))], [], null));
        }

        IReadOnlyList<CloudflareZone> zones = [];
        string? problem = null;
        try
        {
            zones = await (await access.OpenAsync(cancellationToken)).ZonesAsync(cancellationToken);
        }
        catch (CloudflareException error)
        {
            problem = error.Message;
        }

        var added = domains.Select(d => d.Name).ToHashSet(StringComparer.Ordinal);
        return TypedResults.Ok(new DomainListDto(
            [.. domains.Select(d => CloudflareMapper.ToDto(d, catchAlls[d.Id]))],
            [.. zones.Where(z => !added.Contains(z.Name)).OrderBy(z => z.Name, StringComparer.Ordinal).Select(CloudflareMapper.ToAvailable)],
            problem));
    }

    private static async Task<Results<Ok<DomainDto>, ProblemHttpResult>> AddAsync(
        DomainRequest request, ClaimsPrincipal user, MailDbContext db, MailDomains domains, AuditLog audit, CancellationToken cancellationToken)
    {
        var added = await domains.AddAsync(request.Name, request.Replace ?? [], cancellationToken);
        if (added.IsRefused)
        {
            return added.Problem;
        }

        await audit.AppendAsync(new AuditEntry("domain.add", AuditResults.Success, user.UserId(), added.Value.Name), cancellationToken);
        return TypedResults.Ok(await db.DescribeAsync(added.Value, cancellationToken));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveAsync(
        Guid id, ClaimsPrincipal user, MailDomains domains, AuditLog audit, CancellationToken cancellationToken, bool onlyHere = false)
    {
        if (await domains.RemoveAsync(id, onlyHere, cancellationToken) is not { } name)
        {
            return Problems.Of(Problems.NotFound, "The server does not have this domain.");
        }

        await audit.AppendAsync(
            new AuditEntry("domain.remove", AuditResults.Success, user.UserId(), name, new Dictionary<string, string?> { ["onlyHere"] = onlyHere ? "true" : "false" }),
            cancellationToken);
        return TypedResults.NoContent();
    }
}
