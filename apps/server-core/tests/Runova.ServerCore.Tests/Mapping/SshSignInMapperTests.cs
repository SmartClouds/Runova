using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Hardening;

namespace Runova.ServerCore.Tests.Mapping;

/// <summary>SSH sign-ins and their settings between rows and records (T033).</summary>
public sealed class SshSignInMapperTests
{
    private static SshSignInRecord Row(SshSignInNotice notice) => new()
    {
        Id = 4,
        User = "deploy",
        Method = "publickey",
        Key = "ED25519 SHA256:abc",
        Address = "203.0.113.50",
        Port = 51234,
        Country = "BR",
        Network = "203.0.113.0/24",
        AtUnixMs = 1_800_000_000_000,
        Place = SshSignInPlace.NewCountry,
        FromApp = false,
        Trusted = true,
        Notice = notice,
    };

    [Fact]
    public void A_sign_in_maps_every_field_and_counts_as_notified_only_once_its_notice_went_out()
    {
        Assert.Equal(
            new SshSignInInfo(4, "deploy", "publickey", "203.0.113.50", 51234, 1_800_000_000_000, SshSignInPlace.NewCountry, false, true, true, "ED25519 SHA256:abc", "BR"),
            SshSignInMapper.ToInfo(Row(SshSignInNotice.Sent)));
        Assert.False(SshSignInMapper.ToInfo(Row(SshSignInNotice.Pending)).Notified);
        Assert.False(SshSignInMapper.ToInfo(Row(SshSignInNotice.None)).Notified);
    }

    [Fact]
    public void The_projection_maps_the_same_as_one_row()
    {
        var rows = new[] { Row(SshSignInNotice.Sent), Row(SshSignInNotice.None) }.AsQueryable();

        Assert.Equal(rows.Select(SshSignInMapper.ToInfo), SshSignInMapper.ToInfos(rows).ToArray());
    }

    [Fact]
    public void Settings_read_the_trusted_list_and_a_never_saved_row_has_no_change_time()
    {
        var row = new SshSignInSetting { Notify = SshSignInNotify.Every, Trusted = "[\"203.0.113.0/24\"]", KeepDays = 30, StartedAtUnixMs = 5 };

        var settings = SshSignInMapper.ToSettings(row);

        Assert.Equal((SshSignInNotify.Every, 30, (long?)null, (string?)null), (settings.Notify, settings.KeepDays, settings.ChangedAtUnixMs, settings.ChangedBy));
        Assert.Equal(["203.0.113.0/24"], settings.Trusted);
    }

    [Fact]
    public void A_save_writes_the_settings_and_who_saved_them_and_keeps_when_watching_began()
    {
        var row = new SshSignInSetting { StartedAtUnixMs = 5 };

        SshSignInMapper.Apply(new SaveSshSignInSettingsRequest(SshSignInNotify.Never, ["10.0.0.0/8"], 14), row, 99, "maria");

        Assert.Equal((SshSignInNotify.Never, "[\"10.0.0.0/8\"]", 14, 99L, "maria", 5L), (row.Notify, row.Trusted, row.KeepDays, row.ChangedAt, row.ChangedBy, row.StartedAtUnixMs));
    }
}
