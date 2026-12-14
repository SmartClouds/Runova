using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Runova.Website.Core.ApiClients;
using Runova.Website.Core.Media;
using Runova.Website.Core.News;
using Runova.Website.Core.Posts;
using Runova.Website.Core.Releases;
using Runova.Website.Data.Accounts;
using Runova.Website.Data.Analytics;
using Runova.Website.Data.ApiClients;
using Runova.Website.Data.Audit;
using Runova.Website.Data.Billing;
using Runova.Website.Data.Boards;
using Runova.Website.Data.Dependencies;
using Runova.Website.Data.Email;
using Runova.Website.Data.Identity;
using Runova.Website.Data.Mail;
using Runova.Website.Data.Monitoring;
using Runova.Website.Data.News;
using Runova.Website.Data.Notifications;
using Runova.Website.Data.Posts;
using Runova.Website.Data.Releases;
using Runova.Website.Data.Remote;

namespace Runova.Website.Data;

/// <summary>
/// The website's PostgreSQL database. Every key is a <c>bigint</c> identity column, the Identity
/// tables' included; the resources add their sets later.
/// </summary>
public class AppDbContext(DbContextOptions<AppDbContext> options)
    : IdentityDbContext<AppUser, AppRole, long>(options), IDataProtectionKeyContext
{
    public DbSet<SetupLink> SetupLinks => Set<SetupLink>();

    public DbSet<AuditEntry> AuditEntries => Set<AuditEntry>();

    public DbSet<NewsItem> NewsItems => Set<NewsItem>();

    public DbSet<Technology> Technologies => Set<Technology>();

    public DbSet<Post> Posts => Set<Post>();

    public DbSet<Tag> Tags => Set<Tag>();

    public DbSet<MediaFile> Media => Set<MediaFile>();

    public DbSet<Release> Releases => Set<Release>();

    public DbSet<ApiClient> ApiClients => Set<ApiClient>();

    public DbSet<SignatureNonce> SignatureNonces => Set<SignatureNonce>();

    public DbSet<IdempotencyRecord> IdempotencyRecords => Set<IdempotencyRecord>();

    public DbSet<EmailMessage> EmailMessages => Set<EmailMessage>();

    public DbSet<AccountSession> AccountSessions => Set<AccountSession>();

    public DbSet<AccountActivity> AccountActivities => Set<AccountActivity>();

    public DbSet<DeviceAuthorization> DeviceAuthorizations => Set<DeviceAuthorization>();

    public DbSet<QrSignIn> QrSignIns => Set<QrSignIn>();

    public DbSet<PasskeyChallenge> PasskeyChallenges => Set<PasskeyChallenge>();

    public DbSet<SignInNonce> SignInNonces => Set<SignInNonce>();

    public DbSet<SyncScope> SyncScopes => Set<SyncScope>();

    public DbSet<Team> Teams => Set<Team>();

    public DbSet<TeamMember> TeamMembers => Set<TeamMember>();

    public DbSet<TeamInvitation> TeamInvitations => Set<TeamInvitation>();

    public DbSet<SyncRecord> SyncRecords => Set<SyncRecord>();

    public DbSet<PackageInventory> PackageInventories => Set<PackageInventory>();

    public DbSet<InventoryPackage> InventoryPackages => Set<InventoryPackage>();

    public DbSet<PackageFacts> PackageFacts => Set<PackageFacts>();

    public DbSet<AdvisoryLookup> AdvisoryLookups => Set<AdvisoryLookup>();

    public DbSet<DependencyFinding> DependencyFindings => Set<DependencyFinding>();

    public DbSet<DependencyAlertSettings> DependencyAlertSettings => Set<DependencyAlertSettings>();

    public DbSet<MutedProject> MutedProjects => Set<MutedProject>();

    public DbSet<DependencyAlertDelivery> DependencyAlertDeliveries => Set<DependencyAlertDelivery>();

    public DbSet<UserNotification> UserNotifications => Set<UserNotification>();

    public DbSet<PushDevice> PushDevices => Set<PushDevice>();

    public DbSet<NotificationPreference> NotificationPreferences => Set<NotificationPreference>();

    public DbSet<UserEncryptionPreference> UserEncryptionPreferences => Set<UserEncryptionPreference>();

    public DbSet<TelegramLink> TelegramLinks => Set<TelegramLink>();

    public DbSet<TelegramLinkCode> TelegramLinkCodes => Set<TelegramLinkCode>();

    public DbSet<TelegramMessage> TelegramMessages => Set<TelegramMessage>();

    public DbSet<SignInSettings> SignInSettings => Set<SignInSettings>();

    public DbSet<AnalyticsSettings> AnalyticsSettings => Set<AnalyticsSettings>();

    public DbSet<AccountType> AccountTypes => Set<AccountType>();

    public DbSet<Subscription> Subscriptions => Set<Subscription>();

    public DbSet<BillingCustomer> BillingCustomers => Set<BillingCustomer>();

    public DbSet<Payment> Payments => Set<Payment>();

    public DbSet<ProcessedPaymentEvent> ProcessedPaymentEvents => Set<ProcessedPaymentEvent>();

    public DbSet<PaymentSettings> PaymentSettings => Set<PaymentSettings>();

    public DbSet<MonitoringNode> MonitoringNodes => Set<MonitoringNode>();

    public DbSet<NodeCertificate> NodeCertificates => Set<NodeCertificate>();

    public DbSet<NodeAuthority> NodeAuthorities => Set<NodeAuthority>();

    public DbSet<CloudMonitor> CloudMonitors => Set<CloudMonitor>();

    public DbSet<CloudMonitorStatus> CloudMonitorStatuses => Set<CloudMonitorStatus>();

    public DbSet<CloudMonitorSample> CloudMonitorSamples => Set<CloudMonitorSample>();

    public DbSet<CloudMonitorHour> CloudMonitorHours => Set<CloudMonitorHour>();

    public DbSet<CloudMonitorIncident> CloudMonitorIncidents => Set<CloudMonitorIncident>();

    public DbSet<CloudMonitorMute> CloudMonitorMutes => Set<CloudMonitorMute>();

    public DbSet<RemoteDevice> RemoteDevices => Set<RemoteDevice>();

    public DbSet<RemoteDeviceTeam> RemoteDeviceTeams => Set<RemoteDeviceTeam>();

    public DbSet<RemoteSessionRecord> RemoteSessionRecords => Set<RemoteSessionRecord>();

    public DbSet<MailServer> MailServers => Set<MailServer>();

    public DbSet<MailSubscription> MailSubscriptions => Set<MailSubscription>();

    public DbSet<MailPush> MailPushes => Set<MailPush>();

    public DbSet<Board> Boards => Set<Board>();

    public DbSet<BoardMember> BoardMembers => Set<BoardMember>();

    public DbSet<BoardUserState> BoardUserStates => Set<BoardUserState>();

    public DbSet<BoardList> BoardLists => Set<BoardList>();

    public DbSet<BoardLabel> BoardLabels => Set<BoardLabel>();

    public DbSet<Card> Cards => Set<Card>();

    public DbSet<CardLabel> CardLabels => Set<CardLabel>();

    public DbSet<CardMember> CardMembers => Set<CardMember>();

    public DbSet<BoardTombstone> BoardTombstones => Set<BoardTombstone>();

    public DbSet<BoardActivity> BoardActivities => Set<BoardActivity>();

    public DbSet<Checklist> Checklists => Set<Checklist>();

    public DbSet<ChecklistItem> ChecklistItems => Set<ChecklistItem>();

    public DbSet<CardComment> CardComments => Set<CardComment>();

    public DbSet<CommentReaction> CommentReactions => Set<CommentReaction>();

    public DbSet<BoardAttachment> BoardAttachments => Set<BoardAttachment>();

    public DbSet<CardVote> CardVotes => Set<CardVote>();

    public DbSet<CardWatcher> CardWatchers => Set<CardWatcher>();

    public DbSet<CardRelation> CardRelations => Set<CardRelation>();

    public DbSet<BoardField> BoardFields => Set<BoardField>();

    public DbSet<CardFieldValue> CardFieldValues => Set<CardFieldValue>();

    public DbSet<BoardNoticeEmail> BoardNoticeEmails => Set<BoardNoticeEmail>();

    public DbSet<BoardEmailPreference> BoardEmailPreferences => Set<BoardEmailPreference>();

    public DbSet<BoardRule> BoardRules => Set<BoardRule>();

    public DbSet<BoardRuleRun> BoardRuleRuns => Set<BoardRuleRun>();

    public DbSet<BoardShare> BoardShares => Set<BoardShare>();

    /// <summary>The Data Protection key ring, shared by every API instance.</summary>
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<AppUser>(user =>
        {
            user.Property(u => u.DisplayName).HasMaxLength(100);
            user.Property(u => u.Version).IsRowVersion();
        });

        builder.Entity<SetupLink>(link =>
        {
            link.Property(l => l.Purpose).HasMaxLength(20);
            link.HasIndex(l => l.TokenHash).IsUnique();
            link.HasIndex(l => l.UserId);
            link.HasIndex(l => l.ExpiresAt);
            link.HasOne<AppUser>().WithMany().HasForeignKey(l => l.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        // No foreign keys: an entry outlives the user or client it names.
        builder.Entity<AuditEntry>(entry =>
        {
            entry.Property(e => e.ActorKind).HasMaxLength(16);
            entry.Property(e => e.Action).HasMaxLength(64);
            entry.Property(e => e.TargetType).HasMaxLength(32);
            entry.Property(e => e.TargetId).HasMaxLength(64);
            entry.Property(e => e.Ip).HasMaxLength(45);
            entry.Property(e => e.Changes).HasColumnType("jsonb");
            entry.HasIndex(e => e.At);
            entry.HasIndex(e => new { e.TargetType, e.TargetId });
            entry.HasIndex(e => new { e.ActorKind, e.ActorId });
        });

        builder.ConfigureNews();
        builder.ConfigurePosts();
        builder.ConfigureApiClients();
        builder.ConfigureReleases();
        builder.ConfigureAccounts();
        builder.ConfigureDependencies();
        builder.ConfigureNotifications();
        builder.ConfigureBilling();
        builder.ConfigureMonitoring();
        builder.ConfigureCloudMonitors();
        builder.ConfigureAnalytics();
        builder.ConfigureRemote();
        builder.ConfigureMail();
        builder.ConfigureBoards();

        // Identity gives claims an int key, and Data Protection its keys; widen them so every key in the database is bigint.
        builder.Entity<IdentityUserClaim<long>>().Property(c => c.Id).HasConversion<long>();
        builder.Entity<IdentityRoleClaim<long>>().Property(c => c.Id).HasConversion<long>();
        builder.Entity<DataProtectionKey>().Property(k => k.Id).HasConversion<long>();

        // Fixed ids and stamps, so the seed does not change from one migration to the next.
        builder.Entity<AppRole>().HasData(
            new AppRole { Id = 1, Name = Core.Identity.Roles.Admin, NormalizedName = "ADMIN", ConcurrencyStamp = "8f0d6b52-6b1e-4c1f-9a51-3c1d2a0e7a01" },
            new AppRole { Id = 2, Name = Core.Identity.Roles.Editor, NormalizedName = "EDITOR", ConcurrencyStamp = "0e5c3f7a-2d84-4b6e-8c3a-9b7f1e2d4c02" });
    }
}
