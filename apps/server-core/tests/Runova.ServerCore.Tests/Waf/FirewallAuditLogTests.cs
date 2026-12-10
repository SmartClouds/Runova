using Runova.ServerCore.Nginx;
using Runova.ServerCore.Waf;

namespace Runova.ServerCore.Tests.Waf;

/// <summary>
/// Reading the firewall's audit log as ModSecurity appends to it (T041): from its end when the core
/// starts, from its start when it appears later, whole lines only, and cut back to nothing once
/// everything in it was read and it passed its cap.
/// </summary>
public sealed class FirewallAuditLogTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private static readonly string _path = NginxLayout.Debian.FirewallAuditLog;

    private readonly SimulatedNginxMachine _nginx = new();

    private static string Line(string site = "shop", string request = "6ba28d50e0f9ed208ed76e7b56e84430", string uri = "/?q=1") =>
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "Fixtures", "waf", "debian-13-detect.json")).TrimEnd('\n')
            .Replace("site1-6ba28d50e0f9ed208ed76e7b56e84430", site + "-" + request, StringComparison.Ordinal)
            .Replace("/?id=1%27%20OR%20%271%27=%271", uri, StringComparison.Ordinal) + "\n";

    private FirewallAuditLog Log(long truncateAt = FirewallAuditLog.DefaultTruncateAt, int chunk = FirewallAuditLog.DefaultChunk) =>
        new(_nginx, NginxLayout.Debian, truncateAt, chunk);

    [Fact]
    public async Task What_the_log_held_when_the_core_started_is_left_and_new_lines_are_read()
    {
        _nginx.WriteText(_path, Line(uri: "/old"));
        var log = Log();

        Assert.Empty(await log.ReadAsync(Cancel));
        _nginx.AppendText(_path, Line(uri: "/new"));

        Assert.Equal(["/new"], (await log.ReadAsync(Cancel)).Select(f => f.Uri));
        Assert.Empty(await log.ReadAsync(Cancel));
    }

    [Fact]
    public async Task A_log_that_appears_after_the_start_is_read_from_its_first_line()
    {
        var log = Log();
        Assert.Empty(await log.ReadAsync(Cancel));

        _nginx.WriteText(_path, Line(uri: "/a") + Line(uri: "/b"));

        Assert.Equal(["/a", "/b"], (await log.ReadAsync(Cancel)).Select(f => f.Uri));
    }

    [Fact]
    public async Task A_line_still_being_written_waits_for_its_end()
    {
        var log = Log();
        await log.ReadAsync(Cancel);
        var line = Line(uri: "/half");

        _nginx.WriteText(_path, line[..100]);
        Assert.Empty(await log.ReadAsync(Cancel));
        _nginx.AppendText(_path, line[100..]);

        Assert.Equal(["/half"], (await log.ReadAsync(Cancel)).Select(f => f.Uri));
    }

    [Fact]
    public async Task Lines_that_are_not_entries_are_skipped_and_counted()
    {
        var log = Log();
        await log.ReadAsync(Cancel);

        _nginx.WriteText(_path, "garbage\n{\"transaction\":{}}\n" + Line(uri: "/ok") + "\n");

        Assert.Equal(["/ok"], (await log.ReadAsync(Cancel)).Select(f => f.Uri));
        Assert.Equal(2, log.BadLines);
    }

    [Fact]
    public async Task A_line_longer_than_a_chunk_is_skipped_whole_and_the_next_one_read()
    {
        var log = Log(chunk: 4096);
        await log.ReadAsync(Cancel);

        _nginx.WriteText(_path, new string('x', 10_000) + "\n" + Line(uri: "/after"));

        var found = new List<FirewallFinding>();
        for (var i = 0; i < 5; i++)
        {
            found.AddRange(await log.ReadAsync(Cancel));
        }

        Assert.Equal(["/after"], found.Select(f => f.Uri));
    }

    [Fact]
    public async Task At_most_the_budget_is_read_at_once_and_the_rest_next_time()
    {
        var log = Log(chunk: 4096);
        await log.ReadAsync(Cancel);
        _nginx.WriteText(_path, string.Concat(Enumerable.Range(0, 200).Select(i => Line(uri: "/" + i))));

        var first = await log.ReadAsync(Cancel);
        var all = first.ToList();
        for (var i = 0; i < 200 && all.Count < 200; i++)
        {
            all.AddRange(await log.ReadAsync(Cancel));
        }

        Assert.InRange(first.Count, 1, 199);
        Assert.Equal(Enumerable.Range(0, 200).Select(i => "/" + i), all.Select(f => f.Uri));
    }

    [Fact]
    public async Task A_log_cut_back_by_someone_else_is_read_again_from_its_start()
    {
        _nginx.WriteText(_path, Line(uri: "/a") + Line(uri: "/b") + Line(uri: "/c"));
        var log = Log();
        await log.ReadAsync(Cancel);

        _nginx.WriteText(_path, Line(uri: "/fresh"));

        Assert.Equal(["/fresh"], (await log.ReadAsync(Cancel)).Select(f => f.Uri));
    }

    [Fact]
    public async Task Once_read_to_its_end_past_the_cap_the_log_is_emptied_in_place()
    {
        var log = Log(truncateAt: 2000);
        await log.ReadAsync(Cancel);
        _nginx.WriteText(_path, Line(uri: "/a") + Line(uri: "/b"));

        Assert.Equal(2, (await log.ReadAsync(Cancel)).Count);

        Assert.Contains($"truncate -s 0 {_path}", _nginx.Commands);
        Assert.Equal(string.Empty, _nginx.Text(_path));
        _nginx.AppendText(_path, Line(uri: "/c"));
        Assert.Equal(["/c"], (await log.ReadAsync(Cancel)).Select(f => f.Uri));
    }

    [Fact]
    public async Task Under_the_cap_the_log_is_left_alone()
    {
        var log = Log();
        await log.ReadAsync(Cancel);
        _nginx.WriteText(_path, Line(uri: "/a"));

        await log.ReadAsync(Cancel);

        Assert.DoesNotContain(_nginx.Commands, c => c.StartsWith("truncate", StringComparison.Ordinal));
    }
}
