using Tapper;

namespace Runova.ServerCore.Contracts;

/// <summary>
/// The firewall for requests on this server (T041). Installed: nginx loads the ModSecurity module
/// and the Core Rule Set is in place. Possible: nginx is managed by the core, so it can be
/// installed. RuleSet is the CRS version installed, null when it is not.
/// </summary>
[TranspilationSource]
public sealed record WafStatus(bool Installed, bool Possible, string? RuleSet = null, string? Problem = null);

/// <summary>
/// Requests the firewall would have refused on a site (T041), from its recent Firewall attacks:
/// the requests Detect only let through, grouped by rule and path. Detections and Refused count
/// those requests; NormalLooking counts the ones that look like an ordinary visitor's (the app
/// answered 2xx or 3xx, one rule matched, and the address did nothing else that looked like an
/// attack and is not blocked). Switching to Block warns about those first.
/// </summary>
[TranspilationSource]
public sealed record WafFindings(string SiteId, long SinceUnixMs, WafFindingGroup[] Groups, int Detections, int NormalLooking, int Refused);

/// <summary>
/// One rule on one path (without its query) among a site's detections. Example is what the rule
/// matched in the newest of them, the visitor's text, cut short.
/// </summary>
[TranspilationSource]
public sealed record WafFindingGroup(int RuleId, string Message, string Path, int Requests, int Addresses, int NormalLooking, long LastSeenAtUnixMs, string? Example = null);
