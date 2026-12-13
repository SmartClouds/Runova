using System.Runtime.CompilerServices;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Data;
using Runova.Mail.Storage;

namespace Runova.Mail.Backups;

/// <summary>
/// Compares the mail files a database names with those a store has. Both come in the same order, so
/// the two are walked side by side and neither is ever in memory as a whole.
/// </summary>
internal static class MailFileNames
{
    public const string Prefix = "mail/";

    private const int PageSize = 1000;

    public static async Task<int> CountAsync(MailDbContext db, CancellationToken cancellationToken) =>
        await db.Messages.CountAsync(m => m.RawObject != string.Empty, cancellationToken)
        + await db.Messages.CountAsync(m => m.BodyObject != string.Empty, cancellationToken)
        + (await OfDraftsAsync(db, cancellationToken)).Count;

    /// <summary>The files the database names and the store does not have.</summary>
    /// <param name="there">Hears of every file that is in both.</param>
    /// <param name="onlyThere">Hears of every file of the store that the database does not name.</param>
    public static async IAsyncEnumerable<string> MissingAsync(
        MailDbContext db, IObjectStore store, Action<string>? there, Action<string>? onlyThere, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        await using var stored = store.ListAsync(Prefix, cancellationToken).GetAsyncEnumerator(cancellationToken);
        var more = await stored.MoveNextAsync();
        await foreach (var name in AllAsync(db, cancellationToken))
        {
            while (more && string.CompareOrdinal(stored.Current.Name, name) < 0)
            {
                onlyThere?.Invoke(stored.Current.Name);
                more = await stored.MoveNextAsync();
            }

            if (more && stored.Current.Name == name)
            {
                there?.Invoke(name);
                more = await stored.MoveNextAsync();
            }
            else
            {
                yield return name;
            }
        }

        while (more)
        {
            onlyThere?.Invoke(stored.Current.Name);
            more = await stored.MoveNextAsync();
        }
    }

    /// <summary>Sealed as it is. Neither the server nor the place opens it on the way.</summary>
    /// <returns>False when the file is not there.</returns>
    public static async Task<bool> CopyAsync(string name, IObjectStore from, IObjectStore to, CancellationToken cancellationToken)
    {
        await using var content = await from.OpenAsync(name, cancellationToken);
        if (content is null)
        {
            return false;
        }

        var whole = new MemoryStream();
        await content.CopyToAsync(whole, cancellationToken);
        whole.Position = 0;
        await to.PutAsync(name, whole, whole.Length, cancellationToken);
        return true;
    }

    private static async IAsyncEnumerable<string> AllAsync(MailDbContext db, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var drafts = new Queue<string>((await OfDraftsAsync(db, cancellationToken)).Order(StringComparer.Ordinal));
        await foreach (var name in OfMessagesAsync(db, cancellationToken))
        {
            while (drafts.TryPeek(out var draft) && string.CompareOrdinal(draft, name) < 0)
            {
                yield return drafts.Dequeue();
            }

            yield return name;
        }

        while (drafts.TryDequeue(out var rest))
        {
            yield return rest;
        }
    }

    /// <summary>In order, a page at a time. Each side brings a page of its own, so both can use their index.</summary>
    private static async IAsyncEnumerable<string> OfMessagesAsync(MailDbContext db, [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var last = string.Empty;
        while (true)
        {
            var from = last;
            var page = await db.Messages.Where(m => string.Compare(m.RawObject, from) > 0).OrderBy(m => m.RawObject).Select(m => m.RawObject).Take(PageSize)
                .Union(db.Messages.Where(m => string.Compare(m.BodyObject, from) > 0).OrderBy(m => m.BodyObject).Select(m => m.BodyObject).Take(PageSize))
                .OrderBy(name => name).Take(PageSize).ToListAsync(cancellationToken);
            foreach (var name in page)
            {
                yield return name;
            }

            if (page.Count < PageSize)
            {
                yield break;
            }

            last = page[^1];
        }
    }

    /// <summary>There are few of them, and their files are in one column.</summary>
    private static async Task<HashSet<string>> OfDraftsAsync(MailDbContext db, CancellationToken cancellationToken) =>
        [.. (await db.Drafts.AsNoTracking().Select(d => d.Files).ToListAsync(cancellationToken)).SelectMany(files => files).Select(file => file.Object)];
}
