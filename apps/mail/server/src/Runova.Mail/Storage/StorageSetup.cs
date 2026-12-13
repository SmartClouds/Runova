namespace Runova.Mail.Storage;

internal static class StorageSetup
{
    /// <summary>
    /// The mail files on Garage, from <c>Mail:Garage</c>. Read when first needed, so the command line
    /// and the tools work without it and a server without it says so when it takes mail.
    /// </summary>
    public static IServiceCollection AddMailFiles(this IServiceCollection services)
    {
        services.AddSingleton<IObjectStore>(provider => new GarageObjectStore(OptionsFrom(provider.GetRequiredService<IConfiguration>())));
        services.AddSingleton<MailFiles>();
        return services;
    }

    internal static GarageOptions OptionsFrom(IConfiguration configuration)
    {
        var section = configuration.GetSection(GarageOptions.Section);
        string Required(string name) => section[name] is { Length: > 0 } value
            ? value
            : throw new ObjectStoreUnavailableException($"{GarageOptions.Section}:{name} is not set, so the server has nowhere to keep mail.");
        var options = new GarageOptions
        {
            Endpoint = new Uri(Required(nameof(GarageOptions.Endpoint))),
            AccessKey = Required(nameof(GarageOptions.AccessKey)),
            SecretKey = Required(nameof(GarageOptions.SecretKey)),
        };
        return options with
        {
            Bucket = section[nameof(GarageOptions.Bucket)] ?? options.Bucket,
            Region = section[nameof(GarageOptions.Region)] ?? options.Region,
        };
    }
}
