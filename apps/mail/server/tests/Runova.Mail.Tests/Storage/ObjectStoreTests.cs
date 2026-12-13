using System.Security.Cryptography;
using Runova.Mail.Storage;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Storage;

/// <summary>What the rest of the server counts on from an object store, whichever it is.</summary>
public abstract class ObjectStoreContract
{
    /// <summary>The tests share one Garage, so each works under a name of its own.</summary>
    private readonly string _prefix = $"test-{Guid.NewGuid():N}/";

    protected static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private protected abstract Task<IObjectStore> StoreAsync();

    private static async Task<byte[]?> ReadAsync(IObjectStore store, string name)
    {
        await using var stream = await store.OpenAsync(name, Cancel);
        if (stream is null)
        {
            return null;
        }

        using var copy = new MemoryStream();
        await stream.CopyToAsync(copy, Cancel);
        return copy.ToArray();
    }

    [Theory]
    [InlineData(0)]
    [InlineData(1)]
    [InlineData(5_000_000)]
    public async Task An_object_comes_back_as_it_was_put(int size)
    {
        var store = await StoreAsync();
        var content = RandomNumberGenerator.GetBytes(size);

        await store.PutAsync(_prefix + "a", new MemoryStream(content), size, Cancel);

        Assert.Equal(content, await ReadAsync(store, _prefix + "a"));
    }

    /// <summary>Mail is sealed while it is uploaded, so what arrives is a stream nobody can rewind.</summary>
    [Fact]
    public async Task A_sealed_stream_goes_up_and_opens_again()
    {
        var store = await StoreAsync();
        var cipher = new ObjectCipher(RandomNumberGenerator.GetBytes(32));
        var content = RandomNumberGenerator.GetBytes(300_000);

        await store.PutAsync(
            _prefix + "sealed", cipher.Encrypt("n", new MemoryStream(content)), ObjectCipher.EncryptedLength(content.Length), Cancel);

        await using var opened = cipher.Decrypt("n", (await store.OpenAsync(_prefix + "sealed", Cancel))!);
        using var copy = new MemoryStream();
        await opened.CopyToAsync(copy, Cancel);
        Assert.Equal(content, copy.ToArray());
    }

    [Fact]
    public async Task An_object_that_is_not_there_is_null() => Assert.Null(await ReadAsync(await StoreAsync(), _prefix + "missing"));

    [Fact]
    public async Task Putting_again_replaces()
    {
        var store = await StoreAsync();
        await store.PutAsync(_prefix + "a", new MemoryStream([1, 2, 3]), 3, Cancel);
        await store.PutAsync(_prefix + "a", new MemoryStream([4]), 1, Cancel);

        Assert.Equal([4], await ReadAsync(store, _prefix + "a"));
    }

    [Fact]
    public async Task Deleting_takes_only_what_was_named_and_does_not_mind_what_is_gone()
    {
        var store = await StoreAsync();
        await store.PutAsync(_prefix + "a", new MemoryStream([1]), 1, Cancel);
        await store.PutAsync(_prefix + "ab", new MemoryStream([2]), 1, Cancel);

        await store.DeleteAsync([_prefix + "a", _prefix + "never"], Cancel);
        await store.DeleteAsync([], Cancel);

        Assert.Null(await ReadAsync(store, _prefix + "a"));
        Assert.Equal([2], await ReadAsync(store, _prefix + "ab"));
    }

    /// <summary>S3 gives out and deletes a thousand at a time, so this is more than one page of each.</summary>
    [Fact]
    public async Task Many_objects_are_all_listed_in_order_and_all_deleted()
    {
        var store = await StoreAsync();
        var names = Enumerable.Range(0, 1_050).Select(i => $"{_prefix}many/{i:D5}").ToList();
        await Parallel.ForEachAsync(names, new ParallelOptions { MaxDegreeOfParallelism = 16, CancellationToken = Cancel }, async (name, cancel) =>
            await store.PutAsync(name, new MemoryStream([7, 7]), 2, cancel));
        await store.PutAsync(_prefix + "other", new MemoryStream([1]), 1, Cancel);

        var listed = await store.ListAsync(_prefix + "many/", Cancel).ToListAsync(Cancel);
        Assert.Equal(names, listed.Select(o => o.Name));
        Assert.All(listed, o => Assert.Equal(2, o.Size));

        await store.DeleteAsync(names, Cancel);
        Assert.Equal([_prefix + "other"], await store.ListAsync(_prefix, Cancel).Select(o => o.Name).ToListAsync(Cancel));
    }

    [Fact]
    public async Task A_store_that_works_passes_its_check() => await (await StoreAsync()).CheckAsync(Cancel);
}

public sealed class MemoryObjectStoreTests : ObjectStoreContract
{
    private readonly MemoryObjectStore _store = new();

    private protected override Task<IObjectStore> StoreAsync() => Task.FromResult<IObjectStore>(_store);
}

/// <summary>The contract on the real thing, and what only the real thing can do: be away or say no.</summary>
public sealed class GarageObjectStoreTests(GarageFixture garage) : ObjectStoreContract
{
    private protected override async Task<IObjectStore> StoreAsync() => new GarageObjectStore(await garage.OptionsAsync());

    [Fact]
    public async Task Times_are_the_stores_own()
    {
        var store = await StoreAsync();
        var name = $"time-{Guid.NewGuid():N}";
        await store.PutAsync(name, new MemoryStream([1]), 1, Cancel);

        var found = Assert.Single(await store.ListAsync(name, Cancel).ToListAsync(Cancel));

        Assert.InRange(found.ModifiedAt, DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(5));
    }

    [Fact]
    public async Task A_store_that_is_away_or_refuses_this_server_is_unavailable()
    {
        var options = await garage.OptionsAsync();
        foreach (var store in new[]
        {
            new GarageObjectStore(options with { Endpoint = new Uri("http://127.0.0.1:1") }),
            new GarageObjectStore(options with { SecretKey = new string('0', 64) }),
            new GarageObjectStore(options with { Bucket = "not-the-bucket" }),
        })
        {
            await Assert.ThrowsAsync<ObjectStoreUnavailableException>(() => store.CheckAsync(Cancel));
            await Assert.ThrowsAsync<ObjectStoreUnavailableException>(() => store.PutAsync("x", new MemoryStream([1]), 1, Cancel));
            await Assert.ThrowsAsync<ObjectStoreUnavailableException>(() => store.OpenAsync("x", Cancel));
            await Assert.ThrowsAsync<ObjectStoreUnavailableException>(() => store.DeleteAsync(["x"], Cancel));
            await Assert.ThrowsAsync<ObjectStoreUnavailableException>(async () => await store.ListAsync("x", Cancel).ToListAsync(Cancel));
        }
    }
}
