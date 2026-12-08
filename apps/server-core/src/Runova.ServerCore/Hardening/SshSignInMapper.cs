using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Traffic;

namespace Runova.ServerCore.Hardening;

/// <summary>SSH sign-ins and their settings between their rows and the app's records (T033).</summary>
[Mapper]
internal static partial class SshSignInMapper
{
    /// <summary>Sign-ins as the app sees them, read in the query itself.</summary>
    public static partial IQueryable<SshSignInInfo> ToInfos(IQueryable<SshSignInRecord> rows);

    /// <summary>One sign-in. Notified is a notice that went out.</summary>
    [MapProperty(nameof(SshSignInRecord.Notice), nameof(SshSignInInfo.Notified), Use = nameof(IsSent))]
    [MapperIgnoreSource(nameof(SshSignInRecord.Network))]
    public static partial SshSignInInfo ToInfo(SshSignInRecord row);

    [MapperIgnoreSource(nameof(SshSignInSetting.Id))]
    [MapperIgnoreSource(nameof(SshSignInSetting.StartedAtUnixMs))]
    [MapProperty(nameof(SshSignInSetting.Trusted), nameof(SshSignInSettings.Trusted), Use = nameof(ReadTrusted))]
    [MapProperty(nameof(SshSignInSetting.ChangedAt), nameof(SshSignInSettings.ChangedAtUnixMs), Use = nameof(ZeroAsNull))]
    public static partial SshSignInSettings ToSettings(SshSignInSetting row);

    /// <summary>A save whose trusted list is already checked and canonical, and who saved it when.</summary>
    public static void Apply(SaveSshSignInSettingsRequest request, SshSignInSetting row, long changedAt, string changedBy)
    {
        Copy(request, row);
        row.ChangedAt = changedAt;
        row.ChangedBy = changedBy;
    }

    [MapperIgnoreTarget(nameof(SshSignInSetting.Id))]
    [MapperIgnoreTarget(nameof(SshSignInSetting.StartedAtUnixMs))]
    [MapperIgnoreTarget(nameof(SshSignInSetting.ChangedAt))]
    [MapperIgnoreTarget(nameof(SshSignInSetting.ChangedBy))]
    [MapProperty(nameof(SaveSshSignInSettingsRequest.Trusted), nameof(SshSignInSetting.Trusted), Use = nameof(WriteTrusted))]
    private static partial void Copy(SaveSshSignInSettingsRequest request, SshSignInSetting row);

    public static string[] ReadTrusted(string json) => TrafficMapper.ReadStrings(json);

    private static string WriteTrusted(string[] values) => TrafficMapper.WriteStrings(values);

    private static bool IsSent(SshSignInNotice notice) => notice == SshSignInNotice.Sent;

    private static long? ZeroAsNull(long value) => value == 0 ? null : value;
}
