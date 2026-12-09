using Microsoft.Extensions.Logging.Abstractions;
using Runova.ServerCore.Blocklists;
using Runova.ServerCore.Nginx;
using Runova.ServerCore.Tests.Nginx;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Blocklists;

/// <summary>
/// T039: the shared lists go to lists.conf, a second include of the geo map blocked.conf feeds, so
/// a list update never touches a block made by hand or by auto-block. Writing it is checked with
/// nginx -t and reloaded, and the old file goes back when nginx refuses either; nginx keeps running
/// on the old lists.
/// </summary>
public sealed class ListsFileTests : IDisposable
{
    private readonly NginxKit _kit = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    private ListsFile Lists => new(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<ListsFile>.Instance);

    private BlockList Blocks => new(_kit.Control, _kit.Applier, NginxKit.Ubuntu, NullLogger<BlockList>.Instance);

    public void Dispose() => _kit.Dispose();

    [Fact]
    public void The_geo_map_reads_the_lists_after_the_blocked_addresses()
    {
        var http = NginxRenderer.Render(NginxConfiguration.Empty, NginxLayout.Debian, UpstreamPolicy.Default, release: 3).Files.Single(f => f.Path == NginxRenderer.HttpFile).Content;

        Assert.Equal("/etc/nginx/runova/lists.conf", NginxLayout.Debian.ListsFile);
        Assert.Contains("geo $runova_blocked {\n    default 0;\n    include /etc/nginx/runova/blocked.conf;\n    include /etc/nginx/runova/lists.conf;\n}\n", http, StringComparison.Ordinal);
    }

    [Fact]
    public void The_lists_file_has_each_network_once_in_order_under_a_header_of_its_own()
    {
        var text = ListsFile.Render(["45.148.10.0/24", "1.10.16.0/20", "2a06:4880::/32", "1.10.16.0/20"]);

        Assert.Equal("# Managed by Runova. Addresses from shared blocklists (Security, Blocklists); nginx answers them with nothing.\n1.10.16.0/20 1;\n2a06:4880::/32 1;\n45.148.10.0/24 1;\n", text);
    }

    [Fact]
    public async Task Setting_up_nginx_leaves_an_empty_lists_file_so_nginx_can_load()
    {
        await _kit.SetUpAsync();

        Assert.Equal(ListsFile.Render([]), _kit.Machine.Text(_kit.Layout.ListsFile));
        Assert.True((await _kit.Control.TestAsync(Cancel)).Succeeded);
    }

    [Fact]
    public async Task An_apply_puts_the_lists_file_back_when_it_is_missing_and_never_replaces_one()
    {
        await _kit.SetUpAsync();
        _kit.Machine.Remove(_kit.Layout.ListsFile);

        var first = await _kit.ApplyAsync(NginxConfiguration.Empty);
        _kit.Machine.WriteText(_kit.Layout.ListsFile, "45.148.10.81 1;\n");
        var second = await _kit.ApplyAsync(NginxConfiguration.Empty);

        Assert.True(first.Applied, first.Error + string.Join("; ", first.Problems));
        Assert.True(second.Applied, second.Error + string.Join("; ", second.Problems));
        Assert.Equal("45.148.10.81 1;\n", _kit.Machine.Text(_kit.Layout.ListsFile));
    }

