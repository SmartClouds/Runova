using Microsoft.AspNetCore.Http.HttpResults;
using Runova.Mail.Audit;
using Runova.Mail.Cloudflare;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Admin;

/// <summary>People, addresses and groups. Every route takes the <see cref="Caller"/>, because a domain admin sees only their own.</summary>
internal static class PeopleEndpoints
{
    public static IServiceCollection AddAdmin(this IServiceCollection services)
    {
        services.AddScoped<People>();
        services.AddScoped<Addresses>();
        services.AddScoped<Notices>();
        services.AddScoped<MailLog>();
        services.AddSingleton<ServerStart>();
        services.AddSingleton<WarningLog>();
        services.AddSingleton<ILoggerProvider>(provider => provider.GetRequiredService<WarningLog>());
        return services;
    }

    public static void MapPeople(this RouteGroupBuilder api)
    {
        var people = api.MapGroup("/admin/people").RequireAuthorization(MailPolicies.DomainAdmin).WithTags("People");
        people.MapGet(string.Empty, ListAsync);
        people.MapPost(string.Empty, AddAsync);
        people.MapGet("/{id:guid}", FindAsync);
        people.MapPut("/{id:guid}", ChangeAsync);
        people.MapDelete("/{id:guid}", RemoveAsync).RequireAuthorization(MailPolicies.StepUp);
        people.MapPost("/{id:guid}/password", ResetPasswordAsync).RequireAuthorization(MailPolicies.StepUp);
        people.MapDelete("/{id:guid}/two-factor", TurnOffTwoFactorAsync).RequireAuthorization(MailPolicies.StepUp);
        people.MapDelete("/{id:guid}/sessions", SignOutAsync);

        var addresses = api.MapGroup("/admin/addresses").RequireAuthorization(MailPolicies.DomainAdmin).WithTags("People");
        addresses.MapGet(string.Empty, ListAddressesAsync);
        addresses.MapPost(string.Empty, AddAddressAsync);
        addresses.MapPut("/{id:guid}", ChangeAddressAsync);
        addresses.MapDelete("/{id:guid}", RemoveAddressAsync);
        api.MapPut("/admin/domains/{id:guid}/catch-all", SetCatchAllAsync).RequireAuthorization(MailPolicies.DomainAdmin).WithTags("Domains");
    }

    private static async Task<Ok<PeoplePageDto>> ListAsync(
        Caller caller, People people, CancellationToken cancellationToken, string? search = null, string? after = null, int limit = 50) =>
        TypedResults.Ok(await people.ListAsync(caller, search, after, limit, cancellationToken));

    private static async Task<Results<Ok<PersonDto>, ProblemHttpResult>> FindAsync(Guid id, Caller caller, People people, CancellationToken cancellationToken) =>
        await people.FindAsync(caller, id, cancellationToken) is { } person ? TypedResults.Ok(person) : Nobody();

    private static async Task<Results<Created<NewPersonDto>, ProblemHttpResult>> AddAsync(
        NewPersonRequest request, Caller caller, People people, AuditLog audit, CancellationToken cancellationToken)
    {
        var added = await people.AddAsync(caller, request, cancellationToken);
        if (added.IsRefused)
        {
            return added.Problem;
        }

        var person = added.Value.Person;
        await audit.AppendAsync(Entry("person.add", caller, person.Email, ("role", person.Role)), cancellationToken);
        return TypedResults.Created($"/api/v1/admin/people/{person.Id}", new NewPersonDto(person, added.Value.Password));
    }

    private static async Task<Results<Ok<PersonDto>, ProblemHttpResult>> ChangeAsync(
        Guid id, PersonRequest request, Caller caller, People people, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await people.ChangeAsync(caller, id, request, cancellationToken) is not { } changed)
        {
            return Nobody();
        }

        if (changed.IsRefused)
        {
            return changed.Problem;
        }

        var person = changed.Value;
        await audit.AppendAsync(
            Entry("person.change", caller, person.Email, ("role", person.Role), ("disabled", person.DisabledAt is null ? "false" : "true")), cancellationToken);
        return TypedResults.Ok(person);
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveAsync(
        Guid id, Caller caller, People people, AuditLog audit, CancellationToken cancellationToken) =>
        await DoneAsync("person.remove", await people.RemoveAsync(caller, id, cancellationToken), caller, audit, cancellationToken);

    private static async Task<Results<Ok<NewPasswordDto>, ProblemHttpResult>> ResetPasswordAsync(
        Guid id, Caller caller, People people, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await people.ResetPasswordAsync(caller, id, cancellationToken) is not { } reset)
        {
            return Nobody();
        }

        if (reset.IsRefused)
        {
            return reset.Problem;
        }

