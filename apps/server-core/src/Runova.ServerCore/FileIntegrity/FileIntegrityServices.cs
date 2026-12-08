using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>What the hub's Files card methods use (T032).</summary>
internal sealed record FileIntegrityServices(SiteFiles Files, FileCheckJobs Jobs);

internal static class FileIntegrityRegistration
{
    /// <summary>
    /// The file check (T032). The manifests are written by the stacks' deploy job, registered with
    /// them; this adds the check, its jobs, the hourly round and the web shell trigger.
    /// </summary>
    public static IServiceCollection AddCoreFileIntegrity(this IServiceCollection services)
    {
        ArgumentNullException.ThrowIfNull(services);
        services.TryAddSingleton(new FileIntegrityOptions());
        services.AddSingleton<SiteReleases>();
        services.AddSingleton<FileChecker>();
        services.AddSingleton<SiteFiles>();
        services.AddSingleton<FileCheckJobs>();
        services.AddSingleton<FileIntegrityServices>();
        services.AddSingleton<FileIntegrityScheduler>();
        services.AddHostedService(provider => provider.GetRequiredService<FileIntegrityScheduler>());
        return services;
    }
}
