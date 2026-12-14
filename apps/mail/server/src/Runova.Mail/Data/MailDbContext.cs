using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Runova.Mail.Data;

/// <summary>Runova Mail's own database. Nothing else on the server reads or writes it.</summary>
internal sealed class MailDbContext(DbContextOptions<MailDbContext> options)
    : IdentityUserContext<MailUser, Guid>(options)
{
    public DbSet<UserSession> Sessions => Set<UserSession>();

    // Mailboxes (E154).
    public DbSet<MailDomain> Domains => Set<MailDomain>();

    public DbSet<MailAddress> Addresses => Set<MailAddress>();

    public DbSet<AddressTarget> AddressTargets => Set<AddressTarget>();

    public DbSet<DomainManager> DomainManagers => Set<DomainManager>();

    public DbSet<Mailbox> Mailboxes => Set<Mailbox>();

    public DbSet<MailFolder> Folders => Set<MailFolder>();

    public DbSet<MailLabel> Labels => Set<MailLabel>();

    public DbSet<MailMessage> Messages => Set<MailMessage>();

    public DbSet<MessageReference> References => Set<MessageReference>();

    public DbSet<MessageLabel> MessageLabels => Set<MessageLabel>();

    public DbSet<MailDeletion> Deletions => Set<MailDeletion>();

    public DbSet<SenderRule> SenderRules => Set<SenderRule>();

    public DbSet<MailRule> Rules => Set<MailRule>();

    public DbSet<SpamWord> SpamWords => Set<SpamWord>();

    public DbSet<ServerSecret> Secrets => Set<ServerSecret>();

    // Cloudflare (E155).
    public DbSet<CloudflareSetup> CloudflareSetups => Set<CloudflareSetup>();

    public DbSet<CloudflareWorkerCopy> CloudflareWorkers => Set<CloudflareWorkerCopy>();

    // Sending (E156).
    public DbSet<MailDraft> Drafts => Set<MailDraft>();

    public DbSet<OutgoingMail> Outgoing => Set<OutgoingMail>();

    public DbSet<SenderIdentity> Identities => Set<SenderIdentity>();

    public DbSet<MailProvider> Providers => Set<MailProvider>();

    // Operations (E157).
    public DbSet<MailLogLine> MailLog => Set<MailLogLine>();

    public DbSet<BackupSetup> BackupSetups => Set<BackupSetup>();

    public DbSet<BackupLeftover> BackupLeftovers => Set<BackupLeftover>();

    // Waking phones (E159).
    public DbSet<PushServer> PushServers => Set<PushServer>();

    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();

    public DbSet<AuditEvent> AuditEvents => Set<AuditEvent>();

    public DbSet<AuditAnchor> AuditAnchors => Set<AuditAnchor>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<MailUser>(user =>
        {
            user.ToTable("Users");
            user.Property(u => u.Id).ValueGeneratedNever();
            user.Property(u => u.DisplayName).HasMaxLength(200);
            user.Property(u => u.Role).HasMaxLength(20);
            user.HasIndex(u => u.Role);
            user.HasIndex(u => u.NormalizedEmail).IsUnique().HasDatabaseName("IX_Users_NormalizedEmail");
        });
        builder.Entity<IdentityUserToken<Guid>>().ToTable("UserTokens");
        builder.Entity<IdentityUserClaim<Guid>>().ToTable("UserClaims");
        builder.Entity<IdentityUserLogin<Guid>>().ToTable("UserLogins");

        builder.Entity<UserSession>(session =>
        {
            session.Property(s => s.Id).ValueGeneratedNever();
            session.Property(s => s.Client).HasMaxLength(20);
            session.Property(s => s.Name).HasMaxLength(100);
            session.HasIndex(s => s.UserId);
            session.HasIndex(s => s.ExpiresAt);
            session.HasOne<MailUser>().WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<AuditEvent>(auditEvent =>
        {
            auditEvent.Property(e => e.Id).ValueGeneratedNever();
            auditEvent.Property(e => e.Action).HasMaxLength(100);
            auditEvent.Property(e => e.Result).HasMaxLength(20);
            auditEvent.HasIndex(e => e.At);
        });
        builder.Entity<AuditAnchor>().Property(a => a.Id).ValueGeneratedNever();
        ConfigureMailboxes(builder);
        ConfigureMessages(builder);
        builder.Entity<CloudflareSetup>(setup =>
        {
            setup.Property(s => s.Id).ValueGeneratedNever();
            setup.Property(s => s.Replaced).AsJson();
        });
        builder.Entity<CloudflareWorkerCopy>().HasKey(w => w.AccountId);
        ConfigureSending(builder);
        builder.Entity<BackupSetup>().Property(b => b.Id).ValueGeneratedNever();
        builder.Entity<BackupLeftover>().HasKey(l => l.Name);
        builder.Entity<PushServer>().Property(s => s.Id).ValueGeneratedNever();
        builder.Entity<PushSubscription>(phone =>
        {
            phone.HasKey(p => p.SessionId);
            phone.Property(p => p.SessionId).ValueGeneratedNever();
            phone.HasIndex(p => p.WaitingSince);
            phone.HasOne<UserSession>().WithOne().HasForeignKey<PushSubscription>(p => p.SessionId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MailLogLine>(line =>
        {
            line.HasIndex(l => l.At);
            line.HasIndex(l => l.To);
            line.HasIndex(l => l.SendId);
            line.Property(l => l.Direction).HasMaxLength(10);
            line.Property(l => l.Result).HasMaxLength(20);
        });
    }

    private static void ConfigureSending(ModelBuilder builder)
    {
        builder.Entity<MailDraft>(draft =>
        {
            draft.Property(d => d.Id).ValueGeneratedNever();
            draft.Property(d => d.Files).AsJson();
            draft.HasOne<Mailbox>().WithMany().HasForeignKey(d => d.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<OutgoingMail>(mail =>
        {
            mail.Property(m => m.Id).ValueGeneratedNever();
            mail.Property(m => m.Recipients).AsJson();
            mail.HasIndex(m => m.DueAt);
            mail.HasIndex(m => new { m.MailboxId, m.CreatedAt });
            mail.HasIndex(m => m.SendId);
            mail.HasIndex(m => m.ProviderMessageId);
            mail.HasOne<Mailbox>().WithMany().HasForeignKey(m => m.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<SenderIdentity>(identity =>
        {
            identity.HasKey(i => new { i.MailboxId, i.AddressId });
            identity.HasOne<Mailbox>().WithMany().HasForeignKey(i => i.MailboxId).OnDelete(DeleteBehavior.Cascade);
            identity.HasOne<MailAddress>().WithMany().HasForeignKey(i => i.AddressId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MailProvider>(provider =>
        {
            provider.Property(p => p.Id).ValueGeneratedNever();
            provider.Property(p => p.Kind).HasMaxLength(20);
            // One account of each: a second key for the same service takes the first one's place.
            provider.HasIndex(p => p.Kind).IsUnique();
        });
    }

    private static void ConfigureMailboxes(ModelBuilder builder)
    {
        builder.Entity<MailDomain>(domain =>
        {
            domain.Property(d => d.Id).ValueGeneratedNever();
            domain.Property(d => d.Name).HasMaxLength(253);
            domain.HasIndex(d => d.Name).IsUnique();
            domain.Property(d => d.Receiving).HasMaxLength(30);
            domain.Property(d => d.Before).AsJson();
            domain.Property(d => d.Sending).HasMaxLength(30);
            domain.Property(d => d.SendingRecords).AsJson();
            // No foreign key to the provider: SQLite would rebuild the table to add one, outside a transaction.
            domain.HasIndex(d => d.ProviderId);
            domain.HasOne<Mailbox>().WithMany().HasForeignKey(d => d.CatchAllMailboxId).OnDelete(DeleteBehavior.SetNull);
        });
        builder.Entity<MailAddress>(address =>
        {
            address.Property(a => a.Id).ValueGeneratedNever();
            address.Property(a => a.LocalPart).HasMaxLength(64);
            address.HasIndex(a => new { a.DomainId, a.LocalPart }).IsUnique();
            address.HasOne<MailDomain>().WithMany().HasForeignKey(a => a.DomainId).OnDelete(DeleteBehavior.Cascade);
            address.HasMany(a => a.Targets).WithOne().HasForeignKey(t => t.AddressId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<AddressTarget>(target =>
        {
            target.HasKey(t => new { t.AddressId, t.MailboxId });
            target.HasOne<Mailbox>().WithMany().HasForeignKey(t => t.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<DomainManager>(manager =>
        {
            manager.HasKey(m => new { m.UserId, m.DomainId });
            manager.HasOne<MailUser>().WithMany().HasForeignKey(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
            manager.HasOne<MailDomain>().WithMany().HasForeignKey(m => m.DomainId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<Mailbox>(mailbox =>
        {
            mailbox.Property(m => m.Id).ValueGeneratedNever();
            mailbox.HasIndex(m => m.UserId).IsUnique();
            mailbox.HasOne<MailUser>().WithOne().HasForeignKey<Mailbox>(m => m.UserId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MailFolder>(folder =>
        {
            folder.Property(f => f.Id).ValueGeneratedNever();
            folder.Property(f => f.Kind).HasMaxLength(20);
            folder.Property(f => f.Name).HasMaxLength(100);
            folder.HasIndex(f => new { f.MailboxId, f.Revision });
            // One of each built-in folder, and no two of a person's own with one name in one place.
            folder.HasIndex(f => new { f.MailboxId, f.Kind, f.ParentId, f.Name }).IsUnique();
            folder.HasOne<Mailbox>().WithMany().HasForeignKey(f => f.MailboxId).OnDelete(DeleteBehavior.Cascade);
            folder.HasOne<MailFolder>().WithMany().HasForeignKey(f => f.ParentId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MailLabel>(label =>
        {
            label.Property(l => l.Id).ValueGeneratedNever();
            label.Property(l => l.Name).HasMaxLength(100);
            label.Property(l => l.Color).HasMaxLength(20);
            label.HasIndex(l => new { l.MailboxId, l.Name }).IsUnique();
            label.HasIndex(l => new { l.MailboxId, l.Revision });
            label.HasOne<Mailbox>().WithMany().HasForeignKey(l => l.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
    }

    private static void ConfigureMessages(ModelBuilder builder)
    {
        builder.Entity<MailMessage>(message =>
        {
            message.HasKey(m => m.Seq);
            message.HasIndex(m => m.Id).IsUnique();
            message.Property(m => m.Recipients).AsJson();
            message.Property(m => m.Attachments).AsJson();
            // The newest first without sorting: the first sync of a client, and the people somebody wrote to.
            message.HasIndex(m => new { m.MailboxId, m.Seq });
            // These two hold all that counting folders and listing conversations needs, so neither opens a letter.
            message.HasIndex(m => new { m.MailboxId, m.FolderId, m.ThreadId, m.IsRead });
            message.HasIndex(m => new { m.MailboxId, m.ThreadId, m.FolderId });
            message.HasIndex(m => new { m.MailboxId, m.Revision });
            message.HasIndex(m => new { m.MailboxId, m.HeaderId });
            message.HasIndex(m => new { m.MailboxId, m.OtherHeaderId });
            message.Property(m => m.SendState).HasMaxLength(20);
            message.HasIndex(m => new { m.MailboxId, m.ContentHash });
            message.HasIndex(m => new { m.MailboxId, m.BaseSubject, m.ReceivedAt });
            message.HasIndex(m => m.RawObject);
            message.HasIndex(m => m.BodyObject);
            message.HasOne<Mailbox>().WithMany().HasForeignKey(m => m.MailboxId).OnDelete(DeleteBehavior.Cascade);
            // A folder is emptied before it goes, so a message can never vanish with one by accident.
            message.HasOne<MailFolder>().WithMany().HasForeignKey(m => m.FolderId).OnDelete(DeleteBehavior.NoAction);
        });
        builder.Entity<MessageReference>(reference =>
        {
            reference.HasKey(r => new { r.MessageSeq, r.HeaderId });
            reference.HasIndex(r => new { r.MailboxId, r.HeaderId });
            reference.HasOne<MailMessage>().WithMany().HasForeignKey(r => r.MessageSeq).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MessageLabel>(link =>
        {
            link.HasKey(l => new { l.MessageSeq, l.LabelId });
            link.HasOne<MailMessage>().WithMany().HasForeignKey(l => l.MessageSeq).OnDelete(DeleteBehavior.Cascade);
            link.HasOne<MailLabel>().WithMany().HasForeignKey(l => l.LabelId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MailDeletion>(deletion =>
        {
            deletion.HasKey(d => new { d.MailboxId, d.ItemId });
            deletion.HasIndex(d => new { d.MailboxId, d.Revision });
            deletion.HasOne<Mailbox>().WithMany().HasForeignKey(d => d.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<SenderRule>(rule =>
        {
            rule.Property(r => r.Id).ValueGeneratedNever();
            rule.HasIndex(r => new { r.MailboxId, r.Sender }).IsUnique();
            rule.HasOne<Mailbox>().WithMany().HasForeignKey(r => r.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<MailRule>(rule =>
        {
            rule.Property(r => r.Id).ValueGeneratedNever();
            rule.HasIndex(r => new { r.MailboxId, r.Position });
            rule.HasOne<Mailbox>().WithMany().HasForeignKey(r => r.MailboxId).OnDelete(DeleteBehavior.Cascade);
            // A rule whose folder or label is gone has nothing left to do with it.
            rule.HasOne<MailFolder>().WithMany().HasForeignKey(r => r.MoveToFolderId).OnDelete(DeleteBehavior.SetNull);
            rule.HasOne<MailLabel>().WithMany().HasForeignKey(r => r.AddLabelId).OnDelete(DeleteBehavior.SetNull);
        });
        builder.Entity<SpamWord>(word =>
        {
            word.HasKey(w => new { w.MailboxId, w.Word });
            word.HasOne<Mailbox>().WithMany().HasForeignKey(w => w.MailboxId).OnDelete(DeleteBehavior.Cascade);
        });
        builder.Entity<ServerSecret>().HasKey(s => s.Name);
    }
}
