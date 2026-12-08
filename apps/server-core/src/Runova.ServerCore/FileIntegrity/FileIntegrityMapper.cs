using Riok.Mapperly.Abstractions;
using Runova.ServerCore.Contracts;
using Runova.ServerCore.Data;

namespace Runova.ServerCore.FileIntegrity;

/// <summary>The file check's changes and expectations between their rows and the app's records (T032).</summary>
[Mapper]
internal static partial class FileIntegrityMapper
{
    /// <summary>A change as the app sees it: the content's hash stays on the core.</summary>
    [MapperIgnoreSource(nameof(FoundChange.Sha256))]
    public static partial SiteFileChangeInfo ToInfo(FoundChange change);

    [MapperIgnoreSource(nameof(FileExpectationRecord.Id))]
    [MapperIgnoreSource(nameof(FileExpectationRecord.SiteId))]
    [MapperIgnoreSource(nameof(FileExpectationRecord.Reason))]
    [MapperIgnoreSource(nameof(FileExpectationRecord.CreatedBy))]
    [MapperIgnoreSource(nameof(FileExpectationRecord.CreatedAt))]
    public static partial Expectation ToExpectation(FileExpectationRecord row);

    [MapperIgnoreSource(nameof(FileExpectationRecord.SiteId))]
    [MapperIgnoreSource(nameof(FileExpectationRecord.Sha256))]
    [MapProperty(nameof(FileExpectationRecord.CreatedAt), nameof(SiteFileExpectationInfo.CreatedAtUnixMs))]
    public static partial SiteFileExpectationInfo ToInfo(FileExpectationRecord row);

    /// <summary>A path marked as expected, with what the request does not hold: the site, the content now, why, who and when.</summary>
    [MapperIgnoreTarget(nameof(FileExpectationRecord.Id))]
    public static partial FileExpectationRecord ToRecord(SiteFileExpectItem item, string siteId, string? sha256, string reason, string createdBy, long createdAt);
}
