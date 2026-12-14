namespace Runova.Mail.Hosting;

/// <summary>Where the server keeps its state: one folder, the container's only volume.</summary>
internal sealed class MailPaths(IConfiguration configuration)
{
    public const string DataDirectoryKey = "Mail:DataDirectory";

    private const string ContainerDataDirectory = "/data";

    public string DataDirectory { get; } = Resolve(configuration);

    public string Database => Data.MailDatabase.PathIn(DataDirectory);

    public string Backups => Path.Combine(DataDirectory, "backups");

    /// <summary>Holds the database from before an update, until the new version runs.</summary>
    public string UnfinishedUpdate => Path.Combine(DataDirectory, "unfinished-update");

    public string Keys => Path.Combine(DataDirectory, "keys");

    private static string Resolve(IConfiguration configuration)
    {
        if (configuration[DataDirectoryKey] is { Length: > 0 } configured)
        {
            return Path.GetFullPath(configured);
        }

        return OperatingSystem.IsLinux()
            ? ContainerDataDirectory
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Runova", "Mail");
    }
}
