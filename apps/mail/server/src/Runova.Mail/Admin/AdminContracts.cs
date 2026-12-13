using Riok.Mapperly.Abstractions;
using Runova.Mail.Data;

namespace Runova.Mail.Admin;

/// <summary>
/// Somebody on the server, as an admin sees them. <c>DomainIds</c> are the domains a domain admin
/// runs. <c>CanChange</c> is false for somebody whoever asks may only see.
/// </summary>
internal sealed record PersonDto(
    Guid Id,
    string Email,
    string DisplayName,
    string Role,
    IReadOnlyList<Guid> DomainIds,
    IReadOnlyList<string> Addresses,
    long CreatedAt,
    long? LastSeenAt,
    long? DisabledAt,
    bool MustChangePassword,
    bool TwoFactorEnabled,
    long UsedBytes,
    long? QuotaBytes,
    bool CanChange);

/// <summary><c>Next</c> is the <c>after</c> of the next page, or null on the last one. <c>Total</c> counts all that match.</summary>
internal sealed record PeoplePageDto(IReadOnlyList<PersonDto> Items, string? Next, int Total);

/// <summary><c>Role</c> is <c>owner</c>, <c>admin</c>, <c>domainAdmin</c> or <c>user</c>. <c>QuotaBytes</c> is null for the usual amount.</summary>
internal sealed record NewPersonRequest(string? Email, string? DisplayName, string? Role, long? QuotaBytes, IReadOnlyList<Guid>? DomainIds);

/// <summary>Somebody as they should be from now on. Every field counts, also the ones left out.</summary>
internal sealed record PersonRequest(string? Email, string? DisplayName, string? Role, bool Disabled, long? QuotaBytes, IReadOnlyList<Guid>? DomainIds);

/// <summary><c>Password</c> is shown here and never again. It opens nothing but the form to choose another.</summary>
internal sealed record NewPersonDto(PersonDto Person, string Password);

/// <summary>Shown here and never again. It opens nothing but the form to choose another.</summary>
internal sealed record NewPasswordDto(string Password);

internal sealed record AddressPersonDto(Guid Id, string Email, string DisplayName);

/// <summary>An address and who gets its mail. With more than one of them it is a group.</summary>
internal sealed record MailAddressDto(Guid Id, string Address, Guid DomainId, IReadOnlyList<AddressPersonDto> People, long CreatedAt);

/// <summary><c>Next</c> is the <c>after</c> of the next page, or null on the last one. <c>Total</c> counts all that match.</summary>
internal sealed record MailAddressPageDto(IReadOnlyList<MailAddressDto> Items, string? Next, int Total);

internal sealed record NewAddressRequest(string? Address, IReadOnlyList<Guid>? PersonIds);

internal sealed record AddressPeopleRequest(IReadOnlyList<Guid>? PersonIds);

/// <summary>Who gets mail for an address nobody has. Null to refuse such mail.</summary>
internal sealed record CatchAllRequest(Guid? PersonId);

[Mapper]
internal static partial class AdminMapper
{
    /// <summary>Never the password hash, the security stamp or the authenticator key.</summary>
    public static partial PersonDto ToDto(
        MailUser user, IReadOnlyList<Guid> domainIds, IReadOnlyList<string> addresses, long? lastSeenAt, long usedBytes, long? quotaBytes, bool canChange);

    public static partial MailAddressDto ToDto(MailAddress mailAddress, string address, IReadOnlyList<AddressPersonDto> people);

    [MapperRequiredMapping(RequiredMappingStrategy.Target)]
    public static partial AddressPersonDto ToTarget(MailUser user);
}
