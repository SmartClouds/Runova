using System.Net;
using System.Net.Sockets;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;
using Amazon.S3;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

/// <summary>Opens a bucket somewhere else. Nothing is asked of it yet.</summary>
internal delegate IObjectStore OpenPlace(GarageOptions options);

/// <summary>
/// A bucket somewhere else, at any service that speaks S3. Without <c>SecretKey</c> the one that is
/// known stays, as long as the address and the access key do too.
/// </summary>
internal sealed record PlaceRequest(string? Endpoint, string? Region, string? Bucket, string? Folder, string? AccessKey, string? SecretKey);

/// <summary>Where a place is, checked, but not yet asked.</summary>
internal sealed record PlaceAddress(Uri Endpoint, string Region, string Bucket, string Folder, string AccessKey);

/// <summary>
/// The place backups go to. Everything sent there is sealed first, so whoever runs it can lose a
/// backup but not read one.
/// </summary>
internal sealed partial class BackupPlaces(MailDbContext db, ServerSecrets secrets, OpenPlace open)
{
    public const string SecretName = "backup.secretKey";

    /// <summary>Says which server's backups these are, so a second one does not take them for its own.</summary>
    private const string Owner = "server";

    private static readonly string[] _nearEndings = [".local", ".lan", ".internal", ".home.arpa"];

    /// <summary>What is wrong with an address, or the address.</summary>
    public static Outcome<PlaceAddress> Read(PlaceRequest? request)
    {
        if (!Uri.TryCreate(request?.Endpoint?.Trim(), UriKind.Absolute, out var endpoint)
            || endpoint.Scheme is not ("http" or "https")
            || endpoint is not { UserInfo: "", Query: "", Fragment: "", AbsolutePath: "/" })
        {
            return Problems.Invalid("endpoint", "Enter the address of the store, such as https://s3.eu-central-1.amazonaws.com.");
        }

        if (endpoint.Scheme == "http" && !IsNear(endpoint))
        {
            return Problems.Invalid("endpoint", "Use an https address. Only a store in your own network may go without.");
        }

        var region = string.IsNullOrWhiteSpace(request!.Region) ? "us-east-1" : request.Region.Trim();
        var folder = request.Folder?.Trim().Trim('/') ?? string.Empty;
        return !RegionShape().IsMatch(region) ? Problems.Invalid("region", "Enter the region's short name, such as eu-central-1 or auto.")
            : request.Bucket?.Trim() is not { } bucket || !BucketShape().IsMatch(bucket) ? Problems.Invalid("bucket", "Enter the name of the bucket.")
            : folder.Length > 0 && !FolderShape().IsMatch(folder) ? Problems.Invalid("folder", "Use letters, digits, dots, dashes and slashes for the folder.")
            : request.AccessKey?.Trim() is not { Length: > 0 and <= 200 } accessKey ? Problems.Invalid("accessKey", "Enter the access key.")
            : new PlaceAddress(endpoint, region, bucket, folder, accessKey);
    }

    /// <summary>The store's own reason in words, and which field it is about.</summary>
    public static (string Field, string Words) Explain(ObjectStoreUnavailableException error) => (error.InnerException as AmazonS3Exception)?.ErrorCode switch
    {
        "SignatureDoesNotMatch" => ("secretKey", "The secret key does not belong to this access key."),
        "InvalidAccessKeyId" => ("accessKey", "The store does not know this access key."),
        "NoSuchBucket" => ("bucket", "The store has no bucket with this name."),
        "AccessDenied" => ("accessKey", "This key may not use the bucket. It has to be allowed to list, read, write and delete."),
        { Length: > 0 } code => ("endpoint", $"The store refused with {code}."),
        _ => ("endpoint", "The store for backups does not answer."),
    };

    /// <summary>The place, or null when there is none. The caller disposes it.</summary>
    public async Task<FolderStore?> OpenAsync(CancellationToken cancellationToken) =>
        await db.BackupSetupAsync(cancellationToken) is { Endpoint: not null } setup
            && await secrets.ReadAsync(SecretName, cancellationToken) is { } secretKey
                ? new FolderStore(open(BackupMapper.ToOptions(setup, secretKey)), setup.Folder)
                : null;

    /// <summary>Opens a place without keeping it.</summary>
    public FolderStore Open(PlaceAddress address, string secretKey) => new(open(BackupMapper.ToOptions(address, secretKey)), address.Folder);

