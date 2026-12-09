using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Tests.ServerChanges;

/// <summary>
/// The text files the check reads line by line: users, groups, sudoers, cron, ld.so.preload and
/// sshd's config. Each keeps what decides who gets in and drops comments and spacing that change
/// nothing.
/// </summary>
public sealed class ServerLinesTests
{
    [Fact]
    public void Passwd_gives_each_user_without_the_password_field()
    {
        const string Text = "root:x:0:0:root:/root:/bin/bash\n# a comment\n\nbob:$6$secret$hash:1001:1001:Bob,,,:/home/bob:/bin/sh\n";

        var users = ServerLines.Passwd(Text);

        Assert.Equal(2, users.Count);
        Assert.Equal(new PasswdEntry("root", 0, 0, "/root", "/bin/bash"), users[0]);
        Assert.Equal(new PasswdEntry("bob", 1001, 1001, "/home/bob", "/bin/sh"), users[1]);
    }

    [Fact]
    public void Passwd_lines_without_seven_fields_or_numbers_are_left_out()
    {
        var users = ServerLines.Passwd("broken\nalice:x:abc:1:a:/home/alice:/bin/sh\nok:x:5:5::/:/bin/false");

        Assert.Equal("ok", Assert.Single(users).Name);
    }

    [Fact]
    public void Group_lists_the_members_of_sudo_and_wheel_only()
    {
        const string Text = "root:x:0:\nsudo:x:27:alice,bob\nwheel:x:10:carol\ndocker:x:999:alice\nadm:x:4:syslog\n";

        var members = ServerLines.PrivilegedMembers(Text);

        Assert.Equal([("sudo", "alice"), ("sudo", "bob"), ("wheel", "carol")], members);
    }

    [Fact]
    public void Group_with_spaces_and_an_empty_list_gives_no_member()
    {
        Assert.Empty(ServerLines.PrivilegedMembers("sudo:x:27:\nwheel:x:10: , \n"));
    }

    [Fact]
    public void Sudoers_drops_comments_keeps_includes_and_uid_rules_and_joins_continuations()
    {
        const string Text = """
            # This file MUST be edited with visudo
            Defaults    env_reset
            root    ALL=(ALL:ALL)   ALL
            %sudo   ALL=(ALL:ALL) ALL
            #1000 ALL=(ALL) NOPASSWD: ALL
            #includedir /etc/sudoers.d
            @includedir /etc/sudoers.d
            bob ALL=(ALL) \
                NOPASSWD: /usr/bin/apt
            #Defaults requiretty
            """;

        var lines = ServerLines.Sudoers(Text);

        Assert.Equal(
            [
                "Defaults env_reset",
                "root ALL=(ALL:ALL) ALL",
                "%sudo ALL=(ALL:ALL) ALL",
                "#1000 ALL=(ALL) NOPASSWD: ALL",
                "#includedir /etc/sudoers.d",
                "@includedir /etc/sudoers.d",
                "bob ALL=(ALL) NOPASSWD: /usr/bin/apt",
            ],
            lines);
    }

    [Fact]
    public void Cron_keeps_jobs_and_variables_and_drops_comments()
    {
        const string Text = "SHELL=/bin/sh\n# m h dom mon dow user  command\n17 *\t* * *\troot    cd / && run-parts --report /etc/cron.hourly\n\n@reboot root /tmp/.x\n";

        var lines = ServerLines.Cron(Text);

        Assert.Equal(["SHELL=/bin/sh", "17 * * * * root cd / && run-parts --report /etc/cron.hourly", "@reboot root /tmp/.x"], lines);
    }

    [Fact]
    public void Preload_splits_on_any_whitespace_and_drops_comments()
    {
        Assert.Equal(["/lib/libevil.so", "/usr/lib/x.so"], ServerLines.Preload("# preload\n/lib/libevil.so /usr/lib/x.so\n\n"));
    }

    [Fact]
    public void Sshd_config_keeps_settings_and_drops_comments()
    {
        const string Text = "#PermitRootLogin prohibit-password\nPermitRootLogin   yes\nInclude /etc/ssh/sshd_config.d/*.conf\n\n";

        Assert.Equal(["PermitRootLogin yes", "Include /etc/ssh/sshd_config.d/*.conf"], ServerLines.SshdConfig(Text));
    }
}
