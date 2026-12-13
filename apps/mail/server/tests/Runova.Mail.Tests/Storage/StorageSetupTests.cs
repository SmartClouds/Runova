using Microsoft.Extensions.Configuration;
using Runova.Mail.Storage;

namespace Runova.Mail.Tests.Storage;

public sealed class StorageSetupTests
{
    private static GarageOptions Read(params (string Name, string Value)[] settings) => StorageSetup.OptionsFrom(new ConfigurationBuilder()
        .AddInMemoryCollection(settings.Select(s => KeyValuePair.Create<string, string?>("Mail:Garage:" + s.Name, s.Value)))
        .Build());

    [Fact]
    public void The_installer_names_the_store_and_its_keys()
    {
        var options = Read(("Endpoint", "http://garage:3900"), ("AccessKey", "GK1"), ("SecretKey", "secret"));

        Assert.Equal(new Uri("http://garage:3900"), options.Endpoint);
        Assert.Equal(("GK1", "secret"), (options.AccessKey, options.SecretKey));
        Assert.Equal(("runova-mail", "garage"), (options.Bucket, options.Region));
    }

    [Fact]
    public void The_bucket_and_region_can_be_others()
    {
        var options = Read(("Endpoint", "http://garage:3900"), ("AccessKey", "GK1"), ("SecretKey", "s"), ("Bucket", "post"), ("Region", "eu"));

        Assert.Equal(("post", "eu"), (options.Bucket, options.Region));
    }

    [Theory]
    [InlineData("Endpoint")]
    [InlineData("AccessKey")]
    [InlineData("SecretKey")]
    public void What_is_missing_is_named(string missing)
    {
        (string Name, string Value)[] all = [("Endpoint", "http://garage:3900"), ("AccessKey", "GK1"), ("SecretKey", "s")];

        var refused = Assert.Throws<ObjectStoreUnavailableException>(() => Read([.. all.Where(s => s.Name != missing)]));

        Assert.Contains("Mail:Garage:" + missing, refused.Message, StringComparison.Ordinal);
    }
}
