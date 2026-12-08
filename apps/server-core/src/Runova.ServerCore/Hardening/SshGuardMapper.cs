using System.Net;
using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;
using Runova.ServerCore.Firewall;

namespace Runova.ServerCore.Hardening;

/// <summary>The SSH guard's settings and blocks between their rows and the app's records (T031).</summary>
[Mapper]
internal static partial class SshGuardMapper
{
    [MapperIgnoreSource(nameof(SshGuardSetting.Id))]
    [MapProperty(nameof(SshGuardSetting.ChangedAt), nameof(SshGuardSettings.ChangedAtUnixMs), Use = nameof(ZeroAsNull))]
    public static partial SshGuardSettings ToSettings(SshGuardSetting row);

    /// <summary>Everything a save changes but auto-block, which has its own call, and who saved it when.</summary>
    [MapperIgnoreSource(nameof(SaveSshGuardSettingsRequest.Enabled))]
    [MapperIgnoreTarget(nameof(SshGuardSetting.Id))]
    [MapperIgnoreTarget(nameof(SshGuardSetting.AutoBlock))]
    [MapperIgnoreTarget(nameof(SshGuardSetting.Enabled))]
    [MapperIgnoreTarget(nameof(SshGuardSetting.ChangedAt))]
    [MapperIgnoreTarget(nameof(SshGuardSetting.ChangedBy))]
    private static partial void CopyNumbers(SaveSshGuardSettingsRequest request, SshGuardSetting row);

    public static void Apply(SaveSshGuardSettingsRequest request, SshGuardSetting row, long changedAt, string changedBy)
    {
        CopyNumbers(request, row);
        row.Enabled = request.Enabled;
        row.ChangedAt = changedAt;
        row.ChangedBy = changedBy;
    }

    [MapProperty(nameof(SshBlock.Network), nameof(SshBlockInfo.Address), Use = nameof(AddressOf))]
    [MapProperty(nameof(SshBlock.Ports), nameof(SshBlockInfo.Ports), Use = nameof(ReadPorts))]
    [MapProperty(nameof(SshBlock.CreatedAt), nameof(SshBlockInfo.CreatedAtUnixMs))]
    [MapProperty(nameof(SshBlock.ExpiresAt), nameof(SshBlockInfo.ExpiresAtUnixMs))]
    public static partial SshBlockInfo ToInfo(SshBlock row, int offence, BlockHistoryInfo[] earlier);

    /// <summary>An IPv4 block shows as its address alone; an IPv6 one as its /64.</summary>
    public static string AddressOf(string network) =>
        IPNetwork.TryParse(network, out var parsed) && parsed.BaseAddress.AddressFamily == System.Net.Sockets.AddressFamily.InterNetwork && parsed.PrefixLength == 32
            ? parsed.BaseAddress.ToString()
            : network;

    private static int[] ReadPorts(string json) => FirewallManager.SshPorts(json) ?? [];

    private static long? ZeroAsNull(long value) => value == 0 ? null : value;
}
