using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using Runova.Mail.Security;

namespace Runova.Mail.Api;

/// <summary>
/// Tells a person's open clients that their mailbox changed, with the revision it has now. They ask
/// the change feed what it was. Clients send nothing here.
/// </summary>
[Authorize(Policy = MailPolicies.SignedIn)]
internal sealed class MailHub : Hub
{
    public const string Path = "/hubs/mail";

    /// <summary>The one message: <c>MailChanged(revision)</c>.</summary>
    public const string Changed = "MailChanged";
}