    /// <summary>Tries a place out and keeps it when it works.</summary>
    public async Task<Outcome<BackupSetup>> SetAsync(PlaceRequest request, CancellationToken cancellationToken)
    {
        var read = Read(request);
        if (read.IsRefused)
        {
            return read.Problem;
        }

        var address = read.Value;
        var setup = await db.BackupSetupAsync(cancellationToken);
        var secretKey = request.SecretKey?.Trim();
        if (string.IsNullOrEmpty(secretKey))
        {
            // Never sent to an address that did not have it already.
            secretKey = setup.AccessKey == address.AccessKey && setup.Endpoint == address.Endpoint.ToString() ? await secrets.ReadAsync(SecretName, cancellationToken) : null;
            if (secretKey is null)
            {
                return Problems.Invalid("secretKey", "Enter the secret key.");
            }
        }

        using (var place = Open(address, secretKey))
        {
            if (await TryAsync(place, setup.ServerId, cancellationToken) is { } problem)
            {
                return problem;
            }
        }

        BackupMapper.Apply(address, setup);
        (setup.LastCompleteAt, setup.LastProblem) = (null, null);
        await secrets.WriteAsync(SecretName, secretKey, cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        return setup;
    }

    /// <summary>Forgets the place. What is there stays there.</summary>
    public async Task ForgetAsync(CancellationToken cancellationToken)
    {
        var setup = await db.BackupSetupAsync(cancellationToken);
        (setup.Endpoint, setup.Region, setup.Bucket, setup.Folder, setup.AccessKey) = (null, string.Empty, string.Empty, string.Empty, string.Empty);
        (setup.LastCompleteAt, setup.LastProblem) = (null, null);
        await db.SaveChangesAsync(cancellationToken);
        await db.BackupLeftovers.ExecuteDeleteAsync(cancellationToken);
        await secrets.ForgetAsync(SecretName, cancellationToken);
    }

    /// <summary>Does all that a backup does there, with one small file.</summary>
    private static async Task<ProblemHttpResult?> TryAsync(FolderStore place, Guid serverId, CancellationToken cancellationToken)
    {
        try
        {
            await place.CheckAsync(cancellationToken);
            if (await ReadAsync(place, Owner, cancellationToken) is { } other && other != serverId.ToString())
            {
                return Problems.Of(Problems.Conflict, "Another mail server keeps its backups here. Choose another folder.");
            }

            var (name, words) = ($"check-{Guid.NewGuid():N}", "Runova Mail can write here.");
            await WriteAsync(place, name, words, cancellationToken);
            var answer = await ReadAsync(place, name, cancellationToken);
            await place.DeleteAsync([name], cancellationToken);
            if (answer != words)
            {
                return Problems.Invalid("bucket", "What is written to this bucket does not come back the same.");
            }

            await WriteAsync(place, Owner, serverId.ToString(), cancellationToken);
            return null;
        }
        catch (ObjectStoreUnavailableException error)
        {
            var (field, words) = Explain(error);
            return Problems.Invalid(field, words);
        }
    }

    private static Task WriteAsync(FolderStore place, string name, string text, CancellationToken cancellationToken)
    {
        var content = Encoding.UTF8.GetBytes(text);
        return place.PutAsync(name, new MemoryStream(content), content.Length, cancellationToken);
    }

    private static async Task<string?> ReadAsync(FolderStore place, string name, CancellationToken cancellationToken)
    {
        await using var content = await place.OpenAsync(name, cancellationToken);
        if (content is null)
        {
            return null;
        }

        var buffer = new byte[200];
        return Encoding.UTF8.GetString(buffer, 0, await content.ReadAtLeastAsync(buffer, buffer.Length, throwOnEndOfStream: false, cancellationToken));
    }

    /// <summary>In the same house, where a store seldom has a certificate. What goes there is sealed anyway.</summary>
    private static bool IsNear(Uri address)
    {
        if (!IPAddress.TryParse(address.DnsSafeHost, out var ip))
        {
            return !address.Host.Contains('.', StringComparison.Ordinal)
                || _nearEndings.Any(ending => address.Host.EndsWith(ending, StringComparison.OrdinalIgnoreCase));
        }

        if (IPAddress.IsLoopback(ip) || ip.IsIPv6UniqueLocal || ip.IsIPv6LinkLocal)
        {
            return true;
        }

        return ip.AddressFamily == AddressFamily.InterNetwork && ip.GetAddressBytes() is [10, ..] or [172, >= 16 and <= 31, ..] or [192, 168, ..] or [100, >= 64 and <= 127, ..];
    }

    [GeneratedRegex(@"^[A-Za-z0-9-]{1,40}\z", RegexOptions.CultureInvariant)]
    private static partial Regex RegionShape();

    [GeneratedRegex(@"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\z", RegexOptions.CultureInvariant)]
    private static partial Regex BucketShape();

    [GeneratedRegex(@"^(?=.{1,200}\z)[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\z", RegexOptions.CultureInvariant)]
    private static partial Regex FolderShape();
}

/// <summary>One folder of a store, which looks like a whole one.</summary>
internal sealed class FolderStore(IObjectStore store, string folder) : IObjectStore, IDisposable
{
    private readonly string _before = folder.Length == 0 ? string.Empty : folder + "/";

    public Task PutAsync(string name, Stream content, long length, CancellationToken cancellationToken) =>
        store.PutAsync(_before + name, content, length, cancellationToken);

    public Task<Stream?> OpenAsync(string name, CancellationToken cancellationToken) => store.OpenAsync(_before + name, cancellationToken);

    public Task DeleteAsync(IReadOnlyCollection<string> names, CancellationToken cancellationToken) =>
        store.DeleteAsync([.. names.Select(name => _before + name)], cancellationToken);

    public async IAsyncEnumerable<StoredObject> ListAsync(string prefix, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        await foreach (var item in store.ListAsync(_before + prefix, cancellationToken))
        {
            yield return item with { Name = item.Name[_before.Length..] };
        }
    }

    public Task CheckAsync(CancellationToken cancellationToken) => store.CheckAsync(cancellationToken);

    public void Dispose() => (store as IDisposable)?.Dispose();
}
