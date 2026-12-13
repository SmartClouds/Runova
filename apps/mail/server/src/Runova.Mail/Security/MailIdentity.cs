using System.Reflection;
using Microsoft.AspNetCore.Identity;
using Runova.Mail.Data;

namespace Runova.Mail.Security;

/// <summary>What a person may do. Each role includes what the ones after it may do.</summary>
internal static class MailRoles
{
    public const string Owner = "owner";
    public const string Admin = "admin";

    /// <summary>Runs the domains they were given, and nothing else on the server.</summary>
    public const string DomainAdmin = "domainAdmin";

    public const string User = "user";

    public static readonly string[] All = [Owner, Admin, DomainAdmin, User];
}

/// <summary>
/// Identity settings, the server core's: long passwords rather than composition rules
/// (NIST SP 800-63B), checked against common ones, and PBKDF2 at OWASP's count. Wrong passwords are
/// counted by <see cref="SignInThrottle"/>, not by Identity's lockout.
/// </summary>
internal static class MailIdentity
{
    public const int MinPasswordLength = 12;
    public const int MaxPasswordLength = 256;
    public const int Pbkdf2Iterations = 210_000;

    public static void Configure(IdentityOptions options)
    {
        options.Password.RequiredLength = MinPasswordLength;
        options.Password.RequireDigit = false;
        options.Password.RequireLowercase = false;
        options.Password.RequireUppercase = false;
        options.Password.RequireNonAlphanumeric = false;
        options.Password.RequiredUniqueChars = 1;

        // The address is checked by EmailAddress before a user is made, so Identity's own list of
        // allowed characters would only get in the way of a valid one.
        options.User.RequireUniqueEmail = true;
        options.User.AllowedUserNameCharacters = string.Empty;
        options.Stores.SchemaVersion = IdentitySchemaVersions.Version1;
    }
}

/// <summary>Refuses passwords that are too long to hash cheaply, hold the person's name, or are common.</summary>
internal sealed class CommonPasswordValidator : IPasswordValidator<MailUser>
{
    private static readonly Lazy<HashSet<string>> _common = new(Load);

    public Task<IdentityResult> ValidateAsync(UserManager<MailUser> manager, MailUser user, string? password)
    {
        if (string.IsNullOrEmpty(password))
        {
            return Task.FromResult(IdentityResult.Success);
        }

        var errors = new List<IdentityError>();
        if (password.Length > MailIdentity.MaxPasswordLength)
        {
            errors.Add(new IdentityError
            {
                Code = "PasswordTooLong",
                Description = $"Passwords can be at most {MailIdentity.MaxPasswordLength} characters.",
            });
        }

        // "sara" in "sara@example.com". Shorter names turn up inside good passwords by chance.
        if (user.Email?.Split('@')[0] is { Length: >= 4 } name && password.Contains(name, StringComparison.OrdinalIgnoreCase))
        {
            errors.Add(new IdentityError
            {
                Code = "PasswordContainsUserName",
                Description = "The password can not contain the name in your email address.",
            });
        }

        if (_common.Value.Contains(password.ToLowerInvariant()))
        {
            errors.Add(new IdentityError
            {
                Code = "PasswordTooCommon",
                Description = "That password is too common. It is in the lists attackers try first.",
            });
        }

        return Task.FromResult(errors.Count == 0 ? IdentityResult.Success : IdentityResult.Failed([.. errors]));
    }

    private static HashSet<string> Load()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Runova.Mail.CommonPasswords")
            ?? throw new InvalidOperationException("The common password list is missing from the build.");
        using var reader = new StreamReader(stream);
        var set = new HashSet<string>(StringComparer.Ordinal);
        while (reader.ReadLine() is { } line)
        {
            if (line.Length > 0)
            {
                set.Add(line);
            }
        }

        return set;
    }
}
