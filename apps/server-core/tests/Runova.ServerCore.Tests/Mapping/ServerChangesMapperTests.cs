using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.ServerChanges;

namespace Runova.ServerCore.Tests.Mapping;

public sealed class ServerChangesMapperTests
{
    private static readonly ServerKeyFacts _key = new("root", "ED25519", "SHA256:abc", "laptop", ["from"], "linehash", 2, false);

    [Fact]
    public void A_found_change_becomes_a_waiting_row()
    {
        var item = new WatchedItem { Key = "/root/.ssh/authorized_keys|SHA256:abc|linehash", File = "/root/.ssh/authorized_keys", SshKey = _key };
        var change = new DetectedChange("ssh-keys", ServerChangeKind.SshKey, ServerChangeAction.Added, item.Key, null, item, AlertSeverity.Critical, "New SSH key for root");
        byte[] detail = [1, 2, 3];

        var row = ServerChangesMapper.ToRecord(change, detail, ServerChangeStatus.Pending, 100, 200);

        Assert.Equal(
            (0L, "ssh-keys", ServerChangeKind.SshKey, ServerChangeAction.Added, item.Key, AlertSeverity.Critical, ServerChangeStatus.Pending, "New SSH key for root", (string?)"/root/.ssh/authorized_keys", detail, 100L, 200L, (long?)null, (string?)null, (string?)null, false),
            (row.Id, row.Source, row.Kind, row.Action, row.ItemKey, row.Severity, row.Status, row.Summary, row.File, row.Detail, row.DetectedAt, row.LastSeenAt, row.ResolvedAt, row.ResolvedBy, row.Note, row.Alerted));
    }

    [Fact]
    public void A_row_maps_to_the_app_with_its_lines_and_key()
    {
        var row = new ServerChangeRecord
        {
            Id = 7,
            Source = "sudoers",
            Kind = ServerChangeKind.Sudo,
            Action = ServerChangeAction.Changed,
            ItemKey = "secret-ish key",
            Severity = AlertSeverity.Warning,
            Status = ServerChangeStatus.Accepted,
            Summary = "Something",
            File = "/etc/sudoers",
            Detail = [9],
            DetectedAt = 10,
            LastSeenAt = 20,
            ResolvedAt = 30,
            ResolvedBy = "maria",
            Note = "planned",
            Alerted = true,
        };
        var key = new ServerKeyInfo("root", "/root/.ssh/authorized_keys", "ED25519", "SHA256:abc", "laptop", []);

        var info = ServerChangesMapper.ToInfo(row, ["a"], ["b"], canUndo: true, key);

        Assert.Equal(
            new ServerChangeInfo(7, ServerChangeKind.Sudo, ServerChangeAction.Changed, AlertSeverity.Warning, ServerChangeStatus.Accepted, "Something", "/etc/sudoers", ["a"], ["b"], true, 10, 20, 30, "maria", "planned", key) with { Before = info.Before, After = info.After },
            info);
        Assert.Equal(["a"], info.Before);
        Assert.Equal(["b"], info.After);
    }

    [Fact]
    public void Key_facts_map_without_the_line_hash()
    {
        var info = ServerChangesMapper.ToKeyInfo(_key, "/root/.ssh/authorized_keys");

        Assert.Equal(("root", "/root/.ssh/authorized_keys", "ED25519", "SHA256:abc", (string?)"laptop"), (info.User, info.File, info.Type, info.Fingerprint, info.Comment));
        Assert.Equal(["from"], info.Options);
    }

    [Fact]
    public void Unknown_type_and_fingerprint_show_a_question_mark()
    {
        var info = ServerChangesMapper.ToKeyInfo(_key with { Type = null, Fingerprint = null }, "/f");

        Assert.Equal(("?", "?"), (info.Type, info.Fingerprint));
    }

    [Fact]
    public void A_watched_source_maps_to_a_place()
    {
        var place = ServerChangesMapper.ToPlace(new ShadowSource());

        Assert.Equal((ServerChangeKind.Shadow, "Passwords (only that /etc/shadow changed)"), (place.Kind, place.Label));
        Assert.Equal(["/etc/shadow"], place.Paths);
    }
}
