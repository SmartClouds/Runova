using System.Net;
using System.Runtime.CompilerServices;
using Amazon.Runtime;
using Amazon.S3;
using Amazon.S3.Model;
using Amazon.S3.Transfer;

namespace Runova.Mail.Storage;

/// <summary>Where Garage is and the key it was started with. The installer writes both.</summary>
internal sealed record GarageOptions
{
    public const string Section = "Mail:Garage";

    public required Uri Endpoint { get; init; }

    public required string AccessKey { get; init; }

    public required string SecretKey { get; init; }

    public string Bucket { get; init; } = "runova-mail";

    public string Region { get; init; } = "garage";

    /// <summary>For one request. A delivery that fails is tried again by the sender, so a long wait there helps nobody.</summary>
    public TimeSpan Timeout { get; init; } = TimeSpan.FromSeconds(60);
}

/// <summary>
/// The object store on Garage, over the part of S3 it implements. Garage runs next to the server on a
/// network of their own, so this is plain HTTP, and what goes over it is sealed already.
/// </summary>
internal sealed class GarageObjectStore : IObjectStore, IDisposable
{
    /// <summary>The most names one delete request may carry.</summary>
    private const int DeleteBatch = 1000;

    /// <summary>From here on an object goes up in parts. S3 takes no more than 5 GB at once, and a part that fails is all that is sent again.</summary>
    private const long InPartsFrom = 64 * 1024 * 1024;

    private readonly AmazonS3Client _client;
    private readonly string _bucket;

    public GarageObjectStore(GarageOptions options)
    {
        _bucket = options.Bucket;
        _client = new AmazonS3Client(
            new BasicAWSCredentials(options.AccessKey, options.SecretKey),
            new AmazonS3Config
            {
                ServiceURL = options.Endpoint.ToString(),
                AuthenticationRegion = options.Region,
                ForcePathStyle = true,
                // The newer checksums are Amazon's own. Every chunk has an authentication tag anyway.
                RequestChecksumCalculation = RequestChecksumCalculation.WHEN_REQUIRED,
                ResponseChecksumValidation = ResponseChecksumValidation.WHEN_REQUIRED,
                MaxErrorRetry = 2,
                Timeout = options.Timeout,
            });
    }

    public void Dispose() => _client.Dispose();

    public Task PutAsync(string name, Stream content, long length, CancellationToken cancellationToken) => CallAsync(async () =>
    {
        if (length >= InPartsFrom && content.CanSeek)
        {
            using var transfer = new TransferUtility(_client);
            await transfer.UploadAsync(
                new TransferUtilityUploadRequest { BucketName = _bucket, Key = name, InputStream = content, AutoCloseStream = true, ContentType = "application/octet-stream" },
                cancellationToken);
            return true;
        }

        var request = new PutObjectRequest
        {
            BucketName = _bucket,
            Key = name,
            InputStream = content,
            AutoCloseStream = true,
            AutoResetStreamPosition = false,
            ContentType = "application/octet-stream",
        };
        request.Headers.ContentLength = length;
        await _client.PutObjectAsync(request, cancellationToken);
        return true;
    });

    public Task<Stream?> OpenAsync(string name, CancellationToken cancellationToken) => CallAsync<Stream?>(async () =>
    {
        try
        {
            return (await _client.GetObjectAsync(_bucket, name, cancellationToken)).ResponseStream;
        }
        // A missing bucket is also a 404, but that is a broken store and not a missing object.
        catch (AmazonS3Exception error) when (error.ErrorCode == "NoSuchKey")
        {
            return null;
        }
    });

    public async Task DeleteAsync(IReadOnlyCollection<string> names, CancellationToken cancellationToken)
    {
        foreach (var batch in names.Chunk(DeleteBatch))
        {
            await CallAsync(() => _client.DeleteObjectsAsync(
                new DeleteObjectsRequest { BucketName = _bucket, Quiet = true, Objects = [.. batch.Select(name => new KeyVersion { Key = name })] },
                cancellationToken));
        }
    }

    public async IAsyncEnumerable<StoredObject> ListAsync(string prefix, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        string? next = null;
        do
        {
            var from = next;
            var page = await CallAsync(() => _client.ListObjectsV2Async(
                new ListObjectsV2Request { BucketName = _bucket, Prefix = prefix, ContinuationToken = from }, cancellationToken));
            foreach (var item in page.S3Objects ?? [])
            {
                yield return new StoredObject(item.Key, item.Size ?? 0, item.LastModified ?? DateTime.UnixEpoch);
            }

            next = page.IsTruncated == true ? page.NextContinuationToken : null;
        }
        while (next is not null);
    }

    public Task CheckAsync(CancellationToken cancellationToken) => CallAsync(() =>
        _client.ListObjectsV2Async(new ListObjectsV2Request { BucketName = _bucket, MaxKeys = 1 }, cancellationToken));

    private static async Task<T> CallAsync<T>(Func<Task<T>> call)
    {
        try
        {
            return await call();
        }
        catch (Exception error) when (error is AmazonServiceException or AmazonClientException or HttpRequestException or WebException or IOException)
        {
            throw new ObjectStoreUnavailableException("The mail file store is not available.", error);
        }
    }
}
