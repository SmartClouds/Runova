namespace Runova.Mail.Storage;

/// <summary>One object as the store lists it.</summary>
internal sealed record StoredObject(string Name, long Size, DateTimeOffset ModifiedAt);

/// <summary>The object store did not answer, or refused this server. Trying again later may work.</summary>
internal sealed class ObjectStoreUnavailableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>
/// Where the mail files live. It only ever sees sealed bytes (<see cref="ObjectCipher"/>) and names
/// this server made up, never an address, a subject or a file name.
/// </summary>
internal interface IObjectStore
{
    /// <summary>Writes an object of exactly <paramref name="length"/> bytes, replacing one with the same name.</summary>
    Task PutAsync(string name, Stream content, long length, CancellationToken cancellationToken);

    /// <summary>The object's bytes, or null when there is none. The caller disposes the stream.</summary>
    Task<Stream?> OpenAsync(string name, CancellationToken cancellationToken);

    /// <summary>Deletes these objects. One that is already gone is fine.</summary>
    Task DeleteAsync(IReadOnlyCollection<string> names, CancellationToken cancellationToken);

    /// <summary>Every object whose name starts with <paramref name="prefix"/>, in order.</summary>
    IAsyncEnumerable<StoredObject> ListAsync(string prefix, CancellationToken cancellationToken);

    /// <summary>Throws <see cref="ObjectStoreUnavailableException"/> when the store can not be used.</summary>
    Task CheckAsync(CancellationToken cancellationToken);
}
