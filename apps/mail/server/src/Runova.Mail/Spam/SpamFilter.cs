using System.Text.RegularExpressions;
using Runova.Mail.Messages;

namespace Runova.Mail.Spam;

/// <summary>Whether a person put the sender, or the sender's domain, on one of their lists.</summary>
internal enum SenderList
{
    None,
    Allowed,
    Blocked,
}

/// <summary>Why a message counts as spam. The clients have words for each.</summary>
internal static class SpamReasons
{
    public const string ForgedSender = "forgedSender";
    public const string FailedChecks = "failedChecks";
    public const string Blocked = "blocked";
    public const string MisleadingName = "misleadingName";
    public const string MisleadingLink = "misleadingLink";
    public const string DangerousFile = "dangerousFile";
    public const string NoSender = "noSender";
    public const string Words = "words";
}

internal sealed record SpamVerdict(bool IsSpam, double Score, IReadOnlyList<string> Reasons);

/// <summary>
/// Judges a message by points: failed sender checks, a few signs in the message, and the words this
/// person marked before. One sign alone never makes spam, so a forwarder that breaks SPF or a
/// clumsy newsletter still arrives.
/// </summary>
internal static partial class SpamFilter
{
    public const double Threshold = 5;

    /// <summary>How many messages of each kind a person has to mark before their words count.</summary>
    public const int MinTrained = 10;

    private const int WordsUsed = 15;
    private const double SureWords = 4;
    private const double WordPoints = 5;

    private static readonly HashSet<string> _runs = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe", ".com", ".scr", ".pif", ".bat", ".cmd", ".msi", ".js", ".jse", ".vbs", ".vbe", ".wsf", ".wsh", ".hta", ".ps1", ".lnk",
        ".cpl", ".jar", ".reg", ".iso", ".img", ".vhd", ".vhdx", ".appx", ".msix", ".chm", ".scf", ".url", ".docm", ".xlsm", ".pptm",
        ".dmg", ".pkg", ".apk",
    };

    public static SpamVerdict Judge(ReadMessage message, WordCounts words, SenderList list)
    {
        // The domain's owner asked for this one to be thrown away. An allow list would only prove
        // that the forger picked a name the person trusts.
        if (message.Checks is { Dmarc: "fail", DmarcPolicy: "reject" })
        {
            return new SpamVerdict(true, 100, [SpamReasons.ForgedSender]);
        }

        if (list is SenderList.Blocked)
        {
            return new SpamVerdict(true, 100, [SpamReasons.Blocked]);
        }

        if (list is SenderList.Allowed && message.Checks.Dmarc != "fail")
        {
            return new SpamVerdict(false, 0, []);
        }

        var score = 0d;
        var reasons = new List<string>();
        void Add(double points, string reason)
        {
            if (points != 0)
            {
                score += points;
                reasons.Add(reason);
            }
        }

        Add(CheckPoints(message.Checks), SpamReasons.FailedChecks);
        Add(message.From.Address.Length == 0 ? 3 : 0, SpamReasons.NoSender);
        Add(ClaimsAnotherAddress(message.From) ? 3 : 0, SpamReasons.MisleadingName);
        Add(HasMisleadingLink(message.Html) ? 3 : 0, SpamReasons.MisleadingLink);
        Add(message.Attachments.Any(file => _runs.Contains(Path.GetExtension(file.FileName))) ? 3 : 0, SpamReasons.DangerousFile);
        Add(PointsOfWords(message, words), SpamReasons.Words);
        return new SpamVerdict(score >= Threshold, score, reasons);
    }

    private static double CheckPoints(SenderChecks checks)
    {
        // DMARC passes when either of the others does for the sender's own domain, so the one that
        // failed was a forwarder's doing.
        if (checks.Dmarc == "pass")
        {
            return 0;
        }

        var spf = checks.Spf switch { "fail" => 2, "softfail" => 1, _ => 0 };
        var dkim = checks.Dkim == "fail" ? 2 : 0;
        var dmarc = checks.Dmarc != "fail" ? 0 : checks.DmarcPolicy == "quarantine" ? 3 : 1;
        return spf + dkim + dmarc;
    }

    /// <summary>"support@bank.example" as the name of x@evil.example.</summary>
    private static bool ClaimsAnotherAddress(Person from) =>
        from.Name is { } name
        && AddressInside().Match(name) is { Success: true } match
        && !IsSameSite(match.Groups["domain"].Value, from.Address[(from.Address.LastIndexOf('@') + 1)..]);

    /// <summary>A link whose text is an address, and leads somewhere else.</summary>
    private static bool HasMisleadingLink(string? html)
    {
        if (string.IsNullOrEmpty(html))
        {
            return false;
        }

        try
        {
            using var document = BoundedHtml.Parse(html);
            return document.QuerySelectorAll("a[href]").Any(link =>
                Uri.TryCreate(link.GetAttribute("href"), UriKind.Absolute, out var target)
                && target.Scheme is "http" or "https"
                && TextThatIsAnAddress().Match(link.TextContent.Trim()) is { Success: true } shown
                && !IsSameSite(shown.Groups["host"].Value, target.Host));
        }
        catch (HtmlTooComplexException)
        {
            return false;
        }
    }

    /// <summary>By the last two labels. Too kind to hosts under co.uk and the like, which costs a point, not mail.</summary>
    private static bool IsSameSite(string one, string other)
    {
        static string Site(string host) => string.Join('.', host.TrimEnd('.').Split('.').TakeLast(2));
        return string.Equals(Site(one), Site(other), StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Naive Bayes over the words that say the most, with every word pulled towards "no idea" until it
    /// was seen a few times.
    /// </summary>
    private static double PointsOfWords(ReadMessage message, WordCounts counts)
    {
        if (counts.Spam < MinTrained || counts.Ham < MinTrained)
        {
            return 0;
        }

        var odds = SpamWords.Of(message)
            .Select(word => counts.Words.GetValueOrDefault(word))
            .Where(seen => seen.Spam + seen.Ham > 0)
            .Select(seen =>
            {
                var spam = (double)seen.Spam / counts.Spam;
                var ham = (double)seen.Ham / counts.Ham;
                var times = seen.Spam + seen.Ham;
                var chance = (0.5 + (times * (spam / (spam + ham)))) / (1 + times);
                return Math.Log(chance / (1 - chance));
            })
            .OrderByDescending(Math.Abs)
            .Take(WordsUsed)
            .Sum();
        return odds >= SureWords ? WordPoints : odds <= -SureWords ? -WordPoints : 0;
    }

    [GeneratedRegex(@"[^\s@<>""']+@(?<domain>[a-z0-9-]+(\.[a-z0-9-]+)+)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AddressInside();

    [GeneratedRegex(@"^(https?://)?(?<host>([a-z0-9-]{1,63}\.){1,10}[a-z]{2,24})(:\d+)?([/?#]\S*)?$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex TextThatIsAnAddress();
}
