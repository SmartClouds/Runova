using Runova.Mail.Hosting;
using Runova.Mail.Push;

namespace Runova.Mail.Cli;

/// <summary>
/// Connecting the server to a Runova account from the command line, which is how the installer does it.
/// The running server finds the connection in the database.
/// </summary>
internal static class PushCommands
{
    /// <param name="configuration">Where the data is.</param>
    /// <param name="key">What the owner made on their account page.</param>
    /// <param name="output">What was done.</param>
    /// <param name="errors">What went wrong.</param>
    /// <param name="cancellationToken">Stops it.</param>
    /// <param name="change">For a test, which has an answer of its own.</param>
    /// <returns>The exit code.</returns>
    internal static async Task<int> ConnectAsync(
        IConfiguration configuration, string key, TextWriter output, TextWriter errors, CancellationToken cancellationToken, Action<IServiceCollection>? change = null)
    {
        var services = new ServiceCollection();
        services.AddSingleton(configuration);
        services.AddLogging();
        services.AddMailData();
        change?.Invoke(services);
        await using var provider = services.BuildServiceProvider();
        if (!File.Exists(provider.GetRequiredService<MailPaths>().Database))
        {
            await errors.WriteLineAsync(BackupCommands.NoDatabase, cancellationToken);
            return 1;
        }

        var result = await provider.GetRequiredService<PushConnection>().ConnectAsync(key, actor: null, cancellationToken);
        if (!result.Done)
        {
            await errors.WriteLineAsync(result.Detail, cancellationToken);
            return 1;
        }

        await output.WriteLineAsync("Connected to Runova. The mail app can show notifications now.", cancellationToken);
        return 0;
    }
}
