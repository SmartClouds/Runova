using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http.HttpResults;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Accounts;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Http;
using Runova.Mail.Mailboxes;
using Runova.Mail.Security;

namespace Runova.Mail.Setup;

internal sealed record SetupRequest(string? Code, string? Email, string? DisplayName, string? Password);

/// <summary>
/// The one-time code that lets the first person in. The installer makes it and passes it as
/// <c>Mail:SetupCode</c>. Without one the server makes its own at every start and writes it to the
/// log, which only somebody already on the server can read.
/// </summary>
internal sealed partial class SetupCode(IConfiguration configuration, ILogger<SetupCode> logger)
{
    public const string ConfigurationKey = "Mail:SetupCode";
    public const int MinLength = 12;

    private readonly Lazy<string> _code = new(() =>
        configuration[ConfigurationKey]?.Trim() is { Length: > 0 } configured
            ? configured.Length >= MinLength
                ? configured
                : throw new InvalidOperationException($"{ConfigurationKey} must have at least {MinLength} characters.")
            : MakeAndLog(logger));

    public bool Matches(string? offered) => CryptographicOperations.FixedTimeEquals(
        SHA256.HashData(Encoding.UTF8.GetBytes(Normalize(offered))),
        SHA256.HashData(Encoding.UTF8.GetBytes(Normalize(_code.Value))));

    /// <summary>Makes the code now rather than at the first try, so it is in the log from the start.</summary>
    public void Prepare() => _ = _code.Value;

    private static string Normalize(string? code) =>
        (code ?? string.Empty).Replace("-", string.Empty, StringComparison.Ordinal).Trim().ToUpperInvariant();

    private static string MakeAndLog(ILogger logger)
    {
        // No 0, O, 1 or I: somebody reads this off one screen and types it on another.
        var letters = RandomNumberGenerator.GetString("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 16);
        var code = string.Join('-', letters.Chunk(4).Select(part => new string(part)));
        LogCode(logger, code);
        return code;
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Runova Mail has no owner yet. Setup code: {Code}")]
    private static partial void LogCode(ILogger logger, string code);
}

/// <summary>Puts the setup code in the log at the start, while the server still has no owner.</summary>
internal sealed class SetupStartup(IDbContextFactory<MailDbContext> contexts, SetupCode code) : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await using var db = await contexts.CreateDbContextAsync(cancellationToken);
        if (!await db.Users.AnyAsync(u => u.Role == MailRoles.Owner, cancellationToken))
        {
            code.Prepare();
        }
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}

internal static class SetupEndpoints
{
    public static void MapSetup(this RouteGroupBuilder api) =>
        api.MapPost("/setup", SetUpAsync).AllowAnonymous().RequireRateLimiting(RateLimits.Auth).WithTags("Setup");

    /// <summary>Makes the first owner. The person signs in with their password next, like everybody else.</summary>
    private static async Task<Results<Created<AccountDto>, ProblemHttpResult>> SetUpAsync(
        SetupRequest request,
        SetupCode code,
        MailDbContext db,
        UserManager<MailUser> users,
        AddressBook addresses,
        AuditLog audit,
        TimeProvider time,
        CancellationToken cancellationToken)
    {
        if (EmailAddress.Parse(request.Email)?.ToString() is not { } email)
        {
            return Problems.Invalid("email", "Enter an email address, such as you@example.com.");
        }

        // The write lock makes two setups run one after the other, and the second one finds an owner.
        MailUser user;
        await using (var transaction = await db.BeginWriteAsync(cancellationToken))
        {
            if (await db.Users.AnyAsync(u => u.Role == MailRoles.Owner, cancellationToken))
            {
                return Problems.Of(Problems.Conflict, "This server already has an owner. Sign in instead.");
            }

            if (!code.Matches(request.Code))
            {
                return Problems.Invalid("code", "That setup code is not right. The installer printed it.");
            }

            user = AccountMapper.NewUser(email, AccountEndpoints.CleanName(request.DisplayName, email), MailRoles.Owner, time.GetUtcNow().ToUnixTimeMilliseconds());
            var created = await users.CreateAsync(user, request.Password ?? string.Empty);
            if (!created.Succeeded)
            {
                return Problems.Invalid("password", created);
            }

            await addresses.CreateMailboxAsync(user.Id, cancellationToken);
            await transaction.CommitAsync(cancellationToken);
        }

        await audit.AppendAsync(new AuditEntry("setup.owner", AuditResults.Success, user.Id, email), cancellationToken);
        return TypedResults.Created("/api/v1/me", AccountMapper.ToDto(user));
    }
}
