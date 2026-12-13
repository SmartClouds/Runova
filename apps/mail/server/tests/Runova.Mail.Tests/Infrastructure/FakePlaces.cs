using System.Collections.Concurrent;
using System.Runtime.CompilerServices;
using Amazon.S3;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>Buckets at some provider. Each answers to one key, as a real one does.</summary>
internal sealed class FakePlaces
{
    public const string Endpoint = "https://s3.example.net/";
    public const string Secret = "place-secret-0123456789";

    public ConcurrentDictionary<string, MemoryObjectStore> Buckets { get; } = new(StringComparer.Ordinal);

    /// <summary>Every name written, in order.</summary>
    public ConcurrentQueue<string> Written { get; } = new();

    public MemoryObjectStore Bucket => Buckets.GetOrAdd("backups", _ => new MemoryObjectStore());

    /// <summary>What the setup of a place looks like on its way in.</summary>
    public static object Request(string bucket = "backups", string folder = "", string? secretKey = Secret, string endpoint = Endpoint) =>
        new { endpoint, region = "eu", bucket, folder, accessKey = "PLACEKEY", secretKey };

    public IObjectStore Open(GarageOptions options)
    {
        _ = Bucket;
        return new Door(this, options);
    }

    private sealed class Door(FakePlaces places, GarageOptions options) : IObjectStore
    {
        private MemoryObjectStore Bucket =>
            options.SecretKey != Secret ? throw Refusal("SignatureDoesNotMatch")
            : places.Buckets.TryGetValue(options.Bucket, out var bucket) ? bucket
            : throw Refusal("NoSuchBucket");

        public async Task PutAsync(string name, Stream content, long length, CancellationToken cancellationToken)
        {
            await Bucket.PutAsync(name, content, length, cancellationToken);
            places.Written.Enqueue(name);
        }

        public Task<Stream?> OpenAsync(string name, CancellationToken cancellationToken) => Bucket.OpenAsync(name, cancellationToken);

        public Task DeleteAsync(IReadOnlyCollection<string> names, CancellationToken cancellationToken) => Bucket.DeleteAsync(names, cancellationToken);

        public async IAsyncEnumerable<StoredObject> ListAsync(string prefix, [EnumeratorCancellation] CancellationToken cancellationToken)
        {
            await foreach (var item in Bucket.ListAsync(prefix, cancellationToken))
            {
                yield return item;
            }
        }

        public Task CheckAsync(CancellationToken cancellationToken) => Bucket.CheckAsync(cancellationToken);

        private static ObjectStoreUnavailableException Refusal(string code) =>
            new("The store is not available.", new AmazonS3Exception(code) { ErrorCode = code });
    }
}
