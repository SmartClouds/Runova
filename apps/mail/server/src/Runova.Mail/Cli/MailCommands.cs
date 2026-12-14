using System.Globalization;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Runova.Mail.Audit;
using Runova.Mail.Data;
using Runova.Mail.Hosting;
using Runova.Mail.Security;

namespace Runova.Mail.Cli;

/// <summary>
/// The commands for somebody on the server itself. Reaching them already takes control of the
/// container, so they ask for nothing more.
/// </summary>
internal static class MailCommands
{
    public const string Usage = """
        Runova Mail

          runova-mail                              run the server
          runova-mail address                      print where the server can be reached
          runova-mail connect <key>                connect the server to a Runova account, for
                                                   notifications on phones
          runova-mail health                       exit with 0 when the server answers
          runova-mail reset-password <email>       set a new password, read from standard input
          runova-mail backup                       make a backup of the database and the keys
          runova-mail backups                      list the backups on this server
          runova-mail restore <name or file>       get a backup ready, which the next start puts in place.
                                                   Reads the recovery key from standard input. An empty
                                                   line takes this server's own.
          runova-mail recovery-key                 print the key that opens this server's backups
          runova-mail version                      print the version
        """;

    /// <summary>The exit code, or null when the arguments are not a command and the server should run.</summary>
    public static async Task<int?> RunAsync(string[] args, TextReader input, TextWriter output, TextWriter errors, CancellationToken cancellationToken = default)
    {
        // Settings such as --Mail:Port=8480 belong to the server.
        if (args.Length == 0 || args[0].StartsWith("--", StringComparison.Ordinal))
        {
            return null;
        }

        switch (args)
        {
            case ["health"]:
                return await HealthAsync(Configuration(), cancellationToken);
            case ["version"]:
                await output.WriteLineAsync(MailApplication.Version, cancellationToken);
                return 0;
            case ["reset-password", var email]:
                return await ResetPasswordAsync(Configuration(), email, input, output, errors, cancellationToken);
            case ["connect", var key]:
                return await PushCommands.ConnectAsync(Configuration(), key, output, errors, cancellationToken);
            case ["address"]:
                return await AddressAsync(Configuration(), output, errors, cancellationToken);
            case ["backup"] or ["backups"] or ["recovery-key"] or ["restore", _]:
                return await BackupCommands.RunAsync(Configuration(), args, input, output, errors, cancellationToken);
            default:
                await errors.WriteLineAsync(Usage, cancellationToken);
                return 2;
        }
    }

    internal static async Task<int> ResetPasswordAsync(
        IConfiguration configuration, string email, TextReader input, TextWriter output, TextWriter errors, CancellationToken cancellationToken)
    {
        var services = new ServiceCollection();
        services.AddSingleton(configuration);
        services.AddLogging();
        services.AddMailData();
        services.AddScoped<Sessions>();
        await using var provider = services.BuildServiceProvider();
        await using var scope = provider.CreateAsyncScope();

        if (!File.Exists(provider.GetRequiredService<MailPaths>().Database))
        {
            await errors.WriteLineAsync("There is no mail database here yet.", cancellationToken);
            return 1;
        }

        var users = scope.ServiceProvider.GetRequiredService<UserManager<MailUser>>();
        if (EmailAddress.Parse(email) is not { } address || await users.FindByEmailAsync(address.ToString()) is not { } user)
        {
            await errors.WriteLineAsync($"Nobody here has the address {email}.", cancellationToken);
            return 1;
        }

        var password = (await input.ReadLineAsync(cancellationToken))?.TrimEnd('\r') ?? string.Empty;
        foreach (var validator in users.PasswordValidators)
        {
            var valid = await validator.ValidateAsync(users, user, password);
            if (!valid.Succeeded)
            {
                await errors.WriteLineAsync(string.Join(Environment.NewLine, valid.Errors.Select(error => error.Description)), cancellationToken);
                return 1;
            }
        }

        // While it was typed the account may have changed, and a change on top of an old copy is refused.
        await scope.ServiceProvider.GetRequiredService<MailDbContext>().Entry(user).ReloadAsync(cancellationToken);

        // Somebody who lost the phone with their codes on it lost the password along with it often
        // enough, so both go at once.
        user.PasswordHash = users.PasswordHasher.HashPassword(user, password);
        user.TwoFactorEnabled = false;
        user.MustChangePassword = false;
        user.DisabledAt = null;
        if (await users.UpdateAsync(user) is { Succeeded: false } refused)
        {
            await errors.WriteLineAsync($"Nothing was changed: {string.Join(' ', refused.Errors.Select(error => error.Description))} Try again.", cancellationToken);
            return 1;
        }

        await scope.ServiceProvider.GetRequiredService<Sessions>().EndAsync(user.Id, only: null, except: null, cancellationToken);
        await provider.GetRequiredService<AuditLog>().AppendAsync(
            new AuditEntry("console.resetPassword", AuditResults.Success, Target: user.Email), cancellationToken);
        await output.WriteLineAsync($"{user.Email} has a new password. Two-factor is off and every session has ended.", cancellationToken);
        return 0;
    }

    /// <summary>The address of its own, or the temporary one while it has none.</summary>
    internal static async Task<int> AddressAsync(IConfiguration configuration, TextWriter output, TextWriter errors, CancellationToken cancellationToken)
    {
        await using var provider = new ServiceCollection().AddSingleton(configuration).AddLogging().AddMailData().BuildServiceProvider();
        var paths = provider.GetRequiredService<MailPaths>();
        if (!File.Exists(paths.Database))
        {
            await errors.WriteLineAsync(BackupCommands.NoDatabase, cancellationToken);
            return 1;
        }

        await using var db = await provider.GetRequiredService<IDbContextFactory<MailDbContext>>().CreateDbContextAsync(cancellationToken);
        if (await Cloudflare.TemporaryAddress.ReadAsync(db, paths, cancellationToken) is not { } address)
        {
            await errors.WriteLineAsync("The server has no address yet.", cancellationToken);
            return 1;
        }

        await output.WriteLineAsync(address, cancellationToken);
        return 0;
    }

    internal static async Task<int> HealthAsync(IConfiguration configuration, CancellationToken cancellationToken)
    {
        using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        try
        {
            var address = string.Create(CultureInfo.InvariantCulture, $"http://127.0.0.1:{MailApplication.PortOf(configuration)}{MailApplication.HealthPath}");
            using var response = await client.GetAsync(new Uri(address), cancellationToken);
            return response.IsSuccessStatusCode ? 0 : 1;
        }
        catch (Exception error) when (error is HttpRequestException or TaskCanceledException)
        {
            return 1;
        }
    }

    private static IConfigurationRoot Configuration() =>
        new ConfigurationBuilder().AddEnvironmentVariables().Build();
}
