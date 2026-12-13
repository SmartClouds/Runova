using Runova.Mail.Cloudflare;

namespace Runova.Mail.Tests.Cloudflare;

/// <summary>A domain may have one SPF record. With two, every check of it fails.</summary>
public sealed class SpfRecordTests
{
    private const string Include = "include:_spf.mx.cloudflare.net";

    [Theory]
    [InlineData("v=spf1 -all", true)]
    [InlineData("V=SPF1 a mx ~all", true)]
    [InlineData("v=spf1", true)]
    [InlineData("v=spf10 -all", false)]
    [InlineData("google-site-verification=v=spf1", false)]
    [InlineData("", false)]
    public void It_is_known_by_its_start(string content, bool isOne) => Assert.Equal(isOne, SpfRecord.Is(content));

    [Theory]
    [InlineData("v=spf1 include:_spf.google.com -all|v=spf1 include:_spf.mx.cloudflare.net ~all", "v=spf1 include:_spf.google.com include:_spf.mx.cloudflare.net -all")]
    [InlineData("v=spf1 a  mx ip4:192.0.2.1 ?all|v=spf1 mx ~all", "v=spf1 a mx ip4:192.0.2.1 ?all")]
    [InlineData("v=spf1 mx|v=spf1 a", "v=spf1 mx a ~all")]
    [InlineData("v=spf1 redirect=_spf.example.net|v=spf1 mx ~all", "v=spf1 include:_spf.example.net mx ~all")]
    public void Two_become_one_that_allows_what_both_did(string records, string expected) =>
        Assert.Equal(expected, SpfRecord.Merge(records.Split('|')));

    /// <summary>The person's own choice of what happens to everybody else stays.</summary>
    [Theory]
    [InlineData("v=spf1 mx -all", "v=spf1 mx include:_spf.mx.cloudflare.net -all")]
    [InlineData("v=spf1 INCLUDE:_spf.mx.cloudflare.net ~all", "v=spf1 INCLUDE:_spf.mx.cloudflare.net ~all")]
    [InlineData("v=spf1 redirect=_spf.example.net", "v=spf1 include:_spf.example.net include:_spf.mx.cloudflare.net ~all")]
    public void Adding_to_one_keeps_the_rest(string record, string expected) => Assert.Equal(expected, SpfRecord.With(record, Include));

    [Theory]
    [InlineData("v=spf1 mx include:_spf.mx.cloudflare.net -all", "v=spf1 mx -all")]
    [InlineData("v=spf1 include:_spf.mx.cloudflare.net ~all", null)]
    [InlineData("v=spf1 mx -all", "v=spf1 mx -all")]
    public void Taking_out_leaves_the_rest_or_nothing(string record, string? expected) => Assert.Equal(expected, SpfRecord.Without(record, Include));
}
