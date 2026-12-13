using System.Security.Cryptography;
using System.Text;
using DotNet.Testcontainers.Builders;
using DotNet.Testcontainers.Containers;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Infrastructure;

[assembly: AssemblyFixture(typeof(GarageFixture))]

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>
/// One real Garage for the whole run, set up exactly as the installer sets it up: the image, the
/// single-node flags and the configuration file. Started by the first test that asks for it.
/// </summary>
public sealed class GarageFixture : IAsyncDisposable
{
    public const string Image = "dxflrs/garage:v2.6.0";

    private const string Configuration = """
        metadata_dir = "/var/lib/garage/meta"
        data_dir = "/var/lib/garage/data"
        db_engine = "sqlite"
        replication_factor = 1
        metadata_auto_snapshot_interval = "6h"
        rpc_bind_addr = "[::]:3901"

        [s3_api]
        s3_region = "garage"
        api_bind_addr = "[::]:3900"
        """;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly string _accessKey = "GK" + RandomNumberGenerator.GetHexString(24, lowercase: true);
    private readonly string _secretKey = RandomNumberGenerator.GetHexString(64, lowercase: true);
    private IContainer? _container;

    internal async Task<GarageOptions> OptionsAsync()
    {
        await _gate.WaitAsync(TestContext.Current.CancellationToken);
        try
        {
            if (_container is null)
            {
                var container = new ContainerBuilder(Image)
                    .WithResourceMapping(Encoding.UTF8.GetBytes(Configuration), FilePath.Of("/etc/garage.toml"))
                    .WithEnvironment("GARAGE_RPC_SECRET", RandomNumberGenerator.GetHexString(64, lowercase: true))
                    .WithEnvironment("GARAGE_DEFAULT_ACCESS_KEY", _accessKey)
                    .WithEnvironment("GARAGE_DEFAULT_SECRET_KEY", _secretKey)
                    .WithEnvironment("GARAGE_DEFAULT_BUCKET", "runova-mail")
                    .WithCommand("/garage", "server", "--single-node", "--default-bucket")
                    .WithPortBinding(3900, assignRandomHostPort: true)
                    .WithWaitStrategy(Wait.ForUnixContainer().UntilMessageIsLogged("S3 API server listening"))
                    .Build();
                await container.StartAsync(TestContext.Current.CancellationToken);
                _container = container;
            }
        }
        finally
        {
            _gate.Release();
        }

        return new GarageOptions
        {
            Endpoint = new Uri($"http://{_container.Hostname}:{_container.GetMappedPublicPort(3900)}"),
            AccessKey = _accessKey,
            SecretKey = _secretKey,
        };
    }

    public async ValueTask DisposeAsync()
    {
        if (_container is not null)
        {
            await _container.DisposeAsync();
        }

        _gate.Dispose();
    }
}
