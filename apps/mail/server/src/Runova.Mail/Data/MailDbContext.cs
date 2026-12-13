using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Runova.Mail.Data;

/// <summary>Runova Mail's own database. Nothing else on the server reads or writes it.</summary>
internal sealed class MailDbContext(DbContextOptions<MailDbContext> options)
    : IdentityUserContext<MailUser, Guid>(options)
{
    public DbSet<UserSession> Sessions => Set<UserSession>();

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
    }
}
