using Microsoft.EntityFrameworkCore;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Waf;

/// <summary>
/// What the firewall for requests would have refused on a site (T041), read from the site's
/// Firewall attacks of the last <see cref="Range"/>: the requests each one kept that Detect only let
/// through, grouped by rule and path (without the query), busiest first. An attack keeps its newest
/// <see cref="AttackMonitor.KeptRequests"/> requests, so the counts are of those.
/// </summary>
internal sealed class WafFindingsReader(IDbContextFactory<CoreDbContext> contexts, TimeProvider time)
{
    public const int MaxGroups = 100;

    public static readonly TimeSpan Range = TimeSpan.FromDays(7);

    public async Task<WafFindings> GetAsync(string siteId, CancellationToken cancellationToken)
    {
        var since = (time.GetUtcNow() - Range).ToUnixTimeMilliseconds();
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        var rows = await db.AttackEvents.AsNoTracking()
            .Where(e => e.SiteId == siteId && e.Kind == AttackKind.Firewall && e.LastSeenAt >= since)
            .Select(e => new { e.Address, e.Blocked, e.Requests })
            .ToListAsync(cancellationToken);
        var addresses = rows.Select(row => row.Address).Distinct().ToList();

        // An address that did something else that looked like an attack, anywhere, is no ordinary visitor.
        var suspicious = (await db.AttackEvents.AsNoTracking()
                .Where(e => e.Kind != AttackKind.Firewall && e.LastSeenAt >= since && addresses.Contains(e.Address))
                .Select(e => e.Address)
                .Distinct()
                .ToListAsync(cancellationToken))
            .ToHashSet(StringComparer.Ordinal);

        var detections = 0;
        var normal = 0;
        var refused = 0;
        var groups = new Dictionary<(int Rule, string Path), Group>();
        foreach (var row in rows)
        {
            var ordinaryAddress = !row.Blocked && !suspicious.Contains(row.Address);
            foreach (var request in TrafficMapper.ReadRequests(row.Requests))
            {
                if (request.Blocked == true)
                {
                    refused++;
                    continue;
                }

                detections++;
                var rules = request.Rules ?? [];
                var ordinary = ordinaryAddress && request.Status is >= 200 and < 400 && rules.Length == 1;
                if (ordinary)
                {
                    normal++;
                }

                var path = Bare(request.Path);
                foreach (var rule in rules)
                {
                    if (!groups.TryGetValue((rule.RuleId, path), out var group))
                    {
                        group = new Group(rule.RuleId, path);
                        groups[(rule.RuleId, path)] = group;
                    }

                    group.Add(row.Address, request, rule, ordinary);
                }
            }
        }

        return new WafFindings(
            siteId,
            since,
            [.. groups.Values
                .OrderByDescending(g => g.Requests)
                .ThenByDescending(g => g.LastSeen)
                .ThenBy(g => g.RuleId)
                .ThenBy(g => g.Path, StringComparer.Ordinal)
                .Take(MaxGroups)
                .Select(g => new WafFindingGroup(g.RuleId, g.Message, g.Path, g.Requests, g.Addresses.Count, g.Normal, g.LastSeen, g.Example))],
            detections,
            normal,
            refused);
    }

    private static string Bare(string path)
    {
        var end = path.IndexOfAny(['?', '#']);
        return end < 0 ? path : path[..end];
    }

    private sealed class Group(int ruleId, string path)
    {
        public int RuleId { get; } = ruleId;

        public string Path { get; } = path;

        public string Message { get; private set; } = string.Empty;

        public string? Example { get; private set; }

        public int Requests { get; private set; }

        public int Normal { get; private set; }

        public long LastSeen { get; private set; } = long.MinValue;

        public HashSet<string> Addresses { get; } = new(StringComparer.Ordinal);

        public void Add(string address, AttackRequestInfo request, AttackRuleInfo rule, bool ordinary)
        {
            Requests++;
            Addresses.Add(address);
            if (ordinary)
            {
                Normal++;
            }

            if (request.AtUnixMs > LastSeen)
            {
                LastSeen = request.AtUnixMs;
                Message = rule.Message;
                Example = rule.Data;
            }
        }
    }
}
