using Microsoft.EntityFrameworkCore;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Identity;

namespace Runova.Website.Data.Mail;

/// <summary>Mail servers, the phones that listen to them, and the pushes on their way (E159).</summary>
internal static class MailModel
{
    public static void ConfigureMail(this ModelBuilder builder)
    {
        builder.Entity<MailServer>(server =>
        {
            server.Property(s => s.Name).HasMaxLength(100);
            server.Property(s => s.KeyHash).HasMaxLength(32);
            server.Property(s => s.SecretHash).HasMaxLength(32);
            server.HasIndex(s => s.PublicId).IsUnique();
            server.HasIndex(s => s.KeyHash).IsUnique();
            server.HasIndex(s => s.UserId);
            server.HasOne<AppUser>().WithMany().HasForeignKey(s => s.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<MailSubscription>(subscription =>
        {
            subscription.Property(s => s.AccountTag).HasMaxLength(32);
            subscription.HasIndex(s => s.PublicId).IsUnique();
            subscription.HasIndex(s => new { s.SessionId, s.MailServerId, s.AccountTag }).IsUnique();
            subscription.HasIndex(s => s.MailServerId);
            subscription.HasOne<MailServer>().WithMany().HasForeignKey(s => s.MailServerId).OnDelete(DeleteBehavior.Cascade);
            subscription.HasOne<AccountSession>().WithMany().HasForeignKey(s => s.SessionId).OnDelete(DeleteBehavior.Cascade);
        });

        builder.Entity<MailPush>(push =>
        {
            push.HasKey(p => p.SubscriptionId);
            push.Property(p => p.SubscriptionId).ValueGeneratedNever();
            push.Property(p => p.MessageId).HasMaxLength(40);
            push.HasIndex(p => p.DueAt);
            push.HasOne<MailSubscription>().WithOne().HasForeignKey<MailPush>(p => p.SubscriptionId).OnDelete(DeleteBehavior.Cascade);
        });
    }
}
