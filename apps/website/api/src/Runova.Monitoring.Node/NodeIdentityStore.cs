using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Google.Protobuf;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Runova.Monitoring.Contracts;
using Runova.Monitoring.Contracts.Link;

namespace Runova.Monitoring.Node;

/// <summary>Enrollment could not finish; the message says what to do.</summary>
public sealed class EnrollmentException(string message) : Exception(message);

/// <summary>Opens the monitor secrets the API sealed to this node.</summary>
public interface IMonitorSecrets
{
    /// <summary>The monitor's access key, or null when it has none. Throws when it can not be opened.</summary>
    string? Open(MonitorDefinition monitor);
}

/// <summary>
/// The node's keys and certificate (E54). Both keys are made here and never leave the machine: PEM
/// files only their owner can read, next to the SQLite file. The node key (ECDSA P-256) is the one
/// its certificate is for and signs the gateway's challenge on every link; the seal key (ECDH
/// P-256) is the one the API seals monitor secrets to. Enrolling sends a CSR and the one-time token
/// to the API over HTTPS; renewing goes over the link with the current certificate.
/// </summary>
public sealed class NodeIdentityStore(
    IDbContextFactory<NodeDb> factory, IHttpClientFactory http, IOptions<NodeOptions> options, IHostEnvironment environment) : IMonitorSecrets, IDisposable
{
    public const string EnrollmentClient = "enrollment";

    private readonly Lock _sealLock = new();
    private ECDiffieHellman? _sealKey;

    private string KeyPath => Path.Combine(options.Value.DataPath, "node.key");

    private string SealKeyPath => Path.Combine(options.Value.DataPath, "seal.key");

    /// <summary>The state once enrolled; enrolls first when there is none.</summary>
    public async Task<NodeState> EnsureEnrolledAsync(CancellationToken ct)
    {
        await using (var db = await factory.CreateDbContextAsync(ct))
        {
            if (await db.State.AsNoTracking().SingleOrDefaultAsync(ct) is { } state && File.Exists(KeyPath))
            {
                return state;
            }
        }

        return await EnrollAsync(ct);
    }

    /// <summary>
    /// The answer to a gateway's challenge: the certificate, the seal key's public half, and the
    /// node key's signature over the nonce and that seal key.
    /// </summary>
    public LinkAuth Prove(NodeState state, ReadOnlySpan<byte> nonce, Hello hello)
    {
        using var key = LoadKey();
        var sealKey = MonitorSecretSeal.PublicKey(SealKey());
        return new LinkAuth
        {
            Certificate = ByteString.CopyFrom(state.Certificate),
            SealKey = ByteString.CopyFrom(sealKey),
            Signature = ByteString.CopyFrom(LinkProof.Sign(key, nonce, sealKey)),
            Hello = hello,
        };
    }

    public string? Open(MonitorDefinition monitor) =>
        MonitorSecretSeal.Open(SealKey(), monitor.Id, monitor.SealedSecret.Span);

    public void Dispose() => _sealKey?.Dispose();

    /// <summary>A CSR for the key the node already has, for renewing.</summary>
    public byte[] RenewalRequest()
    {
        using var key = LoadKey();
        return new CertificateRequest("CN=runova-node", key, HashAlgorithmName.SHA256).CreateSigningRequest();
    }

    public async Task SaveRenewedAsync(byte[] certificate, byte[]? ca, CancellationToken ct)
    {
        using var parsed = X509CertificateLoader.LoadCertificate(certificate);
        await using var db = await factory.CreateDbContextAsync(ct);
        var state = await db.State.SingleAsync(ct);
        state.Certificate = certificate;
        state.NotAfter = parsed.NotAfter.ToUniversalTime();
        if (ca is { Length: > 0 })
        {
            state.CaCertificate = ca;
        }

        await db.SaveChangesAsync(ct);
    }

    private async Task<NodeState> EnrollAsync(CancellationToken ct)
    {
        var settings = options.Value;
        if (string.IsNullOrWhiteSpace(settings.EnrollmentToken))
        {
            throw new EnrollmentException("This node has not enrolled yet. Set NODE_ENROLLMENT_TOKEN to the token from its page on /admin/monitoring-nodes.");
        }

        if (!Uri.TryCreate(settings.ApiUrl, UriKind.Absolute, out var api)
            || (api.Scheme != Uri.UriSchemeHttps && !(settings.AllowInsecureApi && environment.IsDevelopment())))
        {
            throw new EnrollmentException("Set RUNOVA_API_URL to the website's https address, such as https://runovahq.com.");
        }

        Directory.CreateDirectory(settings.DataPath);
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var csr = new CertificateRequest("CN=runova-node", key, HashAlgorithmName.SHA256).CreateSigningRequest();

        using var client = http.CreateClient(EnrollmentClient);
        using var response = await client.PostAsJsonAsync(
            new Uri(api, "/api/v1/monitoring-node-enrollments"),
            new { token = settings.EnrollmentToken.Trim(), csr = Convert.ToBase64String(csr) },
            ct);
        if (!response.IsSuccessStatusCode)
        {
            throw new EnrollmentException(response.StatusCode switch
            {
                System.Net.HttpStatusCode.Unauthorized => "The enrollment token was refused: it was used already or ran out. Make a new one on the node's page.",
                System.Net.HttpStatusCode.ServiceUnavailable => "Online monitoring is not set up on the website yet.",
                _ => $"Enrollment failed with HTTP {(int)response.StatusCode}.",
            });
        }

        var enrolled = await response.Content.ReadFromJsonAsync<EnrollmentAnswer>(ct)
            ?? throw new EnrollmentException("The enrollment answer was empty.");
        var certificate = Convert.FromBase64String(enrolled.Certificate);
        using var parsed = X509CertificateLoader.LoadCertificate(certificate);

        WriteKey(KeyPath, key.ExportPkcs8PrivateKeyPem());
        var state = new NodeState
        {
            NodeId = enrolled.NodeId,
            Certificate = certificate,
            CaCertificate = Convert.FromBase64String(enrolled.CaCertificates[0]),
            GatewayAddress = enrolled.GatewayAddress,
            NotAfter = parsed.NotAfter.ToUniversalTime(),
        };
        await using var db = await factory.CreateDbContextAsync(ct);
        db.State.RemoveRange(db.State);
        db.State.Add(state);
        await db.SaveChangesAsync(ct);
        return state;
    }

    /// <summary>The seal key, made the first time it is needed and kept with the node key.</summary>
    private ECDiffieHellman SealKey()
    {
        lock (_sealLock)
        {
            if (_sealKey is { } loaded)
            {
                return loaded;
            }

            var key = ECDiffieHellman.Create();
            if (File.Exists(SealKeyPath))
            {
                key.ImportFromPem(File.ReadAllText(SealKeyPath));
            }
            else
            {
                key.Dispose();
                key = MonitorSecretSeal.NewKey();
                Directory.CreateDirectory(options.Value.DataPath);
                WriteKey(SealKeyPath, key.ExportPkcs8PrivateKeyPem());
            }

            _sealKey = key;
            return key;
        }
    }

    private static void WriteKey(string path, string pem)
    {
        var temporary = path + ".new";
        if (OperatingSystem.IsWindows())
        {
            File.WriteAllText(temporary, pem);
        }
        else
        {
            using var stream = new FileStream(temporary, new FileStreamOptions
            {
                Mode = FileMode.Create,
                Access = FileAccess.Write,
                UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite,
            });
            using var writer = new StreamWriter(stream);
            writer.Write(pem);
        }

        File.Move(temporary, path, overwrite: true);
    }

    private ECDsa LoadKey()
    {
        var key = ECDsa.Create();
        key.ImportFromPem(File.ReadAllText(KeyPath));
        return key;
    }

    private sealed record EnrollmentAnswer(long NodeId, string Certificate, string[] CaCertificates, string GatewayAddress, DateTimeOffset ExpiresAt);
}
