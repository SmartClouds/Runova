using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Tests.Traffic;

/// <summary>
/// T035: trap paths are matched on the path as nginx serves it (decoded, slashes merged, dot
/// segments resolved, and decoded once more for double encoding), in any case. An exact trap
/// matches that path with or without a trailing slash; a prefix trap matches the path and
/// everything under it, never a longer name that only starts the same.
/// </summary>
public sealed class TrapPathsTests
{
    [Theory]
    [InlineData("/wp-login.php")]
    [InlineData("/WP-Login.PHP")]
    [InlineData("/%77p-login.php")]
    [InlineData("/%2577p-login.php")]
    [InlineData("/wp-login%2Ephp")]
    [InlineData("//wp-login.php")]
    [InlineData("/./wp-login.php")]
    [InlineData("/blog/../wp-login.php")]
    [InlineData("/blog/%2E%2E/wp-login.php")]
    [InlineData("/../../wp-login.php")]
    [InlineData("/wp-login.php/")]
    public void An_exact_trap_matches_every_way_of_writing_its_path(string requested)
    {
        Assert.True(TrapPaths.Matches(requested, "/wp-login.php", prefix: false));
    }

    [Theory]
    [InlineData("/wp-login.php.bak")]
    [InlineData("/wp-login.phpx")]
    [InlineData("/blog/wp-login.php")]
    [InlineData("/wp-login.php/more")]
    [InlineData("/wp-login")]
    [InlineData("/")]
    public void An_exact_trap_matches_nothing_else(string requested)
    {
        Assert.False(TrapPaths.Matches(requested, "/wp-login.php", prefix: false));
    }

    [Theory]
    [InlineData("/wp-admin")]
    [InlineData("/wp-admin/")]
    [InlineData("/wp-admin/install.php")]
    [InlineData("/WP-ADMIN/Setup-Config.php")]
    [InlineData("/%77p-admin/x")]
    [InlineData("/%2577p-admin/x")]
    [InlineData("//wp-admin//x")]
    [InlineData("/x/../wp-admin/a/./b")]
    [InlineData("/wp-admin%2Finstall.php")]
    public void A_prefix_trap_matches_the_folder_and_everything_under_it(string requested)
    {
        Assert.True(TrapPaths.Matches(requested, "/wp-admin", prefix: true));
    }

    [Theory]
    [InlineData("/wp-admin-guide")]
    [InlineData("/wp-adminx/")]
    [InlineData("/blog/wp-admin/")]
    [InlineData("/wp-admin/../index.php")]
    [InlineData("/wp")]
    public void A_prefix_trap_never_catches_a_longer_name_or_another_folder(string requested)
    {
        Assert.False(TrapPaths.Matches(requested, "/wp-admin", prefix: true));
    }

    [Theory]
    [InlineData("/WP-Login.php", "/wp-login.php")]
    [InlineData("/phpmyadmin/", "/phpmyadmin")]
    [InlineData("//a//b/", "/a/b")]
    [InlineData("/a/./b/../c", "/a/c")]
    [InlineData("/%2Egit/config", "/.git/config")]
    [InlineData("  /.git/config  ", "/.git/config")]
    public void A_trap_is_stored_the_way_it_is_matched(string written, string stored)
    {
        var shape = TrapPaths.Check(written);

        Assert.Null(shape.Problem);
        Assert.Equal(stored, shape.Path);
    }

    [Theory]
    [InlineData("", "Write a path that starts with /.")]
    [InlineData("wp-login.php", "Write a path that starts with /.")]
    [InlineData("/", "A trap on / would catch every visitor. Name a path under it.")]
    [InlineData("/a/..", "A trap on / would catch every visitor. Name a path under it.")]
    [InlineData("/a?b=1", "Leave out the query (after ?). A trap matches the path only.")]
    [InlineData("/a#top", "Leave out the part after #. Browsers never send it.")]
    [InlineData("/a b", "A path cannot hold spaces or control characters.")]
    [InlineData("/a\tb", "A path cannot hold spaces or control characters.")]
    public void A_path_that_cannot_be_a_trap_says_why(string written, string problem)
    {
        var shape = TrapPaths.Check(written);

        Assert.Equal(problem, shape.Problem);
        Assert.Null(shape.Path);
    }

    [Fact]
    public void A_path_longer_than_the_limit_is_refused()
    {
        var shape = TrapPaths.Check("/" + new string('a', TrapPaths.MaxLength));

        Assert.Equal($"Keep the path to {TrapPaths.MaxLength} characters.", shape.Problem);
    }

    [Fact]
    public void A_set_matches_only_the_site_the_trap_is_on()
    {
        var set = new TrapSet([new TrapRule(1, "blog", "/wp-login.php", false), new TrapRule(2, "blog", "/phpmyadmin", true), new TrapRule(3, "shop", "/.git/config", false)]);

        Assert.Equal(1, set.Match("blog", "/WP-LOGIN.php")?.Id);
        Assert.Equal(2, set.Match("blog", "/phpmyadmin/setup/index.php")?.Id);
        Assert.Null(set.Match("shop", "/wp-login.php"));
        Assert.Equal(3, set.Match("shop", "//.git/config")?.Id);
        Assert.Null(set.Match("blog", "/.git/config"));
        Assert.Null(set.Match("other", "/wp-login.php"));
        Assert.Null(TrapSet.Empty.Match("blog", "/wp-login.php"));
    }

    [Fact]
    public void A_set_knows_which_sites_have_traps()
    {
        var set = new TrapSet([new TrapRule(1, "blog", "/wp-login.php", false)]);

        Assert.True(set.Has("blog"));
        Assert.False(set.Has("shop"));
        Assert.Equal(1, set.Count);
    }
}
