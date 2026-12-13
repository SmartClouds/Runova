using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Runova.Mail.Data;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;
using Runova.Mail.Tests.Infrastructure;

namespace Runova.Mail.Tests.Mailboxes;

/// <summary>Whose mail an address is, and what a new mailbox starts with.</summary>
public sealed class MailboxTests : IAsyncLifetime
{
    private readonly MailFactory _factory = new();
    private AsyncServiceScope _scope;

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private MailDbContext Db => _scope.ServiceProvider.GetRequiredService<MailDbContext>();

    private AddressBook Book => _scope.ServiceProvider.GetRequiredService<AddressBook>();

    public ValueTask InitializeAsync()
    {
        _scope = _factory.Services.CreateAsyncScope();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        await _scope.DisposeAsync();
        await _factory.DisposeAsync();
    }

    private async Task<Mailbox> PersonAsync(string email)
    {
        var user = await _factory.AddUserAsync(email);
        return await Book.CreateMailboxAsync(user.Id, Cancel);
    }

    private async Task<Guid[]> ResolveAsync(string address) =>
        [.. (await Book.ResolveAsync(EmailAddress.Parse(address)!, Cancel)).Order()];

    [Fact]
    public async Task A_new_mailbox_has_the_six_folders_in_order()
    {
        var mailbox = await PersonAsync("sam@example.com");

        var folders = await Db.Folders.Where(f => f.MailboxId == mailbox.Id).OrderBy(f => f.Position).ToListAsync(Cancel);

        Assert.Equal(["inbox", "drafts", "sent", "archive", "spam", "trash"], folders.Select(f => f.Kind));
        Assert.All(folders, folder => Assert.Equal(1, folder.Revision));
        Assert.Equal(1, mailbox.Revision);
    }

    [Fact]
    public async Task Somebody_has_one_mailbox()
    {
        var mailbox = await PersonAsync("one@example.com");

        await Assert.ThrowsAsync<DbUpdateException>(() => Book.CreateMailboxAsync(mailbox.UserId, Cancel));
    }

    [Fact]
    public async Task An_address_finds_its_mailbox_and_a_tag_after_a_plus_does_not_matter()
    {
        var sam = await PersonAsync("sam@example.com");
        await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("sam@example.com")!, [sam.Id], Cancel);

        Assert.Equal([sam.Id], await ResolveAsync("SAM@Example.com"));
        Assert.Equal([sam.Id], await ResolveAsync("sam+shop@example.com"));
        Assert.Empty(await ResolveAsync("samantha@example.com"));
        Assert.Empty(await ResolveAsync("sam@other.example"));
    }

    [Fact]
    public async Task An_address_that_holds_a_plus_itself_wins_over_the_tag()
    {
        var sam = await PersonAsync("sam@example.com");
        var shop = await PersonAsync("shop@example.com");
        await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("sam@example.com")!, [sam.Id], Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("sam+shop@example.com")!, [shop.Id], Cancel);

        Assert.Equal([shop.Id], await ResolveAsync("sam+shop@example.com"));
        Assert.Equal([sam.Id], await ResolveAsync("sam+else@example.com"));
    }

    [Fact]
    public async Task One_address_can_belong_to_several_people()
    {
        var a = await PersonAsync("a@example.com");
        var b = await PersonAsync("b@example.com");
        await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("team@example.com")!, [a.Id, b.Id, a.Id], Cancel);

        Guid[] both = [a.Id, b.Id];
        Assert.Equal(both.Order(), await ResolveAsync("team@example.com"));
    }

    [Fact]
    public async Task Mail_for_nobody_goes_to_the_catch_all_of_its_own_domain_only()
    {
        var sam = await PersonAsync("sam@example.com");
        var domain = await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddDomainAsync("other.example", Cancel);
        domain.CatchAllMailboxId = sam.Id;
        await Db.SaveChangesAsync(Cancel);

        Assert.Equal([sam.Id], await ResolveAsync("whoever@example.com"));
        Assert.Empty(await ResolveAsync("whoever@other.example"));
    }

    [Fact]
    public async Task A_disabled_person_gets_no_more_mail()
    {
        var sam = await PersonAsync("sam@example.com");
        await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("sam@example.com")!, [sam.Id], Cancel);

        await Db.Users.ExecuteUpdateAsync(set => set.SetProperty(u => u.DisabledAt, 1), Cancel);

        Assert.Empty(await ResolveAsync("sam@example.com"));
    }

    [Fact]
    public async Task An_address_exists_once_and_needs_its_domain()
    {
        var sam = await PersonAsync("sam@example.com");
        await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("sam@example.com")!, [sam.Id], Cancel);

        await Assert.ThrowsAsync<DbUpdateException>(() => Book.AddAddressAsync(EmailAddress.Parse("sam@example.com")!, [sam.Id], Cancel));
        await Assert.ThrowsAsync<InvalidOperationException>(() => Book.AddAddressAsync(EmailAddress.Parse("sam@nowhere.example")!, [sam.Id], Cancel));
    }

    [Fact]
    public async Task Removing_somebody_takes_their_mailbox_and_leaves_others()
    {
        var sam = await PersonAsync("sam@example.com");
        var kim = await PersonAsync("kim@example.com");
        await Book.AddDomainAsync("example.com", Cancel);
        await Book.AddAddressAsync(EmailAddress.Parse("team@example.com")!, [sam.Id, kim.Id], Cancel);

        await Db.Users.Where(u => u.Id == sam.UserId).ExecuteDeleteAsync(Cancel);

        Assert.Equal([kim.Id], await Db.Mailboxes.Select(m => m.Id).ToArrayAsync(Cancel));
        Assert.Equal([kim.Id], await ResolveAsync("team@example.com"));
        Assert.Equal(6, await Db.Folders.CountAsync(Cancel));
    }
}
