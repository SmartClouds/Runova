using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Cloudflare;

/// <summary>
/// The name people and the Worker reach this server by: a Cloudflare Tunnel, and a record that points
/// to it. Every step looks before it acts, so one that stopped halfway is finished by doing it again.
/// </summary>
internal sealed class PublicAddress(
    MailDbContext db,
    CloudflareAccess access,
    CloudflareGate gate,
    MailWorker worker,
    ServerSecrets secrets,
    TunnelRunner tunnel,
    IConfiguration configuration)
{
    private static readonly HashSet<string> _addressTypes = ["A", "AAAA", "CNAME"];

    /// <summary>Where cloudflared finds the server: the same machine, and the same container.</summary>
    private Uri Local => new($"http://127.0.0.1:{MailApplication.PortOf(configuration)}");

    /// <param name="yes">What may be replaced, by the kinds the last answer named.</param>
    public async Task<Outcome<CloudflareSetup>> SetAsync(string? wanted, IReadOnlyCollection<string> yes, CancellationToken cancellationToken)
    {
        if (EmailAddress.NormalizeDomain(wanted) is not { } hostname)
        {
            return Problems.Invalid("hostname", "Enter a name such as mail.example.com.");
        }

        using var place = await gate.EnterAsync(cancellationToken);
        var client = await access.OpenAsync(cancellationToken);
        var zones = await client.ZonesAsync(cancellationToken);
        var zone = ZoneOf(zones, hostname);
        if (zone is not { IsActive: true })
        {
            return Problems.Invalid("hostname", zone is null
                ? "Use a name under one of the domains in your Cloudflare account."
                : $"{zone.Name} does not use Cloudflare's nameservers yet. Use a name under a domain that does.");
        }

        var setup = await db.CloudflareSetupAsync(cancellationToken);
        var account = zone.Account.Id;
        var existing = await FindTunnelAsync(client, setup, account, cancellationToken);
        var foreign = await ForeignAsync(client, zone.Id, hostname, existing?.Id, cancellationToken);
        if (foreign.Count > 0 && !yes.Contains(Conflict.Record))
        {
            return Conflict.Ask($"{hostname} is in use.", new Conflict(Conflict.Record, [.. foreign.Select(r => $"{r.Type} {r.Content}")]));
        }

        if (foreign.Count > 0)
        {
            // Written down before they go, so they can come back whatever happens next. A try that
            // stopped may have written them down already.
            setup.Replaced = [.. setup.Replaced, .. foreign.Where(r => !setup.Replaced.Any(known => known.Id == r.Id))];
            await db.SaveChangesAsync(cancellationToken);
        }

        existing ??= await client.MakeTunnelAsync(account, setup.NameAtCloudflare(), cancellationToken);
        await client.RouteTunnelAsync(account, existing.Id, hostname, Local, cancellationToken);
        await secrets.WriteAsync(TunnelRunner.TokenName, await client.TunnelTokenAsync(account, existing.Id, cancellationToken), cancellationToken);
        foreach (var record in foreign)
        {
            await client.RemoveRecordAsync(zone.Id, record.Id, cancellationToken);
        }

        if ((await client.RecordsAsync(zone.Id, hostname, "CNAME", cancellationToken)).Count == 0)
        {
            await client.AddRecordAsync(zone.Id, new CloudflareRecord
            {
                Type = "CNAME",
                Name = hostname,
                Content = Target(existing.Id),
                Proxied = true,
                Comment = "Runova Mail: the mail server's own address",
            }, cancellationToken);
        }

        await worker.EnsureAllAsync(client, setup, "https://" + hostname, cancellationToken);
        // The last name, and any that a try stopped at before somebody chose this one.
        foreach (var old in setup.Replaced.Select(r => r.Name).Append(setup.Hostname).OfType<string>().Distinct().Where(name => name != hostname).ToList())
        {
            await CleanUpAsync(client, setup, zones, old, [setup.TunnelId, existing.Id], cancellationToken);
        }

        if (setup.TunnelId is { } oldTunnel && setup.AccountId is { } oldAccount && oldAccount != account)
        {
            await client.RemoveTunnelAsync(oldAccount, oldTunnel, cancellationToken);
        }

        (setup.Hostname, setup.ZoneId, setup.AccountId, setup.TunnelId) = (hostname, zone.Id, account, existing.Id);
        await db.SaveChangesAsync(cancellationToken);
        tunnel.Restart();
        return setup;
    }

    public async Task<Outcome<CloudflareSetup>> RemoveAsync(CancellationToken cancellationToken)
    {
        using var place = await gate.EnterAsync(cancellationToken);
        var setup = await db.CloudflareSetupAsync(cancellationToken);
        if (setup.Hostname is not { } hostname)
        {
            return setup;
        }

        if (await db.Domains.AnyAsync(d => d.ZoneId != null, cancellationToken))
        {
            return Problems.Of(Problems.Conflict, "Mail for your domains comes through this address. Remove the domains first, or move to another address.");
        }

        var client = await access.OpenAsync(cancellationToken);
        await CleanUpAsync(client, setup, await client.ZonesAsync(cancellationToken), hostname, [setup.TunnelId], cancellationToken);
        await secrets.ForgetAsync(TunnelRunner.TokenName, cancellationToken);
        tunnel.Restart();
        if (setup is { TunnelId: { } id, AccountId: { } account })
        {
            await client.RemoveTunnelAsync(account, id, cancellationToken);
        }

        (setup.Hostname, setup.ZoneId, setup.AccountId, setup.TunnelId) = (null, null, null, null);
        await db.SaveChangesAsync(cancellationToken);
        return setup;
    }

    private static CloudflareZone? ZoneOf(IReadOnlyList<CloudflareZone> zones, string hostname) => zones
        .Where(z => hostname == z.Name || hostname.EndsWith("." + z.Name, StringComparison.Ordinal))
        .OrderByDescending(z => z.Name.Length).ThenByDescending(z => z.IsActive).FirstOrDefault();

    public static string Target(string tunnelId) => tunnelId + ".cfargotunnel.com";

    /// <summary>The server's tunnel in this account: the one it knows, or one by its name from a try that stopped.</summary>
    private static async Task<CloudflareTunnel?> FindTunnelAsync(CloudflareClient client, CloudflareSetup setup, string account, CancellationToken cancellationToken)
    {
        if (setup.TunnelId is { } known && setup.AccountId == account && await client.TunnelAsync(account, known, cancellationToken) is { } found)
        {
            return found;
        }

        var name = setup.NameAtCloudflare();
        return (await client.TunnelsAsync(account, name, cancellationToken)).FirstOrDefault(t => t.Name == name && t.DeletedAt is null);
    }

    /// <summary>What else answers under the name.</summary>
    private static async Task<List<CloudflareRecord>> ForeignAsync(
        CloudflareClient client, string zone, string hostname, string? tunnelId, CancellationToken cancellationToken) =>
        [.. (await client.RecordsAsync(zone, hostname, null, cancellationToken))
            .Where(r => _addressTypes.Contains(r.Type) && (tunnelId is null || r.Content != Target(tunnelId)))];

    /// <summary>Takes the server's record from a name and puts back what was there.</summary>
    /// <param name="tunnels">Those of this server, which its records point to.</param>
    private static async Task CleanUpAsync(
        CloudflareClient client, CloudflareSetup setup, IReadOnlyList<CloudflareZone> zones, string hostname, IReadOnlyList<string?> tunnels, CancellationToken cancellationToken)
    {
        // Without its domain in the account, its records are gone too.
        if (ZoneOf(zones, hostname)?.Id is not { } zone)
        {
            setup.Replaced = [.. setup.Replaced.Where(r => r.Name != hostname)];
            return;
        }

        try
        {
            foreach (var record in await client.RecordsAsync(zone, hostname, "CNAME", cancellationToken))
            {
                if (tunnels.Any(id => id is not null && record.Content == Target(id)))
                {
                    await client.RemoveRecordAsync(zone, record.Id, cancellationToken);
                }
            }

            var there = await client.RecordsAsync(zone, hostname, null, cancellationToken);
            foreach (var record in setup.Replaced.Where(r => r.Name == hostname && !there.Any(t => t.Type == r.Type && t.Content == r.Content)))
            {
                await client.AddRecordAsync(zone, record with { Id = null! }, cancellationToken);
            }
        }
        catch (CloudflareException error) when (error.Fault is CloudflareFault.NotFound)
        {
            // The domain is not in the account any more, and its records went with it.
        }

        setup.Replaced = [.. setup.Replaced.Where(r => r.Name != hostname)];
    }
}
