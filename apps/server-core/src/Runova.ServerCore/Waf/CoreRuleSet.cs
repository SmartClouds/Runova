using System.Formats.Tar;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace Runova.ServerCore.Waf;

/// <summary>A release of the OWASP Core Rule Set, pinned by the sha256 of its archive (D026).</summary>
internal sealed record CrsRelease(string Version, string Url, string Sha256)
{
    public static CrsRelease Default { get; } = new(
        "4.31.0",
        "https://github.com/coreruleset/coreruleset/archive/refs/tags/v4.31.0.tar.gz",
        "ee97340420db67e0c090240dd1ece46a1e0636e959c0d4747491c971538da886");
}

/// <summary>The ModSecurity-nginx connector the module is built from, pinned like the rule set.</summary>
internal static class ModSecurityConnector
{
    public const string Version = "1.0.4";

    public const string Sha256 = "6bdc7570911be884c1e43aaf85046137f9fde0cfa0dd4a55b853c81c45a13313";
}

/// <summary>Where the rule set's archive comes from (GitHub, or a fixture in tests).</summary>
internal interface ICrsSource
{
    Task<byte[]> DownloadAsync(CrsRelease release, CancellationToken cancellationToken);
}

internal sealed class HttpCrsSource : ICrsSource
{
    private const int MaxBytes = 16 * 1024 * 1024;

    public async Task<byte[]> DownloadAsync(CrsRelease release, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(release);

        // GitHub answers the tag's archive with a redirect to codeload; the pin is what is trusted.
        using var http = new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = true, MaxAutomaticRedirections = 5, ConnectTimeout = TimeSpan.FromSeconds(15) })
        {
            Timeout = TimeSpan.FromMinutes(5),
            MaxResponseContentBufferSize = MaxBytes,
        };
        using var response = await http.GetAsync(new Uri(release.Url), cancellationToken);
        response.EnsureSuccessStatusCode();
        if (response.RequestMessage?.RequestUri?.Scheme != Uri.UriSchemeHttps)
        {
            throw new HttpRequestException("The rule set's download was sent somewhere other than https.");
        }

        return await response.Content.ReadAsByteArrayAsync(cancellationToken);
    }
}

/// <summary>
/// The files the core takes from the rule set's archive: <c>crs-setup.conf.example</c> (installed
/// as <c>crs-setup.conf</c>) and the <c>.conf</c> and <c>.data</c> files directly under
/// <c>rules/</c>. Anything else (tests, documentation, links, nested or odd names) is left out, so
/// nothing in the archive can land outside the rule set's folder.
/// </summary>
internal static partial class CrsArchive
{
    public const int MaxFiles = 500;

    public const long MaxFileBytes = 4 * 1024 * 1024;

    /// <summary>The archive's sha256, lowercase hex.</summary>
    public static string Hash(byte[] archive) => Convert.ToHexStringLower(SHA256.HashData(archive));

    /// <summary>Path under the rule set's folder and content, for every file taken.</summary>
    /// <exception cref="InvalidDataException">The archive does not read, is too big, or has no rules.</exception>
    public static IReadOnlyList<(string Path, byte[] Content)> Read(byte[] archive)
    {
        ArgumentNullException.ThrowIfNull(archive);
        var files = new List<(string Path, byte[] Content)>();
        using var gzip = new GZipStream(new MemoryStream(archive), CompressionMode.Decompress);
        using var tar = new TarReader(gzip);
        while (tar.GetNextEntry() is { } entry)
        {
            if (entry.EntryType is not (TarEntryType.RegularFile or TarEntryType.V7RegularFile) || entry.DataStream is null)
            {
                continue;
            }

            var target = Target(entry.Name);
            if (target is null)
            {
                continue;
            }

            if (entry.Length > MaxFileBytes || files.Count >= MaxFiles)
            {
                throw new InvalidDataException("The rule set's archive holds more than the core takes in.");
            }

            using var content = new MemoryStream();
            entry.DataStream.CopyTo(content);
            files.Add((target, content.ToArray()));
        }

        return files.Any(file => file.Path.StartsWith("rules/", StringComparison.Ordinal)) && files.Any(file => file.Path == "crs-setup.conf")
            ? files
            : throw new InvalidDataException("The rule set's archive has no rules or no crs-setup.conf.example.");
    }

    private static string? Target(string name)
    {
        var parts = name.Split('/');
        return parts switch
        {
            [_, "crs-setup.conf.example"] => "crs-setup.conf",
            [_, "rules", var file] when RuleFile().IsMatch(file) => "rules/" + file,
            _ => null,
        };
    }

    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(conf|data)$", RegexOptions.CultureInvariant)]
    private static partial Regex RuleFile();
}
