using System.Globalization;
using Runova.Mail.Backups;
using Runova.Mail.Hosting;
using Runova.Mail.Storage;

namespace Runova.Mail.Cli;

/// <summary>
/// Backups from the command line: before an update, and for when the server does not start any more.
/// The server can go on running meanwhile.
/// </summary>
internal static class BackupCommands
{
    public const string NoDatabase = "There is no mail database here yet.";

    /// <param name="configuration">Where the data is.</param>
    /// <param name="args">The command and what comes after it.</param>
    /// <param name="input">Where the recovery key is read from.</param>
    /// <param name="output">What was asked for.</param>
    /// <param name="errors">What went wrong.</param>
    /// <param name="cancellationToken">Stops it.</param>
    /// <param name="change">For a test, which has a store of its own.</param>
    /// <returns>The exit code.</returns>
    internal static async Task<int> RunAsync(
        IConfiguration configuration,
        string[] args,
        TextReader input,
        TextWriter output,
        TextWriter errors,
        CancellationToken cancellationToken,
        Action<IServiceCollection>? change = null)
    {
        var services = new ServiceCollection();
        services.AddSingleton(configuration);
        services.AddLogging();
        services.AddMailData();
        change?.Invoke(services);
        await using var provider = services.BuildServiceProvider();
        var snapshots = provider.GetRequiredService<Snapshots>();
        var hasDatabase = File.Exists(provider.GetRequiredService<MailPaths>().Database);
        try
        {
            switch (args)
            {
                case ["backup" or "recovery-key"] when !hasDatabase:
                    await errors.WriteLineAsync(NoDatabase, cancellationToken);
                    return 1;
                case ["backup"]:
                    using (var copy = await snapshots.CopyAsync(cancellationToken))
                    {
                        await output.WriteLineAsync((await snapshots.SealAsync(copy, cancellationToken)).Name, cancellationToken);
                    }

                    return 0;
                case ["backups"]:
                    foreach (var file in snapshots.List())
                    {
                        await output.WriteLineAsync(string.Create(CultureInfo.InvariantCulture, $"{file.Name}  {file.At.UtcDateTime:yyyy-MM-dd HH:mm} UTC  {file.Size / 1024d / 1024d:0.0} MB"), cancellationToken);
                    }

                    return 0;
                case ["recovery-key"]:
                    await output.WriteLineAsync(RecoveryKey.Format(await snapshots.KeyAsync(cancellationToken)), cancellationToken);
                    return 0;
                case ["restore", var name]:
                    return await RestoreAsync(provider, snapshots, hasDatabase, name, input, output, errors, cancellationToken);
                default:
                    await errors.WriteLineAsync(MailCommands.Usage, cancellationToken);
                    return 2;
            }
        }
        catch (Exception error) when (error is BackupException or RestoreException or ObjectStoreUnavailableException)
        {
            await errors.WriteLineAsync(error.Message, cancellationToken);
            return 1;
        }
    }

    private static async Task<int> RestoreAsync(
        IServiceProvider provider,
        Snapshots snapshots,
        bool hasDatabase,
        string name,
        TextReader input,
        TextWriter output,
        TextWriter errors,
        CancellationToken cancellationToken)
    {
        if ((snapshots.Find(name) ?? (File.Exists(name) ? name : null)) is not { } path)
        {
            await errors.WriteLineAsync($"There is no backup called {name}. \"runova-mail backups\" lists them.", cancellationToken);
            return 1;
        }

        var typed = (await input.ReadLineAsync(cancellationToken))?.Trim();
        var key = !string.IsNullOrEmpty(typed) ? RecoveryKey.Parse(typed)
            // A backup of this very server, whose key is still here.
            : hasDatabase ? await snapshots.KeyAsync(cancellationToken)
            : null;
        if (key is null)
        {
            await errors.WriteLineAsync("That is not a recovery key. Give the 54 letters and digits on standard input.", cancellationToken);
            return 1;
        }

        await using (var content = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
        {
            await provider.GetRequiredService<Restores>().StageAsync(content, key, place: null, allowMissing: false, progress: null, cancellationToken);
        }

        await output.WriteLineAsync("The backup is ready. Restart the server to put it in place. What is there now is kept in a folder called before-restore.", cancellationToken);
        return 0;
    }
}
