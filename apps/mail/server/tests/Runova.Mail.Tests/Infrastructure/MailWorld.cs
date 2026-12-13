using System.Text;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Data;
using Runova.Mail.Delivery;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Infrastructure;

/// <summary>A server with a domain and people on it, and a way to send them mail.</summary>
internal sealed class MailWorld(MailFactory? factory = null) : IAsyncDisposable
{
    public MailFactory Factory { get; } = factory ?? new MailFactory();

    public MemoryObjectStore Store => (MemoryObjectStore)Factory.Services.GetRequiredService<IObjectStore>();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async Task<Mailbox> PersonAsync(string email)
    {
        var address = EmailAddress.Parse(email)!;
        var user = await Factory.AddUserAsync(email);
        await using var scope = Factory.Services.CreateAsyncScope();
        var book = scope.ServiceProvider.GetRequiredService<AddressBook>();
        var mailbox = await book.CreateMailboxAsync(user.Id, Cancel);
        if (!await Factory.WithDbAsync(db => db.Domains.AnyAsync(d => d.Name == address.Domain, Cancel)))
        {
            await book.AddDomainAsync(address.Domain, Cancel);
        }

        await book.AddAddressAsync(address, [mailbox.Id], Cancel);
        return mailbox;
    }

    /// <summary>A short message. Headers are lines such as "References: &lt;a@x&gt;".</summary>
    public static byte[] Message(string id, string subject = "Hello", string from = "kim@example.org", string to = "sam@example.com", string text = "Some words.", params string[] headers) =>
        Encoding.UTF8.GetBytes(string.Join("\r\n",
        [
            "Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass",
            $"From: {from}", $"To: {to}", $"Subject: {subject}", $"Message-ID: <{id}>", "Date: Sun, 13 Dec 2026 09:00:00 +0000",
            "Content-Type: text/plain; charset=utf-8", .. headers, string.Empty, text,
        ]));

    public async Task<DeliveryResult> DeliverAsync(byte[] raw, string to = "sam@example.com")
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<Deliverer>().DeliverAsync(new MemoryStream(raw), to, Cancel);
    }

    public Task<List<MailMessage>> MessagesAsync(Guid mailboxId) => Factory.WithDbAsync(db =>
        db.Messages.AsNoTracking().Where(m => m.MailboxId == mailboxId).OrderBy(m => m.Seq).ToListAsync(Cancel));

    public Task<string> FolderOfAsync(MailMessage message) => Factory.WithDbAsync(db =>
        db.Folders.Where(f => f.Id == message.FolderId).Select(f => f.Kind).SingleAsync(Cancel));

    public async ValueTask DisposeAsync() => await Factory.DisposeAsync();
}
