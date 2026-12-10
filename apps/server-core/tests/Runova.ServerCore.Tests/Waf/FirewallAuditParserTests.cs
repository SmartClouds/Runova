using System.Text;
using System.Text.Json.Nodes;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.Tests.Waf;

/// <summary>
/// The firewall's audit log (T041) is written by ModSecurity from what visitors sent, so every
/// line is hostile: the parser reads bytes, takes only what it needs, caps every field, turns
/// control characters and broken UTF-8 into U+FFFD, and drops whatever does not look exactly like
/// an entry of ours. The fixtures are real lines from the spike (Debian 13 and Rocky 9).
/// </summary>
public sealed class FirewallAuditParserTests
{
    private const string RequestId = "6ba28d50e0f9ed208ed76e7b56e84430";

    private static string Fixture(string name) =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "waf", name + ".json")).TrimEnd('\n');

    private static FirewallFinding? Parse(string line) => FirewallAuditParser.Parse(Encoding.UTF8.GetBytes(line));

    private static FirewallFinding Parsed(string line) => Parse(line) ?? throw new Xunit.Sdk.XunitException("The line was dropped: " + line);

    /// <summary>A Debian detect-only line with one part replaced.</summary>
    private static string With(Action<JsonObject> change)
    {
        var json = JsonNode.Parse(Fixture("debian-13-detect"))!.AsObject();
        change(json);
        return json.ToJsonString();
    }

    private static JsonObject Transaction(JsonObject json) => json["transaction"]!.AsObject();

    [Fact]
    public void A_detect_only_line_gives_the_site_the_request_and_the_rule_in_its_own_words()
    {
        var finding = Parsed(Fixture("debian-13-detect"));

        Assert.Equal("site1", finding.SiteId);
        Assert.Equal(RequestId, finding.RequestId);
        Assert.Equal("127.0.0.1", finding.Address);
        Assert.Equal("GET", finding.Method);
        Assert.Equal("/?id=1%27%20OR%20%271%27=%271", finding.Uri);
        Assert.Equal("/", finding.Path);
        Assert.Equal("site1.test", finding.Host);
        Assert.Equal("curl/8.14.1", finding.UserAgent);
        Assert.Equal(200, finding.Status);
        Assert.False(finding.EngineBlocks);
        Assert.True(finding.WouldBlock);
        Assert.False(finding.Blocked);
        Assert.Equal(5, finding.AnomalyScore);
        var rule = Assert.Single(finding.Rules);
        Assert.Equal(942100, rule.RuleId);
        Assert.Equal("SQL Injection Attack Detected via libinjection", rule.Message);
        Assert.Equal("Matched Data: s&sos found within ARGS:id: 1' OR '1'='1", rule.Data);
        Assert.Equal(1, rule.Paranoia);
    }

    [Theory]
    [InlineData("debian-13-block")]
    [InlineData("rocky-9-block")]
    public void A_block_line_says_the_request_was_refused_with_or_without_the_interrupted_flag(string fixture)
    {
        var finding = Parsed(Fixture(fixture));

        Assert.True(finding.EngineBlocks);
        Assert.True(finding.Blocked);
        Assert.Equal(403, finding.Status);
        Assert.Equal(942100, Assert.Single(finding.Rules).RuleId);
    }

    [Fact]
    public void Rockys_detect_only_line_reads_the_same_as_debians()
    {
        var finding = Parsed(Fixture("rocky-9-detect"));

        Assert.Equal(("site1", "127.0.0.1", 200, false, true), (finding.SiteId, finding.Address, finding.Status, finding.Blocked, finding.WouldBlock));
    }

    [Fact]
    public void Raw_invalid_utf8_in_a_header_becomes_replacement_characters()
    {
        var line = Fixture("debian-13-detect").Replace("\"curl/8.14.1\"", "\"agent-\u0001X\"", StringComparison.Ordinal);
        var bytes = Encoding.UTF8.GetBytes(line);
        var at = Array.IndexOf(bytes, (byte)0x01);
        Assert.True(at > 0);
        bytes[at] = 0xff;

        var finding = FirewallAuditParser.Parse(bytes);

        Assert.NotNull(finding);
        Assert.Equal("agent-�X", finding.UserAgent);
    }

    [Fact]
    public void Json_breakers_inside_a_header_stay_text_and_add_no_rule()
    {
        var line = With(json => Transaction(json)["request"]!["headers"]!["User-Agent"] = "\"},{\"ruleId\":\"942999\"}],\"x\":{\"a\":\"");

        var finding = Parsed(line);

        Assert.Equal("\"},{\"ruleId\":\"942999\"}],\"x\":{\"a\":\"", finding.UserAgent);
        Assert.Equal([942100], finding.Rules.Select(r => r.RuleId));
    }

    [Fact]
    public void Escaped_bytes_written_as_text_stay_text()
    {
        var line = With(json => Transaction(json)["request"]!["headers"]!["User-Agent"] = "\\xff\\xfe \\x01");

        Assert.Equal("\\xff\\xfe \\x01", Parsed(line).UserAgent);
    }

    [Fact]
    public void Control_characters_and_terminal_escapes_become_replacement_characters()
    {
        var line = With(json =>
        {
            Transaction(json)["request"]!["headers"]!["User-Agent"] = "a\u001b[31mred\u0000\u007f\r\nb";
            Transaction(json)["request"]!["uri"] = "/x\u001b]0;title\u0007?q=1";
        });

        var finding = Parsed(line);

        Assert.Equal("a�[31mred����b", finding.UserAgent);
        Assert.Equal("/x�]0;title�?q=1", finding.Uri);
        Assert.Equal("/x�]0;title�", finding.Path);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not json")]
    [InlineData("[1,2,3]")]
    [InlineData("{}")]
    [InlineData("{\"transaction\":null}")]
    [InlineData("{\"transaction\":{\"client_ip\":\"1.2.3.4\"")]
    public void Anything_that_is_not_one_of_its_entries_is_dropped(string line)
    {
        Assert.Null(Parse(line));
    }

    [Fact]
    public void A_line_cut_short_is_dropped()
    {
        var line = Fixture("debian-13-detect");

        Assert.Null(Parse(line[..(line.Length / 2)]));
    }

    [Fact]
    public void A_line_over_the_cap_is_dropped_without_being_parsed()
    {
        var line = With(json => Transaction(json)["request"]!["headers"]!["X-Big"] = new string('a', FirewallAuditParser.MaxLineBytes));

        Assert.Null(Parse(line));
    }

    [Fact]
    public void Deep_nesting_is_dropped()
    {
        var deep = new string('[', 200) + new string(']', 200);
        var line = Fixture("debian-13-detect").Replace("\"Accept\":\"*/*\"", "\"Accept\":" + deep, StringComparison.Ordinal);

        Assert.Null(Parse(line));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("site1")]
    [InlineData("Site1-6ba28d50e0f9ed208ed76e7b56e84430")]
    [InlineData("site1-6ba28d50e0f9ed208ed76e7b56e8443")]
    [InlineData("site1-6BA28D50E0F9ED208ED76E7B56E84430")]
    [InlineData("../x-6ba28d50e0f9ed208ed76e7b56e84430")]
    [InlineData("-6ba28d50e0f9ed208ed76e7b56e84430")]
    [InlineData("a b-6ba28d50e0f9ed208ed76e7b56e84430")]
    [InlineData("176531826442.123456")]
    public void An_entry_not_named_by_one_of_our_sites_is_dropped(string? uniqueId)
    {
        var line = With(json => Transaction(json)["unique_id"] = uniqueId);

        Assert.Null(Parse(line));
    }

    [Fact]
    public void A_site_id_with_hyphens_keeps_them()
    {
        var line = With(json => Transaction(json)["unique_id"] = "my-shop-2-" + RequestId);

        Assert.Equal("my-shop-2", Parsed(line).SiteId);
    }

    [Theory]
    [InlineData("1.2.3.4; rm -rf /")]
    [InlineData("")]
    [InlineData("999.1.1.1")]
    public void An_entry_without_a_real_client_address_is_dropped(string address)
    {
        Assert.Null(Parse(With(json => Transaction(json)["client_ip"] = address)));
    }

    [Fact]
    public void An_ipv6_client_address_is_written_the_usual_way()
    {
        Assert.Equal("2001:db8::1", Parsed(With(json => Transaction(json)["client_ip"] = "2001:0db8:0000::0001")).Address);
    }

    [Theory]
    [InlineData("get")]
    [InlineData("GET\u0000X")]
    [InlineData("ABCDEFGHIJKLMNOPQ")]
    [InlineData("")]
    public void A_method_that_is_not_a_plain_word_reads_as_other(string method)
    {
        Assert.Equal("OTHER", Parsed(With(json => Transaction(json)["request"]!["method"] = method)).Method);
    }

    [Fact]
    public void Messages_without_a_usable_rule_id_are_skipped_and_an_entry_left_with_none_is_dropped()
    {
        var some = With(json =>
        {
            var messages = json["transaction"]!["messages"]!.AsArray();
            messages.Add(new JsonObject { ["message"] = "x", ["details"] = new JsonObject { ["ruleId"] = "abc" } });
            messages.Add(new JsonObject { ["message"] = "y", ["details"] = new JsonObject { ["ruleId"] = "99999999999" } });
            messages.Add(new JsonObject { ["message"] = "z" });
            messages.Add(JsonValue.Create(7));
        });
        var none = With(json => json["transaction"]!["messages"] = new JsonArray(new JsonObject { ["message"] = "x", ["details"] = new JsonObject { ["ruleId"] = "abc" } }));

        Assert.Equal([942100], Parsed(some).Rules.Select(r => r.RuleId));
        Assert.Null(Parse(none));
    }

    [Fact]
    public void At_most_twenty_rules_are_kept()
    {
        var line = With(json =>
        {
            var messages = new JsonArray();
            for (var i = 0; i < 1000; i++)
            {
                messages.Add(new JsonObject { ["message"] = "m", ["details"] = new JsonObject { ["ruleId"] = (941000 + i).ToString(System.Globalization.CultureInfo.InvariantCulture) } });
            }

            json["transaction"]!["messages"] = messages;
        });

        Assert.Equal(FirewallAuditParser.MaxRules, Parsed(line).Rules.Count);
    }

    [Fact]
    public void Long_fields_are_cut_with_an_ellipsis()
    {
        var line = With(json =>
        {
            Transaction(json)["request"]!["uri"] = "/" + new string('u', 5000);
            Transaction(json)["request"]!["headers"]!["User-Agent"] = new string('a', 5000);
            json["transaction"]!["messages"]![0]!["details"]!["data"] = new string('d', 5000);
            json["transaction"]!["messages"]![0]!["message"] = new string('m', 5000);
        });

        var finding = Parsed(line);

        Assert.Equal(FirewallAuditParser.MaxUriLength, finding.Uri.Length);
        Assert.EndsWith("…", finding.Uri, StringComparison.Ordinal);
        Assert.Equal(FirewallAuditParser.MaxHeaderLength, finding.UserAgent!.Length);
        Assert.Equal(FirewallAuditParser.MaxDataLength, finding.Rules[0].Data!.Length);
        Assert.Equal(FirewallAuditParser.MaxMessageLength, finding.Rules[0].Message.Length);
    }

    [Fact]
    public void Header_values_given_as_lists_are_joined()
    {
        var line = With(json => Transaction(json)["request"]!["headers"]!["User-Agent"] = new JsonArray("one", "two"));

        Assert.Equal("one, two", Parsed(line).UserAgent);
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(1000)]
    public void A_status_outside_http_reads_as_zero(int status)
    {
        Assert.Equal(0, Parsed(With(json => Transaction(json)["response"]!["http_code"] = status)).Status);
    }

    [Fact]
    public void Only_the_inbound_score_rule_makes_a_detect_only_finding_one_that_would_have_been_blocked()
    {
        var below = With(json => json["transaction"]!["messages"]!.AsArray().RemoveAt(1));

        var finding = Parsed(below);

        Assert.False(finding.WouldBlock);
        Assert.Null(finding.AnomalyScore);
    }
}