    [Fact]
    public async Task Nginx_refuses_a_configuration_whose_lists_file_is_missing()
    {
        await _kit.SetUpAsync();
        _kit.Machine.Remove(_kit.Layout.ListsFile);

        var test = await _kit.Control.TestAsync(Cancel);

        Assert.False(test.Succeeded);
        Assert.Contains("lists.conf", test.StandardError, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Writing_the_lists_checks_them_reloads_and_leaves_the_blocked_file_and_the_release_alone()
    {
        await _kit.SetUpAsync();
        await Blocks.ApplyAsync(["203.0.113.7", "198.51.100.0/24"], Cancel);
        var blocked = _kit.Machine.Text(_kit.Layout.BlockListFile);
        var release = await _kit.Machine.ReadLinkAsync(_kit.Layout.CurrentLink, Cancel);
        var reloads = _kit.Machine.Reloads;

        var outcome = await Lists.ApplyAsync(["45.148.10.0/24", "2a06:4880::/32"], Cancel);

        Assert.True(outcome.Applied, outcome.Error);
        Assert.Equal(ListsFile.Render(["45.148.10.0/24", "2a06:4880::/32"]), _kit.Machine.Text(_kit.Layout.ListsFile));
        Assert.Equal(blocked, _kit.Machine.Text(_kit.Layout.BlockListFile));
        Assert.Equal(release, await _kit.Machine.ReadLinkAsync(_kit.Layout.CurrentLink, Cancel));
        Assert.Equal(reloads + 1, _kit.Machine.Reloads);
        Assert.Contains("nginx -t", _kit.Machine.Commands);
    }

    [Fact]
    public async Task The_same_lists_again_do_not_reload()
    {
        await _kit.SetUpAsync();
        await Lists.ApplyAsync(["45.148.10.0/24"], Cancel);
        var reloads = _kit.Machine.Reloads;

        var outcome = await Lists.ApplyAsync(["45.148.10.0/24"], Cancel);

        Assert.True(outcome.Applied);
        Assert.Equal(reloads, _kit.Machine.Reloads);
    }

    [Fact]
    public async Task When_nginx_t_fails_the_old_lists_go_back_and_nginx_keeps_running()
    {
        await _kit.SetUpAsync();
        await Lists.ApplyAsync(["45.148.10.0/24"], Cancel);
        var before = _kit.Machine.Text(_kit.Layout.ListsFile);
        var blocked = _kit.Machine.Text(_kit.Layout.BlockListFile);
        var reloads = _kit.Machine.Reloads;
        _kit.Machine.TestFailure = machine => machine.Text(_kit.Layout.ListsFile)!.Contains("80.94.95.0/24", StringComparison.Ordinal)
            ? "nginx: [emerg] could not build geo, you should increase geo_hash_max_size in /etc/nginx/runova/lists.conf:3"
            : null;

        var outcome = await Lists.ApplyAsync(["45.148.10.0/24", "80.94.95.0/24"], Cancel);

        Assert.False(outcome.Applied);
        Assert.Contains("geo", outcome.Error, StringComparison.Ordinal);
        Assert.Equal(before, _kit.Machine.Text(_kit.Layout.ListsFile));
        Assert.Equal(blocked, _kit.Machine.Text(_kit.Layout.BlockListFile));
        Assert.Equal(reloads, _kit.Machine.Reloads);
        Assert.True(_kit.Machine.Running);
        _kit.Machine.TestFailure = null;
        Assert.True((await _kit.Control.TestAsync(Cancel)).Succeeded);
    }

    [Fact]
    public async Task A_reload_nginx_refuses_puts_the_old_lists_back()
    {
        await _kit.SetUpAsync();
        _kit.Machine.ReloadFailure = _ => "2026/12/09 12:00:00 [emerg] 4100#4100: something went wrong";

        var outcome = await Lists.ApplyAsync(["45.148.10.0/24"], Cancel);

        Assert.False(outcome.Applied);
        Assert.Equal(ListsFile.Render([]), _kit.Machine.Text(_kit.Layout.ListsFile));
        Assert.True(_kit.Machine.Running);
    }

    [Fact]
    public async Task A_network_not_written_the_way_nginx_is_given_them_is_refused_before_anything_is_written()
    {
        await _kit.SetUpAsync();

        var outcome = await Lists.ApplyAsync(["45.148.10.81/24"], Cancel);

        Assert.False(outcome.Applied);
        Assert.Equal(ListsFile.Render([]), _kit.Machine.Text(_kit.Layout.ListsFile));
    }

    [Fact]
    public async Task Nginx_reads_the_lists_once_its_release_includes_them()
    {
        await _kit.SetUpAsync();

        Assert.True(await Lists.IncludedAsync(Cancel));
    }

    [Fact]
    public async Task A_release_from_before_the_lists_does_not_read_them_until_the_next_apply()
    {
        await _kit.SetUpAsync();
        var current = await _kit.Control.CurrentReleaseAsync(_kit.Layout, Cancel);
        var path = $"{_kit.Layout.ReleaseDirectory(current!.Value)}/{NginxRenderer.HttpFile}";
        _kit.Machine.WriteText(path, _kit.Machine.Text(path)!.Replace($"    include {_kit.Layout.ListsFile};\n", string.Empty, StringComparison.Ordinal));

        Assert.False(await Lists.IncludedAsync(Cancel));

        await _kit.ApplyAsync(NginxConfiguration.Empty);
        Assert.True(await Lists.IncludedAsync(Cancel));
    }

    [Fact]
    public async Task Before_nginx_is_set_up_the_lists_are_only_written_and_not_read()
    {
        using var kit = new NginxKit(installed: false);
        var lists = new ListsFile(kit.Control, kit.Applier, NginxKit.Ubuntu, NullLogger<ListsFile>.Instance);

        var outcome = await lists.ApplyAsync(["45.148.10.0/24"], Cancel);

        Assert.True(outcome.Applied, outcome.Error);
        Assert.Equal(ListsFile.Render(["45.148.10.0/24"]), kit.Machine.Text(kit.Layout.ListsFile));
        Assert.DoesNotContain("nginx -s reload", kit.Machine.Commands);
        Assert.False(await lists.IncludedAsync(Cancel));
    }
}
