namespace Runova.Mail.Sending;

internal enum ProviderFault
{
    /// <summary>It will never take this, and says why.</summary>
    Refused,

    /// <summary>It did nothing, and may do it later.</summary>
    Passing,

    /// <summary>Its answer did not come, so it may have done it.</summary>
    Unclear,

    /// <summary>It does not accept the key, or the key may not do this.</summary>
    BadKey,
    NotFound,
}

/// <summary>A sending service did not do it. The message is for a person to read, and never has the key in it.</summary>
internal sealed class ProviderException(ProviderFault fault, string message, TimeSpan? retryAfter = null) : Exception(message)
{
    public ProviderFault Fault { get; } = fault;

    public TimeSpan? RetryAfter { get; } = retryAfter;

    /// <summary>It may well work in a while without anybody doing something.</summary>
    public bool IsPassing => Fault is ProviderFault.Passing or ProviderFault.Unclear;
}

/// <param name="Id">What the provider calls the message.</param>
/// <param name="HeaderId">The Message-ID it goes out with, when that is known already and is not ours.</param>
internal sealed record SentByProvider(string Id, string? HeaderId);

/// <param name="Name">In full, such as s1._domainkey.example.com.</param>
internal sealed record ProviderRecord(string Type, string Name, string Content, int? Priority = null);

/// <param name="Problem">What the provider finds wrong, in its words.</param>
/// <param name="IsOurs">It was not there before this server asked for it.</param>
internal sealed record ProviderDomain(string Id, bool IsVerified, IReadOnlyList<ProviderRecord> Records, string? Problem, bool IsOurs = false);

/// <param name="Secret">What its events are checked with.</param>
internal sealed record ProviderHook(string Id, string Secret);

/// <summary>Something that happened to a message after a provider took it.</summary>
/// <param name="SendId">The press of Send it is about, as the provider was told.</param>
/// <param name="Address">Null when the event does not say which of several people it means.</param>
/// <param name="State">One of <see cref="Data.RecipientStates"/>.</param>
internal sealed record ProviderEvent(Guid? SendId, string? MessageId, string? Address, string State, string? Detail, string? HeaderId = null);

/// <summary>A service that sends mail. Every call throws <see cref="ProviderException"/> when it fails.</summary>
internal interface IMailProvider
{
    /// <summary>Such as "Resend", for people.</summary>
    string Name { get; }

    /// <summary>How long the same message can be handed over again without going out twice. Zero when it never can.</summary>
    TimeSpan SafeToRepeat { get; }

    /// <summary>Does nothing when the key works and may do all that is needed.</summary>
    Task CheckAsync(CancellationToken cancellationToken);

    Task<SentByProvider> SendAsync(OutgoingMessage message, Guid sendId, CancellationToken cancellationToken);

    /// <summary>The domain at the provider, made if it is not there.</summary>
    Task<ProviderDomain> AddDomainAsync(string name, CancellationToken cancellationToken);

    /// <summary>How the domain is now, or null when the provider does not have it.</summary>
    /// <param name="again">Asks the provider to look at the DNS records again first.</param>
    Task<ProviderDomain?> DomainAsync(string id, string name, bool again, CancellationToken cancellationToken);

    Task RemoveDomainAsync(string id, CancellationToken cancellationToken);

    /// <param name="secret">For a service that has no signature of its own: what to send with each event.</param>
    Task<ProviderHook> AddHookAsync(Uri url, string secret, CancellationToken cancellationToken);

    Task RemoveHookAsync(string id, CancellationToken cancellationToken);

    /// <summary>The events in a request to the hook, or null when it was not signed by the provider.</summary>
    IReadOnlyList<ProviderEvent>? ReadEvents(IHeaderDictionary headers, byte[] body, string secret);
}
