using System.Globalization;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Data;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Remote;

namespace Runova.Website.Api.Remote;

/// <summary>
/// Who may see a computer (E60): its owner, and the members of each team it is shown to while the
/// owner is still in that team. Leaving a team hides the owner's computers from it at once,
/// since nothing is copied when a computer is shown.
/// </summary>
internal sealed class RemoteAudience(AppDbContext db, IHubContext<RemoteHub, IRemoteClient> hub)
{
    /// <summary>The teams the computer is shown to that the caller and the owner are both in.</summary>
    public async Task<IReadOnlyList<Team>> SharedTeamsAsync(RemoteDevice device, long callerUserId) =>
        await (from link in db.RemoteDeviceTeams
               join team in db.Teams on link.TeamId equals team.Id
               where link.RemoteDeviceId == device.Id
                   && db.TeamMembers.Any(m => m.TeamId == link.TeamId && m.UserId == callerUserId)
                   && db.TeamMembers.Any(m => m.TeamId == link.TeamId && m.UserId == device.UserId)
               orderby team.Name
               select team).AsNoTracking().ToListAsync();

    /// <summary>Tells everyone who may see the computer that it came online or went offline.</summary>
    public async Task PresenceAsync(RemoteDevice device, bool online, IReadOnlyList<string>? features = null)
    {
        var members = await TeammatesWhoSeeAsync(device);
        var users = members.Append(device.UserId).Distinct().Select(id => id.ToString(CultureInfo.InvariantCulture)).ToList();
        await hub.Clients.Users(users).PresenceChanged(new PresenceChangedDto(device.Id, device.RemoteId, online, online ? features ?? [] : []));
    }

    /// <summary>The other accounts that see the computer now, through a team it is shown to.</summary>
    public async Task<IReadOnlySet<long>> TeammatesWhoSeeAsync(RemoteDevice device) =>
        (await (from link in db.RemoteDeviceTeams
                join member in db.TeamMembers on link.TeamId equals member.TeamId
                where link.RemoteDeviceId == device.Id
                    && member.UserId != device.UserId
                    && db.TeamMembers.Any(m => m.TeamId == link.TeamId && m.UserId == device.UserId)
                select member.UserId).Distinct().ToListAsync()).ToHashSet();

    /// <summary>
    /// The computer was shown to other teams. Whoever sees it now and did not before hears where it
    /// stands, so their app lists it at once. Whoever no longer sees it hears only that it is
    /// offline, so they do not learn that it is still online, and their app takes it off its list.
    /// </summary>
    public async Task AudienceChangedAsync(RemoteDevice device, IReadOnlySet<long> before, bool online, IReadOnlyList<string> features)
    {
        var after = await TeammatesWhoSeeAsync(device);
        var gained = after.Except(before).Select(Key).ToList();
        var lost = before.Except(after).Select(Key).ToList();
        if (gained.Count > 0)
        {
            await hub.Clients.Users(gained).PresenceChanged(new PresenceChangedDto(device.Id, device.RemoteId, online, online ? features : []));
        }

        if (lost.Count > 0)
        {
            await hub.Clients.Users(lost).PresenceChanged(new PresenceChangedDto(device.Id, device.RemoteId, false, []));
        }

        static string Key(long id) => id.ToString(CultureInfo.InvariantCulture);
    }
}
