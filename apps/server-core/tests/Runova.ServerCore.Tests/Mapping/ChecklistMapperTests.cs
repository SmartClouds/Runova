using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Mapping;

/// <summary>The Security checklist's ignores between their rows and the app (T040).</summary>
public sealed class ChecklistMapperTests
{
    [Fact]
    public void An_ignore_row_becomes_the_apps_record_with_its_time_in_milliseconds()
    {
        var row = new ChecklistIgnoreRecord
        {
            Id = 7,
            ItemId = "container-docker-socket",
            Subject = "ops/portainer",
            Reason = "Portainer manages the other apps.",
            CreatedBy = "maria",
            CreatedAt = 1_800_000_000_000,
        };

        Assert.Equal(
            new ChecklistIgnoreInfo(7, "container-docker-socket", "ops/portainer", "Portainer manages the other apps.", "maria", 1_800_000_000_000),
            ChecklistMapper.ToInfo(row));
    }

    [Fact]
    public void A_request_becomes_a_new_row_with_who_and_when()
    {
        var row = ChecklistMapper.ToRecord(new IgnoreChecklistItemRequest("reboot", string.Empty, "Next maintenance window."), "maria", 42);

        Assert.Equal(0, row.Id);
        Assert.Equal(("reboot", string.Empty, "Next maintenance window.", "maria", 42L), (row.ItemId, row.Subject, row.Reason, row.CreatedBy, row.CreatedAt));
    }
}
