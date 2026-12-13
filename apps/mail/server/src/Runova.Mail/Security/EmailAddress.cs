using System.Text.RegularExpressions;

namespace Runova.Mail.Security;

/// <summary>
/// An address this server handles: a local part of the plain characters people use, at a domain in
/// ASCII (punycode) labels. Compared and stored in lower case, since no one expects Sam@ and sam@ to
/// be two people.
/// </summary>
internal sealed partial record EmailAddress(string LocalPart, string Domain)
{
    public const int MaxLength = 254;

    public override string ToString() => $"{LocalPart}@{Domain}";

    /// <summary>Null when it is not an address this server would accept.</summary>
    public static EmailAddress? Parse(string? text)
    {
        var trimmed = text?.Trim();
        if (trimmed is not { Length: >= 3 and <= MaxLength })
        {
            return null;
        }

        var at = trimmed.LastIndexOf('@');
        if (at is < 1 or > 64)
        {
            return null;
        }

        var local = trimmed[..at].ToLowerInvariant();
        return LocalPartShape().IsMatch(local) && NormalizeDomain(trimmed[(at + 1)..]) is { } domain
            ? new EmailAddress(local, domain)
            : null;
    }

    /// <summary>A domain in lower case, or null when it is not one.</summary>
    public static string? NormalizeDomain(string? text)
    {
        var domain = text?.Trim().TrimEnd('.').ToLowerInvariant();
        return domain is { Length: > 0 and <= 253 } && DomainShape().IsMatch(domain) ? domain : null;
    }

    [GeneratedRegex(@"^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*\z", RegexOptions.CultureInvariant)]
    private static partial Regex LocalPartShape();

    [GeneratedRegex(@"^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?\z", RegexOptions.CultureInvariant)]
    private static partial Regex DomainShape();
}