        await audit.AppendAsync(Entry("person.resetPassword", caller, reset.Value.Person.Email), cancellationToken);
        return TypedResults.Ok(new NewPasswordDto(reset.Value.Password));
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> TurnOffTwoFactorAsync(
        Guid id, Caller caller, People people, AuditLog audit, CancellationToken cancellationToken) =>
        await DoneAsync("person.turnOffTwoFactor", await people.TurnOffTwoFactorAsync(caller, id, cancellationToken), caller, audit, cancellationToken);

    private static async Task<Results<NoContent, ProblemHttpResult>> SignOutAsync(
        Guid id, Caller caller, People people, AuditLog audit, CancellationToken cancellationToken) =>
        await DoneAsync("person.signOut", await people.SignOutAsync(caller, id, cancellationToken), caller, audit, cancellationToken);

    private static async Task<Ok<MailAddressPageDto>> ListAddressesAsync(
        Caller caller, Addresses addresses, CancellationToken cancellationToken, Guid? domainId = null, string? search = null, string? after = null, int limit = 50) =>
        TypedResults.Ok(await addresses.ListAsync(caller, domainId, search, after, limit, cancellationToken));

    private static async Task<Results<Created<MailAddressDto>, ProblemHttpResult>> AddAddressAsync(
        NewAddressRequest request, Caller caller, Addresses addresses, AuditLog audit, CancellationToken cancellationToken)
    {
        var added = await addresses.AddAsync(caller, request, cancellationToken);
        if (added.IsRefused)
        {
            return added.Problem;
        }

        await audit.AppendAsync(Entry("email.add", caller, added.Value.Address, PeopleOf(added.Value)), cancellationToken);
        return TypedResults.Created($"/api/v1/admin/addresses/{added.Value.Id}", added.Value);
    }

    private static async Task<Results<Ok<MailAddressDto>, ProblemHttpResult>> ChangeAddressAsync(
        Guid id, AddressPeopleRequest request, Caller caller, Addresses addresses, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await addresses.ChangeAsync(caller, id, request, cancellationToken) is not { } changed)
        {
            return NoAddress();
        }

        if (changed.IsRefused)
        {
            return changed.Problem;
        }

        await audit.AppendAsync(Entry("email.change", caller, changed.Value.Address, PeopleOf(changed.Value)), cancellationToken);
        return TypedResults.Ok(changed.Value);
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> RemoveAddressAsync(
        Guid id, Caller caller, Addresses addresses, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await addresses.RemoveAsync(caller, id, cancellationToken) is not { } removed)
        {
            return NoAddress();
        }

        if (removed.IsRefused)
        {
            return removed.Problem;
        }

        await audit.AppendAsync(Entry("email.remove", caller, removed.Value.Address), cancellationToken);
        return TypedResults.NoContent();
    }

    private static async Task<Results<Ok<DomainDto>, ProblemHttpResult>> SetCatchAllAsync(
        Guid id, CatchAllRequest request, Caller caller, Addresses addresses, AuditLog audit, CancellationToken cancellationToken)
    {
        if (await addresses.SetCatchAllAsync(caller, id, request.PersonId, cancellationToken) is not { } set)
        {
            return Problems.Of(Problems.NotFound, "The server does not have this domain.");
        }

        if (set.IsRefused)
        {
            return set.Problem;
        }

        await audit.AppendAsync(Entry("domain.catchAll", caller, set.Value.Name, ("person", request.PersonId?.ToString())), cancellationToken);
        return TypedResults.Ok(set.Value);
    }

    private static async Task<Results<NoContent, ProblemHttpResult>> DoneAsync(
        string action, Outcome<MailUser>? done, Caller caller, AuditLog audit, CancellationToken cancellationToken)
    {
        if (done is null)
        {
            return Nobody();
        }

        if (done.IsRefused)
        {
            return done.Problem;
        }

        await audit.AppendAsync(Entry(action, caller, done.Value.Email), cancellationToken);
        return TypedResults.NoContent();
    }

    private static AuditEntry Entry(string action, Caller caller, string? target, params (string Name, string? Value)[] parameters) =>
        new(action, AuditResults.Success, caller.Id, target, parameters.Length == 0 ? null : parameters.ToDictionary(p => p.Name, p => p.Value));

    private static (string Name, string? Value) PeopleOf(MailAddressDto address) => ("people", string.Join(", ", address.People.Select(p => p.Email)));

    private static ProblemHttpResult Nobody() => Problems.Of(Problems.NotFound, "There is nobody like that on this server.");

    private static ProblemHttpResult NoAddress() => Problems.Of(Problems.NotFound, "The server does not have this address.");
}
