using System.Reflection;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Security;

namespace Runova.Mail.Admin;

/// <summary>
/// The admin who asks, and what they have a say over. A route for domain admins takes one of these
/// and asks it about everything it touches.
/// </summary>
/// <param name="Domains">Their domains by id, or null for somebody who runs all of them.</param>
internal sealed record Caller(Guid Id, string Email, string Role, IReadOnlyDictionary<Guid, string>? Domains)
{
    public bool IsOwner => Role == MailRoles.Owner;

    public bool HasAll => Domains is null;

    public static async ValueTask<Caller?> BindAsync(HttpContext http, ParameterInfo parameter)
    {
        if (http.User.Identity?.IsAuthenticated != true)
        {
            return null;
        }

        var id = http.User.UserId();
        var role = http.User.FindFirstValue(ClaimTypes.Role)!;
        var db = http.RequestServices.GetRequiredService<MailDbContext>();
        var email = await db.Users.AsNoTracking().Where(u => u.Id == id).Select(u => u.Email!).SingleAsync(http.RequestAborted);
        var domains = role is MailRoles.Owner or MailRoles.Admin
            ? null
            : await db.DomainManagers.AsNoTracking()
                .Where(m => m.UserId == id)
                .Join(db.Domains, m => m.DomainId, d => d.Id, (_, d) => new { d.Id, d.Name })
                .ToDictionaryAsync(d => d.Id, d => d.Name, http.RequestAborted);
        return new Caller(id, email, role, domains);
    }

    /// <summary>Whether they run this domain.</summary>
    public bool Runs(Guid domainId) => Domains is null || Domains.ContainsKey(domainId);

    /// <summary>Whether they run the domain of an address. One that is not on this server is nobody's but an admin's.</summary>
    public bool Runs(string domainName) => Domains is null || Domains.Values.Contains(domainName, StringComparer.Ordinal);

    /// <summary>Whether they may give this role to somebody, or change somebody who has it.</summary>
    public bool IsAbove(string role) => IsOwner || Array.IndexOf(MailRoles.All, role) > Array.IndexOf(MailRoles.All, Role);
}
