using System.Formats.Tar;
using System.Globalization;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.DevHost.Fakes;

/// <summary>
/// The firewall for requests (T041) on the DevHost: a small stand-in for the Core Rule Set, so
/// installing it never downloads anything from a developer's machine, and audit log entries shaped
/// like ModSecurity's for the seed endpoint, so the app's tests see findings at once.
/// </summary>
internal static class FakeWaf
{
    public static void Add(IServiceCollection services)
    {
        var archive = Archive();
        services.AddSingleton<ICrsSource>(new FixedCrsSource(archive));
        services.AddSingleton(CrsRelease.Default with { Sha256 = Convert.ToHexStringLower(SHA256.HashData(archive)) });

        // The pretend server is Ubuntu (FakeSystemInfo), whatever the developer's machine runs.
        services.AddSingleton(provider => ActivatorUtilities.CreateInstance<WafSetup>(provider, _devOs));
    }

    private static readonly OsInfo _devOs = new("ubuntu", "24.04", "Ubuntu 24.04.1 LTS", OsFamily.Debian, Supported: true);

    /// <summary>
    /// One audit log line, as libmodsecurity 3 writes it for a request that tripped a rule and
    /// went over the blocking score: refused (403) in Block, let through in Detect only.
    /// </summary>
    public static string AuditLine(string siteId, string address, string uri, int status, bool blocked, int ruleId, string message, string data, DateTimeOffset now)
    {
        var requestId = Convert.ToHexStringLower(RandomNumberGenerator.GetBytes(16));
        var line = new JsonObject
        {
            ["transaction"] = new JsonObject
            {
                ["client_ip"] = address,
                ["time_stamp"] = now.ToString("ddd MMM d HH:mm:ss yyyy", CultureInfo.InvariantCulture),
                ["server_id"] = "0000000000000000000000000000000000000000",
                ["client_port"] = 51234,
                ["host_ip"] = "127.0.0.1",
                ["host_port"] = 443,
                ["unique_id"] = $"{siteId}-{requestId}",
                ["request"] = new JsonObject
                {
                    ["method"] = "GET",
                    ["http_version"] = 1.1,
                    ["uri"] = uri,
                    ["headers"] = new JsonObject { ["Host"] = $"{siteId}.example.com", ["User-Agent"] = "Mozilla/5.0 (X11; Linux x86_64) Firefox/133.0", ["Accept"] = "*/*" },
                },
                ["response"] = new JsonObject { ["http_code"] = status, ["headers"] = new JsonObject() },
                ["producer"] = new JsonObject
                {
                    ["modsecurity"] = "ModSecurity v3.0.14 (Linux)",
                    ["connector"] = "ModSecurity-nginx v1.0.4",
                    ["secrules_engine"] = blocked ? "Enabled" : "DetectionOnly",
                    ["components"] = new JsonArray("OWASP_CRS/4.31.0"),
                },
                ["messages"] = new JsonArray(
                    Message(message, data, ruleId),
                    Message("Inbound Anomaly Score Exceeded (Total Score: 5)", string.Empty, 949110)),
            },
        };
        if (blocked)
        {
            line["transaction"]!["is_interrupted"] = true;
        }

        return line.ToJsonString() + "\n";
    }

    private static JsonObject Message(string message, string data, int ruleId) => new()
    {
        ["message"] = message,
        ["details"] = new JsonObject
        {
            ["match"] = "Matched \"Operator `Rx' with parameter ...",
            ["reference"] = "o0,1",
            ["ruleId"] = ruleId.ToString(CultureInfo.InvariantCulture),
            ["file"] = "/etc/nginx/runova/waf/crs/rules/REQUEST-942-APPLICATION-ATTACK-SQLI.conf",
            ["lineNumber"] = "46",
            ["data"] = data,
            ["severity"] = "2",
            ["ver"] = "OWASP_CRS/4.31.0",
            ["rev"] = string.Empty,
            ["tags"] = new JsonArray("application-multi", "attack-sqli", "paranoia-level/1"),
            ["maturity"] = "0",
            ["accuracy"] = "0",
        },
    };

    /// <summary>The setup file and one rule file, shaped like the release's archive.</summary>
    private static byte[] Archive()
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Fastest, leaveOpen: true))
        using (var tar = new TarWriter(gzip, TarEntryFormat.Pax, leaveOpen: true))
        {
            Write(tar, "coreruleset-4.31.0/crs-setup.conf.example", "# The DevHost's stand-in for crs-setup.conf.\n");
            Write(tar, "coreruleset-4.31.0/rules/REQUEST-942-APPLICATION-ATTACK-SQLI.conf", "# The DevHost's stand-in for the rules.\n");
        }

        return buffer.ToArray();
    }

    private static void Write(TarWriter tar, string name, string text) =>
        tar.WriteEntry(new PaxTarEntry(TarEntryType.RegularFile, name) { DataStream = new MemoryStream(Encoding.UTF8.GetBytes(text)), ModificationTime = DateTimeOffset.UnixEpoch });

    private sealed class FixedCrsSource(byte[] archive) : ICrsSource
    {
        public Task<byte[]> DownloadAsync(CrsRelease release, CancellationToken cancellationToken) => Task.FromResult(archive);
    }
}
